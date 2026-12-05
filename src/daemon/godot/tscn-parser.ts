// 纯函数解析与修改 Godot 4 文本场景 (.tscn) 结构，保留原有 sub_resource 与段落顺序
import { randomUUID } from "node:crypto";
import type {
  ParsedTscnSceneTree,
  SceneNodeOperation,
  TscnSceneNodeInfo,
} from "../../shared/godot.js";

function parseHeaderAttributes(headerBody: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_]+)\s*=\s*("[^"]*"|[^\s\]]+)/gu;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(headerBody)) !== null) {
    const key = match[1]!;
    const rawVal = match[2]!;
    attrs[key] =
      rawVal.startsWith('"') && rawVal.endsWith('"') ? rawVal.slice(1, -1) : rawVal;
  }
  return attrs;
}

function computeNodePath(parentAttr: string | undefined, name: string, isRoot: boolean): string {
  if (isRoot || parentAttr === undefined) return ".";
  if (parentAttr === ".") return name;
  return `${parentAttr}/${name}`;
}

function formatTscnPropertyValue(value: string | number | boolean): string {
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  const trimmed = value.trim();
  if (
    /^(?:Vector[234]i?|Color|Rect2i?|Transform[23]D|ExtResource|SubResource|NodePath|Packed\w+Array|&"|\d)/u.test(
      trimmed,
    )
  ) {
    return trimmed;
  }
  return JSON.stringify(value);
}

/** 解析 Godot 4 .tscn 文本，提取外部资源引用表与完整节点层级属性树 */
export function parseTscnSceneTree(tscnText: string): ParsedTscnSceneTree {
  const normalized = tscnText.replace(/\r\n/gu, "\n");
  const lines = normalized.split("\n");
  let format = 3;
  const extResources: Array<{ id: string; type: string; path: string }> = [];
  const nodes: Array<{
    name: string;
    type: string;
    parent: string | null;
    path: string;
    instanceExtId?: string;
    scriptExtId?: string;
    properties: Record<string, string>;
  }> = [];

  let currentSection: "other" | "node" = "other";
  let seenRootNode = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(";")) continue;

    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      const inner = trimmed.slice(1, -1).trim();
      const spaceIdx = inner.search(/\s/u);
      const tag = spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner;
      const attrBody = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : "";
      const attrs = parseHeaderAttributes(attrBody);

      if (tag === "gd_scene") {
        format = Number(attrs.format ?? 3) || 3;
        currentSection = "other";
      } else if (tag === "ext_resource") {
        extResources.push({
          id: attrs.id ?? "",
          type: attrs.type ?? "",
          path: attrs.path ?? "",
        });
        currentSection = "other";
      } else if (tag === "node") {
        const name = attrs.name ?? "Node";
        const parentAttr = attrs.parent;
        const isRoot = !seenRootNode && parentAttr === undefined;
        seenRootNode = true;
        const nodePath = computeNodePath(parentAttr, name, isRoot);
        const instanceMatch = attrs.instance?.match(/ExtResource\(\s*"([^"]+)"\s*\)/u);
        nodes.push({
          name,
          type: attrs.type ?? (instanceMatch ? "InstancedScene" : "Node"),
          parent: parentAttr ?? null,
          path: nodePath,
          ...(instanceMatch?.[1] ? { instanceExtId: instanceMatch[1] } : {}),
          properties: {},
        });
        currentSection = "node";
      } else {
        currentSection = "other";
      }
      continue;
    }

    if (currentSection === "node" && nodes.length > 0) {
      const eqIdx = rawLine.indexOf("=");
      if (eqIdx > 0) {
        const propKey = rawLine.slice(0, eqIdx).trim();
        const propVal = rawLine.slice(eqIdx + 1).trim();
        const activeNode = nodes[nodes.length - 1]!;
        activeNode.properties[propKey] = propVal;
        if (propKey === "script") {
          const scriptMatch = propVal.match(/ExtResource\(\s*"([^"]+)"\s*\)/u);
          if (scriptMatch?.[1]) {
            activeNode.scriptExtId = scriptMatch[1];
          }
        }
      }
    }
  }

  return { format, extResources, nodes: nodes as readonly TscnSceneNodeInfo[] };
}

interface MutableTscnBlock {
  header: string;
  tag: string;
  attrs: Record<string, string>;
  bodyLines: string[];
}

/** 通道 B 离线直接修改磁盘 .tscn 文本，完整保留原有 sub_resource 与未知段落顺序 */
export function applyOfflineTscnOperations(
  tscnText: string,
  operations: readonly SceneNodeOperation[],
): string {
  const normalized = tscnText.replace(/\r\n/gu, "\n");
  const blocks: MutableTscnBlock[] = [];
  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      const inner = trimmed.slice(1, -1).trim();
      const spaceIdx = inner.search(/\s/u);
      const tag = spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner;
      const attrBody = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : "";
      blocks.push({
        header: trimmed,
        tag,
        attrs: parseHeaderAttributes(attrBody),
        bodyLines: [],
      });
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1]!.bodyLines.push(line);
    }
  }

  if (blocks.length === 0) {
    blocks.push({
      header: "[gd_scene format=3]",
      tag: "gd_scene",
      attrs: { format: "3" },
      bodyLines: [""],
    });
  }

  const resolveBlockNodePath = (targetBlock: MutableTscnBlock): string => {
    const firstNode = blocks.find((b) => b.tag === "node");
    const isRoot = targetBlock === firstNode && targetBlock.attrs.parent === undefined;
    return computeNodePath(targetBlock.attrs.parent, targetBlock.attrs.name ?? "Node", isRoot);
  };

  const ensureScriptExtResource = (scriptResPath: string): string => {
    const normalizedPath = scriptResPath.startsWith("res://")
      ? scriptResPath
      : `res://${scriptResPath.replace(/^\/+/u, "")}`;
    const existing = blocks.find(
      (b) => b.tag === "ext_resource" && b.attrs.path === normalizedPath,
    );
    if (existing?.attrs.id) {
      return existing.attrs.id;
    }
    const newId = `script_${randomUUID().slice(0, 8)}`;
    const newExtBlock: MutableTscnBlock = {
      header: `[ext_resource type="Script" path=${JSON.stringify(normalizedPath)} id=${JSON.stringify(newId)}]`,
      tag: "ext_resource",
      attrs: { type: "Script", path: normalizedPath, id: newId },
      bodyLines: [""],
    };
    let insertIdx = 1;
    for (let i = 0; i < blocks.length; i += 1) {
      if (blocks[i]!.tag === "gd_scene" || blocks[i]!.tag === "ext_resource") {
        insertIdx = i + 1;
      }
    }
    blocks.splice(insertIdx, 0, newExtBlock);
    return newId;
  };

  const setBlockProperty = (block: MutableTscnBlock, key: string, formattedVal: string) => {
    const prefixRe = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*=`, "u");
    const existingIdx = block.bodyLines.findIndex((line) => prefixRe.test(line));
    const newLine = `${key} = ${formattedVal}`;
    if (existingIdx >= 0) {
      block.bodyLines[existingIdx] = newLine;
      return;
    }
    const trailingBlankIdx = block.bodyLines.findLastIndex((line) => line.trim() !== "");
    if (trailingBlankIdx >= 0) {
      block.bodyLines.splice(trailingBlankIdx + 1, 0, newLine);
    } else {
      block.bodyLines.unshift(newLine);
    }
  };

  for (const op of operations) {
    if (op.op === "add_node") {
      const hasAnyNode = blocks.some((b) => b.tag === "node");
      const parentAttr = !hasAnyNode ? undefined : (op.parent_path ?? ".");
      if (parentAttr !== undefined && parentAttr !== ".") {
        const parentExists = blocks.some(
          (b) => b.tag === "node" && resolveBlockNodePath(b) === parentAttr,
        );
        if (!parentExists) {
          throw new Error(`Cannot add_node "${op.node_name}": parent node "${parentAttr}" not found.`);
        }
      }
      const headerParts = [
        `name=${JSON.stringify(op.node_name)}`,
        `type=${JSON.stringify(op.node_type)}`,
        ...(parentAttr !== undefined ? [`parent=${JSON.stringify(parentAttr)}`] : []),
      ];
      const bodyLines: string[] = [];
      if (op.properties) {
        for (const [k, v] of Object.entries(op.properties)) {
          bodyLines.push(`${k} = ${formatTscnPropertyValue(v)}`);
        }
      }
      bodyLines.push("");
      blocks.push({
        header: `[node ${headerParts.join(" ")}]`,
        tag: "node",
        attrs: {
          name: op.node_name,
          type: op.node_type,
          ...(parentAttr !== undefined ? { parent: parentAttr } : {}),
        },
        bodyLines,
      });
    } else if (op.op === "remove_node") {
      const target = op.node_path.trim();
      if (!target || target === ".") {
        throw new Error("Cannot remove_node on scene root ('.').");
      }
      let removedCount = 0;
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const blk = blocks[i]!;
        if (blk.tag === "node") {
          const blkPath = resolveBlockNodePath(blk);
          if (blkPath === target || blkPath.startsWith(`${target}/`)) {
            blocks.splice(i, 1);
            removedCount += 1;
          }
        } else if (blk.tag === "connection") {
          // 同步清理指向已删除子树节点的悬空信号连接，防止 Godot 加载 .tscn 时报引用损坏
          const fromNode = blk.attrs.from ?? "";
          const toNode = blk.attrs.to ?? "";
          const fromRemoved = fromNode === target || fromNode.startsWith(`${target}/`);
          const toRemoved = toNode === target || toNode.startsWith(`${target}/`);
          if (fromRemoved || toRemoved) {
            blocks.splice(i, 1);
          }
        }
      }
      if (removedCount === 0) {
        throw new Error(`Cannot remove_node: target node "${target}" not found.`);
      }
    } else if (op.op === "set_property") {
      const nodeBlock = blocks.find(
        (b) => b.tag === "node" && resolveBlockNodePath(b) === op.node_path,
      );
      if (!nodeBlock) {
        throw new Error(`Cannot set_property "${op.property}": target node "${op.node_path}" not found.`);
      }
      setBlockProperty(nodeBlock, op.property, formatTscnPropertyValue(op.value));
    } else if (op.op === "attach_script") {
      const nodeBlock = blocks.find(
        (b) => b.tag === "node" && resolveBlockNodePath(b) === op.node_path,
      );
      if (!nodeBlock) {
        throw new Error(`Cannot attach_script: target node "${op.node_path}" not found.`);
      }
      const extId = ensureScriptExtResource(op.script_path);
      setBlockProperty(nodeBlock, "script", `ExtResource(${JSON.stringify(extId)})`);
    }
  }

  return `${blocks.map((b) => [b.header, ...b.bodyLines].join("\n").trimEnd()).join("\n\n")}\n`;
}
