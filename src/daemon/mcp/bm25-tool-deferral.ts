// 本地 BM25 延迟工具渐进暴露桥（tool_search / tool_describe / tool_call）
// 严格遵循三模审计安全收紧规范：
// 1. 支持单次批量派发 calls[]，盲调缺参时在错误中直接附带目标完整 JSON Schema 省去额外往返；
// 2. 拒绝任何含非本地外部 $ref（如 http:// / file://）的工具 Schema，彻底阻断远程拉取与 SSRF；
// 3. 在执行前强制二次解析真实底层工具并重验当前信任域与 Plan 只读权限，严禁桥接器沦为权限绕过通道！

import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { Check, Errors } from "typebox/value";
import type { PromptMode } from "../../shared/contracts.js";

/** 检验 JSON Schema 是否包含外部引用（非 `#/...` 内部引用一律视为不安全外部 $ref 阻断） */
export function hasExternalJsonSchemaRef(schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return false;
  if (Array.isArray(schema)) {
    return schema.some((item) => hasExternalJsonSchemaRef(item));
  }
  const rec = schema as Record<string, unknown>;
  if (typeof rec.$ref === "string" && !rec.$ref.startsWith("#/")) {
    return true;
  }
  return Object.values(rec).some((val) => hasExternalJsonSchemaRef(val));
}

function tokenizeForBm25(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_\u4e00-\u9fa5]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

/** 对工具目录执行轻量确定性 Okapi BM25 相关性排序 */
export function rankToolsByBm25(
  catalog: readonly ToolDefinition[],
  query: string,
  limit = 8,
): ReadonlyArray<{ readonly name: string; readonly description: string; readonly score: number }> {
  const queryTerms = tokenizeForBm25(query);
  if (queryTerms.length === 0 || catalog.length === 0) {
    return catalog.slice(0, limit).map((t) => ({
      name: t.name,
      description: t.description.slice(0, 240),
      score: 0,
    }));
  }

  const docs = catalog.map((tool) => {
    const tokens = tokenizeForBm25(`${tool.name} ${tool.name} ${tool.label ?? ""} ${tool.description}`);
    const freq = new Map<string, number>();
    for (const tk of tokens) {
      freq.set(tk, (freq.get(tk) ?? 0) + 1);
    }
    return { tool, len: tokens.length, freq };
  });

  const avgDl = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);
  const k1 = 1.5;
  const b = 0.75;
  const nDocs = docs.length;

  const df = new Map<string, number>();
  for (const term of new Set(queryTerms)) {
    let count = 0;
    for (const d of docs) {
      if (d.freq.has(term)) count += 1;
    }
    df.set(term, count);
  }

  const scored = docs.map((d) => {
    let score = 0;
    for (const term of queryTerms) {
      const tf = d.freq.get(term) ?? 0;
      if (tf === 0) continue;
      const docFreq = df.get(term) ?? 0;
      const idf = Math.log(1 + (nDocs - docFreq + 0.5) / (docFreq + 0.5));
      const norm = tf + k1 * (1 - b + b * (d.len / Math.max(1, avgDl)));
      score += idf * ((tf * (k1 + 1)) / norm);
    }
    return {
      name: d.tool.name,
      description: d.tool.description.slice(0, 240),
      score: Number(score.toFixed(4)),
    };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function createProgressiveToolBridgeDefinitions(params: {
  readonly getCatalog: () => Promise<{
    readonly tools: readonly ToolDefinition[];
    readonly readOnlyToolNames: ReadonlySet<string>;
  }>;
  readonly getTrusted: () => boolean;
  readonly getDynamicMode: () => PromptMode;
}): readonly ToolDefinition[] {
  return [
    defineTool({
      name: "tool_search",
      label: "Search Available Studio & MCP Tools (BM25)",
      description:
        "Search all available studio, workshop, engine, and external MCP tools by keyword or capability using local BM25 ranking.",
      parameters: Type.Object({
        query: Type.String({ description: "Keywords describing the needed capability." }),
        limit: Type.Optional(Type.Number({ minimum: 1, maximum: 25 })),
      }),
      execute: async (_callId, input, signal) => {
        signal?.throwIfAborted();
        const { tools, readOnlyToolNames } = await params.getCatalog();
        const ranked = rankToolsByBm25(tools, input.query, input.limit ?? 8).map((item) => ({
          ...item,
          readOnlySafe: readOnlyToolNames.has(item.name),
        }));
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ matches: ranked }, null, 2) }],
          details: { matches: ranked },
        };
      },
    }),

    defineTool({
      name: "tool_describe",
      label: "Describe Tool Parameter Schema",
      description: "Inspect the full JSON Schema and description of one or more tools by name.",
      parameters: Type.Object({
        names: Type.Array(Type.String(), { minItems: 1, maxItems: 10 }),
      }),
      execute: async (_callId, input, signal) => {
        signal?.throwIfAborted();
        const { tools, readOnlyToolNames } = await params.getCatalog();
        const byName = new Map(tools.map((t) => [t.name, t]));
        const schemas = input.names.map((n) => {
          const found = byName.get(n);
          if (!found) return { name: n, found: false };
          return {
            name: found.name,
            found: true,
            readOnlySafe: readOnlyToolNames.has(found.name),
            description: found.description.slice(0, 500),
            parameters: found.parameters,
          };
        });
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ tools: schemas }, null, 2) }],
          details: { tools: schemas },
        };
      },
    }),

    defineTool({
      name: "tool_call",
      label: "Invoke Discovered Tool or Batch of Tools",
      description:
        "Invoke a single discovered tool or an ordered batch (`calls[]`) with local schema validation and underlying permission enforcement.",
      parameters: Type.Object({
        name: Type.Optional(Type.String({ description: "Single tool name to call." })),
        arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
        calls: Type.Optional(
          Type.Array(
            Type.Object({
              name: Type.String(),
              arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
            }),
            { minItems: 1, maxItems: 20 },
          ),
        ),
      }),
      execute: async (callId, input, signal, onUpdate, ctx) => {
        signal?.throwIfAborted();
        const batch =
          input.calls && input.calls.length > 0
            ? input.calls
            : input.name
              ? [{ name: input.name, arguments: input.arguments ?? {} }]
              : [];
        if (batch.length === 0) {
          throw new Error("tool_call requires either `name` or a non-empty `calls[]` array.");
        }

        // 防递归自调死循环
        for (const item of batch) {
          if (
            item.name === "tool_call" ||
            item.name === "tool_search" ||
            item.name === "tool_describe"
          ) {
            throw new Error(`Nested bridge invocation of "${item.name}" is prohibited.`);
          }
        }

        const { tools, readOnlyToolNames } = await params.getCatalog();
        const byName = new Map(tools.map((t) => [t.name, t]));
        const trusted = params.getTrusted();
        const mode = params.getDynamicMode();

        const results: Array<{
          readonly name: string;
          readonly ok: boolean;
          readonly output?: unknown;
          readonly error?: string;
          readonly expectedSchema?: unknown;
        }> = [];

        for (let i = 0; i < batch.length; i += 1) {
          const item = batch[i]!;
          const target = byName.get(item.name);
          if (!target) {
            results.push({
              name: item.name,
              ok: false,
              error: `Tool "${item.name}" not found in current trust domain.`,
            });
            continue;
          }

          // 二次底层权限重验：严禁借 tool_call 绕过未信任或 Plan 只读边界！
          if (!trusted && !readOnlyToolNames.has(target.name)) {
            results.push({
              name: item.name,
              ok: false,
              error: `UNTRUSTED_WORKSPACE_READ_ONLY: Underlying tool "${target.name}" is blocked.`,
            });
            continue;
          }
          if (mode === "plan" && !readOnlyToolNames.has(target.name)) {
            results.push({
              name: item.name,
              ok: false,
              error: `PLAN_MODE_READ_ONLY: Underlying tool "${target.name}" is blocked in Plan mode.`,
            });
            continue;
          }

          // 阻断恶意外部 $ref Schema
          if (hasExternalJsonSchemaRef(target.parameters)) {
            results.push({
              name: item.name,
              ok: false,
              error: `EXTERNAL_SCHEMA_REF_BLOCKED: Tool "${target.name}" contains disallowed external $ref.`,
            });
            continue;
          }

          const argsObj = item.arguments ?? {};
          if (!Check(target.parameters, argsObj)) {
            const issues = [...Errors(target.parameters, argsObj)]
              .slice(0, 4)
              .map((e) => `${e.instancePath || "/"}: ${e.message}`)
              .join("; ");
            // 盲调缺参直接回显完整目标 Schema，省去额外一轮 tool_describe！
            results.push({
              name: item.name,
              ok: false,
              error: `Invalid arguments: ${issues}`,
              expectedSchema: target.parameters,
            });
            continue;
          }

          try {
            const res = await target.execute(`${callId}/${String(i)}`, argsObj as never, signal, onUpdate, ctx);
            results.push({
              name: item.name,
              ok: true,
              output: res.details ?? res.content,
            });
          } catch (err) {
            results.push({
              name: item.name,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        const hasFailure = results.some((r) => !r.ok);
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ ok: !hasFailure, results }, null, 2) }],
          details: { ok: !hasFailure, results },
        };
      },
    }),
  ];
}
