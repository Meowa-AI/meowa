// 独立受限子进程 Game PTC 脚本执行 Worker（配合 Node 24 原生 --permission 沙箱运行）
// 严格安全边界：
// 1. 宿主以 `node --permission --allow-fs-read=<本脚本路径> --max-old-space-size=64` 启动，零工作区读写权限、零子进程权限、零网络权限、零环境变量凭据；
// 2. 唯一与外部交互通道为 stdin/stdout 单行 JSON-RPC 桥，受宿主工具白名单、调用次数上限与硬超时双重约束。

import readline from "node:readline";

const pendingCalls = new Map();
let nextCallId = 1;
let bootResolved = false;

const rl = readline.createInterface({ input: process.stdin, terminal: false });

function sendLine(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function callHostMethod(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextCallId++;
    pendingCalls.set(id, { resolve, reject });
    sendLine({ kind: "rpc_call", id, method, params });
  });
}

// 构造冻结的受控游戏编排上下文 API（阻断原型篡改）
const ctx = Object.freeze({
  inspectScene: (scenePath) => callHostMethod("inspectScene", { scenePath }),
  sceneTxn: (scenePath, operations) => callHostMethod("sceneTxn", { scenePath, operations }),
  readTable: (relativePath) => callHostMethod("readTable", { relativePath }),
  writeTable: (relativePath, table, derivedCsvPath) =>
    callHostMethod("writeTable", { relativePath, table, derivedCsvPath }),
  queryGraph: (query) => callHostMethod("queryGraph", { query }),
  checkPixelArt: (relativePath, expectations) =>
    callHostMethod("checkPixelArt", { relativePath, expectations }),
  getTuning: () => callHostMethod("getTuning", {}),
});

const logs = [];
const safeConsole = Object.freeze({
  log: (...args) => logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")),
  warn: (...args) => logs.push(`[warn] ${args.map((a) => String(a)).join(" ")}`),
  error: (...args) => logs.push(`[error] ${args.map((a) => String(a)).join(" ")}`),
});

rl.on("line", async (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  if (msg.kind === "rpc_reply") {
    const waiter = pendingCalls.get(msg.id);
    if (!waiter) return;
    pendingCalls.delete(msg.id);
    if (msg.ok) {
      waiter.resolve(msg.result);
    } else {
      waiter.reject(new Error(String(msg.error || "Host tool call failed")));
    }
    return;
  }

  if (msg.kind === "execute_script" && !bootResolved) {
    bootResolved = true;
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const fn = new AsyncFunction("ctx", "console", `"use strict";\n${String(msg.code || "")}`);
      const returnValue = await fn(ctx, safeConsole);
      sendLine({
        kind: "script_done",
        ok: true,
        returnValue: returnValue === undefined ? null : returnValue,
        logs,
      });
    } catch (err) {
      sendLine({
        kind: "script_done",
        ok: false,
        error: err && err.message ? String(err.message) : String(err),
        logs,
      });
    } finally {
      rl.close();
      process.exit(0);
    }
  }
});
