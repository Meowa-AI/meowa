// Web 游戏预览独立回环反向代理桥（/__meowa_preview_bridge__.js）
// 负责：无侵入注入控制台/异常捕获脚本、按需注入 COOP/COEP 隔离头、透传 Vite HMR WebSocket、以及桥接 game_use 试玩指令
import { randomUUID } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo, Socket } from "node:net";
import type {
  WebPlaytestStep,
  WebPreviewDiagnostic,
} from "../../shared/web-preview.js";
import { isExactLoopbackHostPort } from "../access.js";

export const MEOWA_PREVIEW_BRIDGE_PATH = "/__meowa_preview_bridge__.js";
const MAX_HTML_BUFFER_BYTES = 4 * 1024 * 1024;

export interface BridgePlaytestReply {
  readonly title: string;
  readonly stepsExecuted: number;
  readonly evaluationResult?: unknown;
  readonly screenshotPngBase64: string | null;
  readonly domSummary: {
    readonly canvasCount: number;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    readonly textExcerpt: string;
  };
}

export interface MeowaPreviewProxyHandle {
  readonly url: string;
  readonly port: number;
  readonly hasConnectedPage: () => boolean;
  reload(): void;
  broadcastTuningValues(values: Readonly<Record<string, number | boolean>>): boolean;
  dispatchBridgePlaytest(
    steps: readonly WebPlaytestStep[],
    timeoutMs?: number,
  ): Promise<BridgePlaytestReply>;
  close(): Promise<void>;
}

export interface CreateMeowaPreviewProxyOptions {
  readonly targetUrl: string;
  readonly port?: number;
  readonly coopCoep?: boolean;
  readonly onDiagnostic?: (diag: WebPreviewDiagnostic) => void;
}

/** 创建独立本机回环预览反向代理服务 */
export async function createMeowaPreviewProxy(
  options: CreateMeowaPreviewProxyOptions,
): Promise<MeowaPreviewProxyHandle> {
  const target = new URL(options.targetUrl);
  const coopCoep = options.coopCoep === true;
  const sockets = new Set<Socket>();
  const sseClients = new Set<ServerResponse>();
  const pendingPlaytests = new Map<
    string,
    {
      resolve: (res: BridgePlaytestReply) => void;
      reject: (err: Error) => void;
    }
  >();

  let closed = false;
  let boundPort = 0;
  let proxyOrigin = "";
  let reloadSeq = 0;

  const applyIsolationHeaders = (headers: Record<string, string | string[] | undefined>) => {
    if (!coopCoep) return;
    headers["cross-origin-opener-policy"] = "same-origin";
    headers["cross-origin-embedder-policy"] = "credentialless";
    headers["cross-origin-resource-policy"] = "same-origin";
  };

  const emitDiagnostic = (
    kind: WebPreviewDiagnostic["kind"],
    message: string,
    sourceUrl?: string,
    line?: number,
  ) => {
    if (closed || !message.trim()) return;
    options.onDiagnostic?.({
      id: randomUUID(),
      timestampIso: new Date().toISOString(),
      kind,
      message: message.trim().slice(0, 1000),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(typeof line === "number" ? { line } : {}),
    });
  };

  const rewriteUpstreamHeaders = (incoming: IncomingMessage) => {
    const next = { ...incoming.headers, host: target.host };
    if (next.origin === proxyOrigin) {
      next.origin = target.origin;
    }
    if (typeof next.referer === "string" && next.referer.startsWith(proxyOrigin)) {
      next.referer = `${target.origin}${next.referer.slice(proxyOrigin.length)}`;
    }
    return next;
  };

  const server = createServer((incoming, outgoing) => {
    // 严格校验入站 Host 匹配本机回环代理端口，防止恶意网站经 DNS Rebinding 借代理重写 Host 穿透 Vite 防护
    if (!isExactLoopbackHostPort(incoming.headers.host, boundPort)) {
      incoming.resume();
      outgoing.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      outgoing.end("Forbidden: Invalid loopback Host header on preview proxy.");
      return;
    }

    const reqUrl = new URL(incoming.url ?? "/", "http://127.0.0.1");

    // 1. 内置预览桥端点：提供客户端脚本、SSE 控制流与异常/试玩回传
    if (reqUrl.pathname === MEOWA_PREVIEW_BRIDGE_PATH) {
      const baseHeaders: Record<string, string> = {
        "cache-control": "no-store",
      };
      applyIsolationHeaders(baseHeaders);

      if (incoming.method === "GET" && reqUrl.searchParams.get("events") === "1") {
        outgoing.writeHead(200, {
          ...baseHeaders,
          "content-type": "text/event-stream; charset=utf-8",
          connection: "keep-alive",
        });
        outgoing.write(`data: ${JSON.stringify({ type: "hello", reload: reloadSeq })}\n\n`);
        sseClients.add(outgoing);
        outgoing.once("close", () => {
          sseClients.delete(outgoing);
        });
        return;
      }

      if (incoming.method === "POST") {
        // 严格校验同源，防止外部页面向预览桥伪造试玩回报
        if (incoming.headers.origin && incoming.headers.origin !== proxyOrigin) {
          incoming.resume();
          outgoing.writeHead(403, baseHeaders).end();
          return;
        }
        void readJsonBody(incoming)
          .then((body) => {
            if (body.type === "diagnostic" && typeof body.message === "string") {
              const kind =
                body.kind === "console-error" ||
                body.kind === "runtime-error" ||
                body.kind === "network-error"
                  ? body.kind
                  : "runtime-error";
              emitDiagnostic(
                kind,
                body.message,
                typeof body.sourceUrl === "string" ? body.sourceUrl : undefined,
                typeof body.line === "number" ? body.line : undefined,
              );
            } else if (body.type === "playtest_reply" && typeof body.requestId === "string") {
              const waiter = pendingPlaytests.get(body.requestId);
              if (waiter) {
                pendingPlaytests.delete(body.requestId);
                if (body.ok === false) {
                  waiter.reject(new Error(String(body.error ?? "Bridge playtest failed")));
                } else {
                  const summary = (body.domSummary ?? {}) as Record<string, unknown>;
                  waiter.resolve({
                    title: typeof body.title === "string" ? body.title : "",
                    stepsExecuted: typeof body.stepsExecuted === "number" ? body.stepsExecuted : 0,
                    evaluationResult: body.evaluationResult,
                    screenshotPngBase64:
                      typeof body.screenshotPngBase64 === "string"
                        ? body.screenshotPngBase64
                        : null,
                    domSummary: {
                      canvasCount:
                        typeof summary.canvasCount === "number" ? summary.canvasCount : 0,
                      viewportWidth:
                        typeof summary.viewportWidth === "number" ? summary.viewportWidth : 0,
                      viewportHeight:
                        typeof summary.viewportHeight === "number" ? summary.viewportHeight : 0,
                      textExcerpt:
                        typeof summary.textExcerpt === "string" ? summary.textExcerpt : "",
                    },
                  });
                }
              }
            }
            outgoing
              .writeHead(200, { ...baseHeaders, "content-type": "application/json" })
              .end(JSON.stringify({ ok: true }));
          })
          .catch(() => {
            outgoing.writeHead(400, baseHeaders).end();
          });
        return;
      }

      outgoing
        .writeHead(200, {
          ...baseHeaders,
          "content-type": "text/javascript; charset=utf-8",
        })
        .end(buildClientBridgeScript());
      return;
    }

    // 2. 反向代理上游静态或开发服务器请求
    const upstream = httpRequest(target, {
      path: `${reqUrl.pathname}${reqUrl.search}`,
      method: incoming.method,
      headers: {
        ...rewriteUpstreamHeaders(incoming),
        "accept-encoding": "identity",
      },
    });

    incoming.once("aborted", () => upstream.destroy());
    outgoing.once("close", () => {
      if (!outgoing.writableFinished) upstream.destroy();
    });

    upstream.on("error", (err) => {
      emitDiagnostic("network-error", `Upstream preview unreachable: ${err.message}`, reqUrl.pathname);
      if (!outgoing.headersSent) {
        const errHeaders: Record<string, string> = { "content-type": "text/plain; charset=utf-8" };
        applyIsolationHeaders(errHeaders);
        outgoing.writeHead(502, errHeaders);
      }
      outgoing.end("Preview server unreachable.");
    });

    upstream.on("response", (res) => {
      const status = res.statusCode ?? 502;
      const contentType = String(res.headers["content-type"] ?? "");
      const headersCopy: Record<string, string | string[] | undefined> = { ...res.headers };
      applyIsolationHeaders(headersCopy);

      if (typeof headersCopy.location === "string") {
        try {
          const redirected = new URL(headersCopy.location, target);
          if (redirected.origin === target.origin) {
            headersCopy.location = `${proxyOrigin}${redirected.pathname}${redirected.search}${redirected.hash}`;
          }
        } catch {
          // 保留非标准重定向
        }
      }

      if (status >= 400 && reqUrl.pathname !== "/favicon.ico") {
        emitDiagnostic("network-error", `HTTP ${status} on ${reqUrl.pathname}`, reqUrl.pathname);
      }

      const isHtmlDoc =
        incoming.method === "GET" &&
        contentType.includes("text/html") &&
        !res.headers["content-encoding"];

      if (!isHtmlDoc) {
        outgoing.writeHead(status, headersCopy);
        res.pipe(outgoing);
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total <= MAX_HTML_BUFFER_BYTES) {
          chunks.push(chunk);
        }
      });
      res.on("end", () => {
        const rawHtml = Buffer.concat(chunks).toString("utf8");
        const injectedHtml = injectBridgeTagIntoHtml(rawHtml);
        const bodyBuf = Buffer.from(injectedHtml, "utf8");
        // 注入桥接脚本后改为整包定长发送，必须清除上游遗留的 transfer-encoding 避免与 content-length 冲突
        delete headersCopy["transfer-encoding"];
        delete headersCopy["content-length"];
        headersCopy["content-length"] = String(bodyBuf.byteLength);
        headersCopy["cache-control"] = "no-store";
        outgoing.writeHead(status, headersCopy);
        outgoing.end(bodyBuf);
      });
    });

    incoming.pipe(upstream);
  });

  server.on("connection", (sock) => {
    sockets.add(sock);
    sock.once("close", () => sockets.delete(sock));
  });

  // 3. 透传开发服务器的 HMR WebSocket Upgrade（同步执行回环 Host 防 DNS Rebinding 校验）
  server.on("upgrade", (incoming, socket, head) => {
    if (!isExactLoopbackHostPort(incoming.headers.host, boundPort)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const upstreamReq = httpRequest(target, {
      path: incoming.url,
      headers: rewriteUpstreamHeaders(incoming),
    });
    upstreamReq.on("error", () => socket.destroy());
    // 若上游拒绝 WebSocket 升级（返回 400/403/404 普通 HTTP 响应），及时透传并关闭防客户端永久挂起
    upstreamReq.on("response", (res) => {
      const statusLine = `HTTP/1.1 ${res.statusCode ?? 502} ${res.statusMessage ?? "Bad Gateway"}\r\nConnection: close\r\n\r\n`;
      socket.write(statusLine);
      socket.destroy();
      res.resume();
    });
    upstreamReq.on("upgrade", (res, upstreamSocket, upstreamHead) => {
      const statusLine = `HTTP/1.1 ${res.statusCode ?? 101} ${res.statusMessage ?? "Switching Protocols"}\r\n`;
      const rawHeaders = Object.entries(res.headers)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
        .join("\r\n");
      socket.write(`${statusLine}${rawHeaders}\r\n\r\n`);
      if (upstreamHead.length > 0) socket.write(upstreamHead);
      if (head.length > 0) upstreamSocket.write(head);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
      socket.on("error", () => upstreamSocket.destroy());
      upstreamSocket.on("error", () => socket.destroy());
    });
    upstreamReq.end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });
  server.on("error", () => {});

  boundPort = (server.address() as AddressInfo).port;
  proxyOrigin = `http://127.0.0.1:${boundPort}`;

  return {
    url: proxyOrigin,
    port: boundPort,
    hasConnectedPage: () => sseClients.size > 0,
    reload() {
      reloadSeq += 1;
      const msg = `data: ${JSON.stringify({ type: "reload", reload: reloadSeq })}\n\n`;
      for (const client of sseClients) {
        client.write(msg);
      }
    },
    broadcastTuningValues(values) {
      if (sseClients.size === 0) {
        return false;
      }
      const msg = `data: ${JSON.stringify({ type: "tuning", values })}\n\n`;
      for (const client of sseClients) {
        client.write(msg);
      }
      return true;
    },
    dispatchBridgePlaytest(steps, timeoutMs = 10_000) {
      const activeClient = [...sseClients][0];
      if (!activeClient) {
        return Promise.reject(new Error("No active preview page connected to bridge."));
      }
      const requestId = randomUUID();
      return new Promise<BridgePlaytestReply>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingPlaytests.delete(requestId);
          reject(new Error("Timed out waiting for in-page playtest execution."));
        }, timeoutMs);
        pendingPlaytests.set(requestId, {
          resolve: (res) => {
            clearTimeout(timer);
            resolve(res);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });
        activeClient.write(
          `data: ${JSON.stringify({ type: "playtest", requestId, steps })}\n\n`,
        );
      });
    },
    close: () =>
      new Promise<void>((resolve) => {
        closed = true;
        for (const waiter of pendingPlaytests.values()) {
          waiter.reject(new Error("Preview proxy closed."));
        }
        pendingPlaytests.clear();
        for (const client of sseClients) {
          client.end();
        }
        sseClients.clear();
        for (const sock of sockets) {
          sock.destroy();
        }
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function injectBridgeTagIntoHtml(html: string): string {
  const tag = `<script src="${MEOWA_PREVIEW_BRIDGE_PATH}"></script>`;
  if (html.includes(MEOWA_PREVIEW_BRIDGE_PATH)) return html;
  const headMatch = /<head[^>]*>/iu.exec(html);
  if (headMatch) {
    const insertPos = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertPos)}${tag}${html.slice(insertPos)}`;
  }
  return `${tag}${html}`;
}

async function readJsonBody(incoming: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of incoming) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 8 * 1024 * 1024) {
      throw new Error("Payload too large");
    }
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

/** 注入预览页内部的零依赖诊断与合成试玩执行器 */
function buildClientBridgeScript(): string {
  return `(function(){
  if (window.__meowaPreviewBridgeLoaded) return;
  window.__meowaPreviewBridgeLoaded = true;
  const endpoint = ${JSON.stringify(MEOWA_PREVIEW_BRIDGE_PATH)};

  function post(payload) {
    try {
      fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(function(){});
    } catch (_) {}
  }

  window.addEventListener("error", function(ev) {
    post({
      type: "diagnostic",
      kind: "runtime-error",
      message: String(ev.message || ev.error || "Uncaught error"),
      sourceUrl: ev.filename || undefined,
      line: typeof ev.lineno === "number" ? ev.lineno : undefined
    });
  });

  window.addEventListener("unhandledrejection", function(ev) {
    post({
      type: "diagnostic",
      kind: "runtime-error",
      message: "Unhandled Promise Rejection: " + String(ev.reason && ev.reason.message ? ev.reason.message : ev.reason)
    });
  });

  const origConsoleError = console.error.bind(console);
  console.error = function() {
    origConsoleError.apply(console, arguments);
    try {
      const msg = Array.prototype.map.call(arguments, function(a) {
        return typeof a === "string" ? a : JSON.stringify(a);
      }).join(" ");
      post({ type: "diagnostic", kind: "console-error", message: msg });
    } catch (_) {}
  };

  function sleep(ms) {
    return new Promise(function(r) { setTimeout(r, Math.max(0, Math.min(15000, ms || 0))); });
  }

  // 维护实时手感热调参有限标量状态并派发 CustomEvent("meowa:tuning")
  window.__meowaLiveTuning = window.__meowaLiveTuning || {};
  function applyLiveTuning(values) {
    if (!values || typeof values !== "object") return;
    for (const k of Object.keys(values)) {
      const v = values[k];
      if (typeof v === "number" || typeof v === "boolean") {
        window.__meowaLiveTuning[k] = v;
      }
    }
    try {
      if (window.__meowaPlaytest && typeof window.__meowaPlaytest.applyTuning === "function") {
        window.__meowaPlaytest.applyTuning(Object.assign({}, window.__meowaLiveTuning));
      }
      window.dispatchEvent(new CustomEvent("meowa:tuning", { detail: Object.assign({}, window.__meowaLiveTuning) }));
    } catch (_) {}
  }

  async function executePlaytest(requestId, steps) {
    let executed = 0;
    let lastEval = undefined;
    try {
      for (const step of (steps || [])) {
        if (step.kind === "wait") {
          await sleep(step.durationMs || 100);
        } else if (step.kind === "click") {
          const el = step.selector
            ? document.querySelector(step.selector)
            : document.elementFromPoint(step.x || window.innerWidth / 2, step.y || window.innerHeight / 2);
          if (!el) {
            throw new Error("Playtest click target not found" + (step.selector ? " for selector: " + step.selector : ""));
          }
          const cx = typeof step.x === "number" ? step.x : window.innerWidth / 2;
          const cy = typeof step.y === "number" ? step.y : window.innerHeight / 2;
          el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: cx, clientY: cy }));
          el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: cx, clientY: cy }));
          if (typeof el.click === "function") el.click();
        } else if (step.kind === "key") {
          const target = document.activeElement || document.body || window;
          target.dispatchEvent(new KeyboardEvent("keydown", { key: step.key, code: step.key, bubbles: true }));
          if (step.durationMs) await sleep(step.durationMs);
          target.dispatchEvent(new KeyboardEvent("keyup", { key: step.key, code: step.key, bubbles: true }));
        } else if (step.kind === "type") {
          const inputEl = step.selector ? document.querySelector(step.selector) : document.activeElement;
          if (!inputEl || !("value" in inputEl)) {
            throw new Error("Playtest type input target not found" + (step.selector ? " for selector: " + step.selector : ""));
          }
          inputEl.value = step.text || "";
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
          inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (step.kind === "evaluate" && step.expression) {
          lastEval = (0, eval)(step.expression);
        }
        executed += 1;
      }

      let pngBase64 = null;
      const firstCanvas = document.querySelector("canvas");
      if (firstCanvas && typeof firstCanvas.toDataURL === "function") {
        try {
          const dataUrl = firstCanvas.toDataURL("image/png");
          if (dataUrl.startsWith("data:image/png;base64,")) {
            pngBase64 = dataUrl.slice("data:image/png;base64,".length);
          }
        } catch (_) {}
      }

      post({
        type: "playtest_reply",
        requestId: requestId,
        ok: true,
        title: document.title || "",
        stepsExecuted: executed,
        evaluationResult: lastEval,
        screenshotPngBase64: pngBase64,
        domSummary: {
          canvasCount: document.querySelectorAll("canvas").length,
          viewportWidth: window.innerWidth || 0,
          viewportHeight: window.innerHeight || 0,
          textExcerpt: (document.body && document.body.innerText ? document.body.innerText : "").slice(0, 600)
        }
      });
    } catch (err) {
      post({
        type: "playtest_reply",
        requestId: requestId,
        ok: false,
        error: String(err && err.message ? err.message : err)
      });
    }
  }

  let currentReload = null;
  const es = new EventSource(endpoint + "?events=1");
  es.onmessage = function(ev) {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === "hello") {
        currentReload = msg.reload;
      } else if (msg.type === "reload") {
        if (currentReload !== null && msg.reload !== currentReload) {
          window.location.reload();
        }
        currentReload = msg.reload;
      } else if (msg.type === "playtest") {
        executePlaytest(msg.requestId, msg.steps);
      } else if (msg.type === "tuning" && msg.values) {
        applyLiveTuning(msg.values);
      }
    } catch (_) {}
  };
})();\n`;
}
