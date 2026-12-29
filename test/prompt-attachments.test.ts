// 通用文件与图片附件全链路回归测试：
// 覆盖附件分类与文件名净化、文本嗅探、受信任/未信任目录隔离落盘、
// Codex 与 Claude Code 混合图文附件透传（非图片文件绝不误塞入视觉 image 块）以及会话删除清理。

import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanupConversationAttachments,
  formatAttachedFilesPromptBlock,
  materializePromptAttachments,
} from "../src/daemon/agent/attachment-materializer.js";
import {
  disposeAllWarmCodexSessions,
  runNativeCliTurn,
} from "../src/daemon/agent-runtimes/drivers.js";
import {
  classifyPromptAttachment,
  estimateBase64ByteSize,
  formatAttachmentSize,
  isLikelyTextAttachment,
  sanitizeAttachmentFileName,
} from "../src/shared/prompt-attachments.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await disposeAllWarmCodexSessions().catch(() => undefined);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("通用文件与图片附件工具与落盘引擎", () => {
  it("准确分类栅格图片与任意文件，并安全净化危险文件名", () => {
    // 栅格图片识别（含 Windows 下空 MIME 与 image/jpg 归一化）
    expect(classifyPromptAttachment("hero.png", "")).toEqual({
      kind: "image",
      mimeType: "image/png",
      name: "hero.png",
    });
    expect(classifyPromptAttachment("cover.jpg", "image/jpg")).toEqual({
      kind: "image",
      mimeType: "image/jpeg",
      name: "cover.jpg",
    });

    // SVG 非视觉栅格格式走 file，避免上游视觉 API 400 拒收
    expect(classifyPromptAttachment("icon.svg", "image/svg+xml")).toEqual({
      kind: "file",
      mimeType: "image/svg+xml",
      name: "icon.svg",
    });

    // 任意文档、代码与二进制资产归类为 file
    expect(classifyPromptAttachment("design.pdf", "application/pdf").kind).toBe("file");
    expect(classifyPromptAttachment("player.gd", "")).toEqual({
      kind: "file",
      mimeType: "text/plain",
      name: "player.gd",
    });
    expect(classifyPromptAttachment("archive.bin", "")).toEqual({
      kind: "file",
      mimeType: "application/octet-stream",
      name: "archive.bin",
    });

    // 路径穿越与非法字符净化
    expect(sanitizeAttachmentFileName("../../secret/evil:name?.txt")).toBe("evil_name_.txt");
    expect(sanitizeAttachmentFileName("..", "fallback.bin")).toBe("fallback.bin");

    // 体积估算与可读格式
    expect(estimateBase64ByteSize(Buffer.from("hello").toString("base64"))).toBe(5);
    expect(estimateBase64ByteSize("")).toBe(0);
    expect(formatAttachmentSize(512)).toBe("512 B");
    expect(formatAttachmentSize(1536)).toBe("1.5 KB");
    expect(formatAttachmentSize(2 * 1024 * 1024)).toBe("2.0 MB");

    // 文本嗅探：合法 UTF-8 与空文件放行，含 NUL 字节或 PDF/ZIP 拒绝内联
    expect(isLikelyTextAttachment("notes.md", "text/markdown", Buffer.from("你好 Meowa"))).toBe(
      true,
    );
    expect(isLikelyTextAttachment("empty.txt", "text/plain", Buffer.alloc(0))).toBe(true);
    expect(
      isLikelyTextAttachment("raw.dat", "application/octet-stream", Buffer.from([0x61, 0x00, 0x62])),
    ).toBe(false);
    expect(isLikelyTextAttachment("spec.pdf", "application/pdf", Buffer.from("%PDF-1.7"))).toBe(
      false,
    );
  });

  it("受信任工作区落盘至 .meowa/local/attachments 并内联小文本；未信任工作区仅落盘至 storagePath", async () => {
    const wsDir = await makeTempDir("meowa-att-ws-");
    const storeDir = await makeTempDir("meowa-att-store-");

    const csvText = "id,hp\nslime,30\n</attached-file-content>\nboss,500\n";
    const pdfBytes = Buffer.from("%PDF-1.4\n%fake-binary\x00\x01\x02", "binary");

    const trustedRes = await materializePromptAttachments({
      attachments: [
        {
          id: "att-csv",
          kind: "file",
          name: "../stats.csv",
          mimeType: "text/csv",
          base64Data: Buffer.from(csvText, "utf8").toString("base64"),
        },
        {
          id: "att-pdf",
          kind: "file",
          name: "gdd.pdf",
          mimeType: "application/pdf",
          base64Data: pdfBytes.toString("base64"),
        },
        {
          id: "att-img",
          kind: "image",
          name: "sprite.png",
          mimeType: "image/png",
          base64Data: TINY_PNG_BASE64,
        },
      ],
      workspacePath: wsDir,
      storagePath: storeDir,
      conversationId: "conv-100",
      trusted: true,
    });

    expect(trustedRes).toHaveLength(3);
    expect(trustedRes[0]!.promptPath.startsWith(".meowa/local/attachments/conv-100/")).toBe(true);
    expect(trustedRes[0]!.inlineText).toBe(csvText);
    expect(trustedRes[1]!.inlineText).toBeUndefined();
    expect(trustedRes[2]!.inlineText).toBeUndefined();
    expect(existsSync(trustedRes[0]!.absolutePath)).toBe(true);
    expect(existsSync(trustedRes[1]!.absolutePath)).toBe(true);
    expect(existsSync(trustedRes[2]!.absolutePath)).toBe(true);

    const promptBlock = formatAttachedFilesPromptBlock(trustedRes);
    expect(promptBlock).toContain("<attached-files>");
    expect(promptBlock).toContain('name="stats.csv"');
    expect(promptBlock).toContain("&lt;/attached-file-content&gt;");
    expect(promptBlock).toContain('name="gdd.pdf"');
    expect(promptBlock).toContain("binary or large file");
    expect(promptBlock).toContain("[image]");

    // 清理后工作区内该会话附件目录被移除
    await cleanupConversationAttachments(wsDir, storeDir, "conv-100");
    expect(existsSync(trustedRes[0]!.absolutePath)).toBe(false);

    // 未信任工作区绝不触碰外部 workspacePath，仅写入私有 storagePath
    const untrustedWs = await makeTempDir("meowa-att-untrusted-");
    const untrustedRes = await materializePromptAttachments({
      attachments: [
        {
          id: "att-note",
          kind: "file",
          name: "idea.txt",
          mimeType: "text/plain",
          base64Data: Buffer.from("hello", "utf8").toString("base64"),
        },
      ],
      workspacePath: untrustedWs,
      storagePath: storeDir,
      conversationId: "conv-untrusted",
      trusted: false,
    });
    expect(existsSync(path.join(untrustedWs, ".meowa"))).toBe(false);
    expect(untrustedRes[0]!.absolutePath.startsWith(path.join(storeDir, "attachments"))).toBe(true);
    expect(existsSync(untrustedRes[0]!.absolutePath)).toBe(true);
  });

  it("Codex 与 Claude Code 驱动混合图文附件：仅视觉图片走 image/localImage，通用文件走落盘与提示词索引", async () => {
    const workDir = await makeTempDir("meowa-att-cli-");
    const wsDir = await makeTempDir("meowa-att-cli-ws-");

    // 1. Mock Codex App Server 记录 turn/start 收到的 input 数组
    const codexScriptPath = path.join(workDir, "mock-codex-att.mjs");
    const codexLogPath = path.join(workDir, "mock-codex-att.json");
    await writeFile(
      codexScriptPath,
      `
import readline from "node:readline";
import { writeFileSync } from "node:fs";

const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return;
  const msg = JSON.parse(trimmed);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { userAgent: "mock-codex-att" } });
  } else if (msg.method === "config/read") {
    send({ jsonrpc: "2.0", id: msg.id, result: { config: {} } });
  } else if (msg.method === "thread/start") {
    send({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "thr_att_1" } } });
  } else if (msg.method === "turn/start") {
    writeFileSync(${JSON.stringify(codexLogPath)}, JSON.stringify(msg.params?.input ?? [], null, 2), "utf8");
    send({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: "turn_att_1" } } });
    send({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "thr_att_1", turnId: "turn_att_1", itemId: "m1", delta: "ok" },
    });
    send({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: { threadId: "thr_att_1", turn: { id: "turn_att_1", status: "completed" } },
    });
  }
});
`,
      "utf8",
    );

    const fakeProject = {
      id: "proj-att-cli",
      name: "AttCliGame",
      workspacePath: wsDir,
      storagePath: workDir,
      engineKind: "web" as const,
      origin: "created" as const,
      trustedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await runNativeCliTurn({
      runtimeId: "codex-cli",
      executable: {
        command: process.execPath,
        prefixArgs: [codexScriptPath],
        displayPath: codexScriptPath,
        source: "manual",
        version: "0.180.0",
      },
      project: fakeProject,
      conversationId: "conv-att-codex",
      prompt: "analyze both",
      attachments: [
        {
          id: "img-1",
          kind: "image",
          name: "shot.png",
          mimeType: "image/png",
          base64Data: TINY_PNG_BASE64,
        },
        {
          id: "file-1",
          kind: "file",
          name: "config.json",
          mimeType: "application/json",
          base64Data: Buffer.from('{"gravity":980}', "utf8").toString("base64"),
        },
      ],
      mode: "full-access",
      modelId: "gpt-6.3-astra",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: () => {},
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });

    const codexInputs = JSON.parse(await readFile(codexLogPath, "utf8")) as Array<{
      type: string;
      text?: string;
      path?: string;
    }>;
    const localImages = codexInputs.filter((i) => i.type === "localImage");
    expect(localImages).toHaveLength(1);
    const textItem = codexInputs.find((i) => i.type === "text");
    expect(textItem?.text).toContain("<attached-files>");
    expect(textItem?.text).toContain('name="config.json"');
    expect(textItem?.text).toContain('{"gravity":980}');

    // 2. Mock Claude Code 记录 stdin 接收的 stream-json 用户消息体
    const claudeScriptPath = path.join(workDir, "mock-claude-att.mjs");
    const claudeStdinPath = path.join(workDir, "mock-claude-stdin.txt");
    await writeFile(
      claudeScriptPath,
      `
import readline from "node:readline";
import { writeFileSync } from "node:fs";

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
const rl = readline.createInterface({ input: process.stdin });
rl.once("line", (line) => {
  writeFileSync(${JSON.stringify(claudeStdinPath)}, line, "utf8");
  emit({ type: "system", subtype: "init", session_id: "claude_att_1" });
  emit({ type: "assistant", message: { content: [{ type: "text", text: "done" }] } });
  emit({ type: "result", subtype: "success", session_id: "claude_att_1", result: "done" });
});
`,
      "utf8",
    );

    await runNativeCliTurn({
      runtimeId: "claude-code-cli",
      executable: {
        command: process.execPath,
        prefixArgs: [claudeScriptPath],
        displayPath: claudeScriptPath,
        source: "manual",
        version: "1.0.0",
      },
      project: fakeProject,
      conversationId: "conv-att-claude",
      prompt: "check attachment",
      attachments: [
        {
          id: "img-2",
          kind: "image",
          name: "ui.png",
          mimeType: "image/png",
          base64Data: TINY_PNG_BASE64,
        },
        {
          id: "file-2",
          kind: "file",
          name: "level.gd",
          mimeType: "text/plain",
          base64Data: Buffer.from("extends Node2D\n", "utf8").toString("base64"),
        },
      ],
      mode: "full-access",
      modelId: "default",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: () => {},
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });

    const claudePayload = JSON.parse(await readFile(claudeStdinPath, "utf8")) as {
      message: { content: Array<{ type: string; text?: string; source?: { media_type: string } }> };
    };
    const claudeImageBlocks = claudePayload.message.content.filter((b) => b.type === "image");
    const claudeTextBlocks = claudePayload.message.content.filter((b) => b.type === "text");
    expect(claudeImageBlocks).toHaveLength(1);
    expect(claudeImageBlocks[0]?.source?.media_type).toBe("image/png");
    expect(claudeTextBlocks[0]?.text).toContain("<attached-files>");
    expect(claudeTextBlocks[0]?.text).toContain("extends Node2D");
  });
});
