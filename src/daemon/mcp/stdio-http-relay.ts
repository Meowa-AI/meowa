// 纯 Node 标准库实现的轻量 stdio <-> 本地 HTTP MCP 转发脚本（约 75 行，零第三方依赖）
// 供仅支持 stdio MCP 配置的本地 CLI（如 Claude Code --mcp-config、Codex 或未宣告 http MCP 能力的 ACP Agent）无缝调用本地守护进程的 MeowaMcpHub

import readline from "node:readline";

const targetEndpoint = process.argv[2];
const sessionToken = process.env.MEOWA_MCP_SESSION_TOKEN ?? "";

if (!targetEndpoint || !sessionToken) {
  process.stderr.write("[Meowa MCP Relay] Missing target endpoint or session token.\n");
  process.exit(1);
}

// 立即从自身环境变量抹除会话票据
delete process.env.MEOWA_MCP_SESSION_TOKEN;

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

// 按序串行转发每一条 JSON-RPC 消息至本地守护进程 /mcp/session/:token
let chain = Promise.resolve();

rl.on("line", (rawLine) => {
  const trimmed = rawLine.trim();
  if (!trimmed) return;

  chain = chain
    .then(async () => {
      let parsed: { id?: unknown; method?: unknown };
      try {
        parsed = JSON.parse(trimmed) as { id?: unknown; method?: unknown };
      } catch {
        return;
      }

      // JSON-RPC Notification（无 id 字段，如 notifications/initialized）无需回写响应
      const isNotification = parsed.id === undefined;

      try {
        const response = await fetch(targetEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${sessionToken}`,
          },
          body: trimmed,
        });

        if (isNotification || response.status === 204) {
          return;
        }

        const text = await response.text();
        if (text.trim()) {
          process.stdout.write(`${text.trim()}\n`);
        }
      } catch (err) {
        if (!isNotification) {
          const errReply = JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id ?? null,
            error: {
              code: -32603,
              message: err instanceof Error ? err.message : String(err),
            },
          });
          process.stdout.write(`${errReply}\n`);
        }
      }
    })
    .catch(() => undefined);
});

rl.on("close", () => {
  void chain.finally(() => process.exit(0));
});
