// 跨策划案、数值表、Godot 场景/脚本、Web 模块与云端资产血缘的统一游戏上下文图谱（GameContextGraph）

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import type { GameDataTableDocument } from "../../shared/canvas-contract.js";
import { isUnifiedHarnessExcluded } from "../../shared/harness-contracts.js";
import {
  isForceKeptInSnapshot,
  PROJECT_PATHS,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import { parseTscnSceneTree } from "../godot/tscn-parser.js";

export type GameGraphNodeKind =
  | "gdd_doc"
  | "data_table"
  | "tuning_config"
  | "godot_scene"
  | "godot_script"
  | "web_module"
  | "game_asset";

export interface GameContextGraphNode {
  readonly id: string;
  readonly kind: GameGraphNodeKind;
  readonly relativePath: string;
  readonly title: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface GameContextGraphEdge {
  readonly from: string;
  readonly to: string;
  readonly relation:
    | "references_path"
    | "derives_csv"
    | "instances_scene"
    | "attaches_script"
    | "loads_resource"
    | "connects_signal"
    | "imports_module";
  readonly detail?: string;
}

export interface GameContextGraphDiagnostic {
  readonly severity: "warning" | "error";
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly message: string;
}

export interface GameContextGraphSnapshot {
  readonly generatedAt: string;
  readonly nodes: readonly GameContextGraphNode[];
  readonly edges: readonly GameContextGraphEdge[];
  readonly diagnostics: readonly GameContextGraphDiagnostic[];
}

export class GameContextGraphService {
  /** 全量构建当前工程的结构化上下文依赖图谱并检测悬空引用 */
  async buildGraph(workspaceRoot: string): Promise<GameContextGraphSnapshot> {
    const nodes: GameContextGraphNode[] = [];
    const edges: GameContextGraphEdge[] = [];
    const diagnostics: GameContextGraphDiagnostic[] = [];
    const existingFiles = new Set<string>();
    const gitignoreMatcher = await loadGraphRootGitignore(workspaceRoot);

    const walkCollect = async (relDir: string): Promise<void> => {
      const fullDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
      const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const relPosix = relDir ? `${toPosixRelativePath(relDir)}/${entry.name}` : entry.name;
        if (isUnifiedHarnessExcluded(relPosix)) continue;
        if (gitignoreMatcher) {
          const checkTarget = entry.isDirectory() ? `${relPosix}/` : relPosix;
          if (
            gitignoreMatcher.ignores(checkTarget) &&
            !isForceKeptInSnapshot(relPosix, entry.isDirectory())
          ) {
            continue;
          }
        }
        if (entry.isDirectory()) {
          await walkCollect(relPosix);
        } else if (entry.isFile()) {
          existingFiles.add(relPosix);
        }
      }
    };
    await walkCollect("");

    for (const relPath of [...existingFiles].sort()) {
      const fullPath = path.join(workspaceRoot, relPath);
      const lower = relPath.toLowerCase();

      // 1. 策划文档 design/*.md
      if (relPath.startsWith("design/") && lower.endsWith(".md")) {
        const text = await readFile(fullPath, "utf8").catch(() => "");
        const headings = [...text.matchAll(/^#{1,3}\s+(.+)$/gmu)].map((m) => m[1]!.trim());
        nodes.push({
          id: relPath,
          kind: "gdd_doc",
          relativePath: relPath,
          title: headings[0] ?? path.basename(relPath, ".md"),
          metadata: { headings: headings.slice(0, 20), wordCount: text.trim().split(/\s+/u).length },
        });
        for (const refMatch of text.matchAll(/(?:res:\/\/|data\/|scenes\/|scripts\/)([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/gu)) {
          const rawTarget = refMatch[0].replace(/^res:\/\//iu, "");
          edges.push({ from: relPath, to: rawTarget, relation: "references_path" });
        }
        continue;
      }

      // 2. 数值策划表 data/*.table.json
      if (lower.endsWith(".table.json")) {
        try {
          const parsed = JSON.parse(await readFile(fullPath, "utf8")) as GameDataTableDocument;
          const stem = relPath.slice(0, -".table.json".length);
          const csvCandidate = `${stem}.csv`;
          nodes.push({
            id: relPath,
            kind: "data_table",
            relativePath: relPath,
            title: parsed.title || path.basename(relPath),
            metadata: {
              columns: parsed.columns?.map((c) => `${c.name}:${c.valueType}`) ?? [],
              rowCount: parsed.rows?.length ?? 0,
              hasDerivedCsv: existingFiles.has(csvCandidate),
              hasKeepImport: existingFiles.has(`${csvCandidate}.import`),
            },
          });
          if (existingFiles.has(csvCandidate)) {
            edges.push({ from: relPath, to: csvCandidate, relation: "derives_csv" });
            if (!existingFiles.has(`${csvCandidate}.import`)) {
              diagnostics.push({
                severity: "warning",
                sourcePath: relPath,
                targetPath: `${csvCandidate}.import`,
                message: `Derived CSV "${csvCandidate}" is missing companion .csv.import with importer="keep".`,
              });
            }
          }
        } catch {
          // 跳过格式损坏的 JSON
        }
        continue;
      }

      // 3. 实时手感调参文件 tuning.json
      if (relPath === "data/tuning.json" || relPath === "public/tuning.json" || relPath === "tuning.json") {
        const raw = await readFile(fullPath, "utf8").catch(() => "{}");
        let paramIds: string[] = [];
        try {
          const parsed = JSON.parse(raw) as { parameters?: Array<{ id?: string }> };
          paramIds = (parsed.parameters ?? []).map((p) => String(p.id ?? "")).filter(Boolean);
        } catch {
          // 忽略解析异常
        }
        nodes.push({
          id: relPath,
          kind: "tuning_config",
          relativePath: relPath,
          title: "Game Feel Tuning",
          metadata: { parameterIds: paramIds },
        });
        continue;
      }

      // 4. Godot 场景文件 *.tscn
      if (lower.endsWith(".tscn")) {
        const tscnText = await readFile(fullPath, "utf8").catch(() => "");
        const parsed = parseTscnSceneTree(tscnText);
        const connections = [...tscnText.matchAll(/\[connection\s+([^\]]+)\]/gu)].map((m) => m[1]!);
        nodes.push({
          id: relPath,
          kind: "godot_scene",
          relativePath: relPath,
          title: parsed.nodes[0]?.name ?? path.basename(relPath, ".tscn"),
          metadata: {
            rootType: parsed.nodes[0]?.type ?? "Inherited",
            nodeCount: parsed.nodes.length,
            nodePaths: parsed.nodes.slice(0, 40).map((n) => `${n.path}(${n.type ?? "Instance"})`),
            connectionCount: connections.length,
          },
        });

        for (const extMatch of tscnText.matchAll(
          /\[ext_resource\s+[^\]]*type="([^"]+)"[^\]]*path="res:\/\/([^"]+)"/gu,
        )) {
          const extType = extMatch[1]!;
          const targetRel = extMatch[2]!;
          const relation =
            extType === "PackedScene"
              ? "instances_scene"
              : extType === "Script"
                ? "attaches_script"
                : "loads_resource";
          edges.push({ from: relPath, to: targetRel, relation, detail: extType });
          if (!existingFiles.has(targetRel)) {
            diagnostics.push({
              severity: "error",
              sourcePath: relPath,
              targetPath: targetRel,
              message: `Scene "${relPath}" references missing ${extType} "res://${targetRel}".`,
            });
          }
        }
        continue;
      }

      // 5. Godot 脚本 *.gd
      if (lower.endsWith(".gd")) {
        const gdText = await readFile(fullPath, "utf8").catch(() => "");
        const extendsMatch = /^\s*extends\s+([A-Za-z0-9_."/]+)/mu.exec(gdText);
        const exports = [...gdText.matchAll(/^\s*@export[^\r\n]*\bvar\s+([A-Za-z0-9_]+)/gmu)].map(
          (m) => m[1]!,
        );
        const signals = [...gdText.matchAll(/^\s*signal\s+([A-Za-z0-9_]+)/gmu)].map(
          (m) => m[1]!,
        );
        nodes.push({
          id: relPath,
          kind: "godot_script",
          relativePath: relPath,
          title: path.basename(relPath),
          metadata: {
            extendsClass: extendsMatch?.[1] ?? "RefCounted",
            exports,
            signals,
          },
        });

        for (const resRef of gdText.matchAll(/"res:\/\/([^"\r\n]+)"/gu)) {
          const targetRel = resRef[1]!;
          edges.push({ from: relPath, to: targetRel, relation: "loads_resource" });
          if (!existingFiles.has(targetRel) && !targetRel.startsWith(".godot/")) {
            diagnostics.push({
              severity: "error",
              sourcePath: relPath,
              targetPath: targetRel,
              message: `GDScript "${relPath}" references missing resource "res://${targetRel}".`,
            });
          }
        }
        continue;
      }

      // 6. Web 模块入口与脚本
      if (
        relPath === "index.html" ||
        (relPath.startsWith("src/") && /\.(?:ts|tsx|js|jsx)$/iu.test(lower))
      ) {
        const srcText = await readFile(fullPath, "utf8").catch(() => "");
        nodes.push({
          id: relPath,
          kind: "web_module",
          relativePath: relPath,
          title: path.basename(relPath),
          metadata: { byteLength: Buffer.byteLength(srcText, "utf8") },
        });
        for (const imp of srcText.matchAll(/from\s+["'](\.[^"']+)["']/gu)) {
          const resolved = toPosixRelativePath(
            path.normalize(path.join(path.dirname(relPath), imp[1]!)),
          );
          edges.push({ from: relPath, to: resolved, relation: "imports_module" });
        }
        continue;
      }

      // 7. 关键美术/音频资产
      if (/\.(?:png|webp|wav|ogg|mp3|glb|gltf)$/iu.test(lower) && !relPath.startsWith(".meowa/")) {
        nodes.push({
          id: relPath,
          kind: "game_asset",
          relativePath: relPath,
          title: path.basename(relPath),
          metadata: { hasGodotImport: existingFiles.has(`${relPath}.import`) },
        });
      }
    }

    // 补充读取云端资产映射表（若存在）
    const assetLinksPath = path.join(
      workspaceRoot,
      PROJECT_PATHS.localTransientDir,
      "asset-links.json",
    );
    if (existsSync(assetLinksPath)) {
      try {
        const links = JSON.parse(await readFile(assetLinksPath, "utf8")) as Array<{
          workspaceRelativePath?: string;
          renderingMode?: string;
        }>;
        for (const item of links) {
          if (!item.workspaceRelativePath) continue;
          const idx = nodes.findIndex((n) => n.relativePath === item.workspaceRelativePath);
          if (idx >= 0) {
            const prev = nodes[idx]!;
            nodes[idx] = {
              ...prev,
              metadata: { ...prev.metadata, cloudRenderingMode: item.renderingMode },
            };
          }
        }
      } catch {
        // 忽略瞬态映射损坏
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      nodes,
      edges,
      diagnostics,
    };
  }

  /** 按路径或关键词检索上下游依赖邻域（供 Agent 在修改场景/配表前精准评估波及面） */
  async queryContextNeighborhood(
    workspaceRoot: string,
    query?: string,
    limit = 25,
  ): Promise<{
    readonly matchedNodes: readonly GameContextGraphNode[];
    readonly upstreamEdges: readonly GameContextGraphEdge[];
    readonly downstreamEdges: readonly GameContextGraphEdge[];
    readonly diagnostics: readonly GameContextGraphDiagnostic[];
  }> {
    const graph = await this.buildGraph(workspaceRoot);
    const maxNodes = Math.max(1, Math.min(100, limit));
    if (!query || !query.trim()) {
      return {
        matchedNodes: graph.nodes.slice(0, maxNodes),
        upstreamEdges: graph.edges.slice(0, 80),
        downstreamEdges: [],
        diagnostics: graph.diagnostics,
      };
    }

    const q = query.trim().toLowerCase().replace(/^res:\/\//iu, "");
    const matchedNodes = graph.nodes
      .filter(
        (n) =>
          n.relativePath.toLowerCase().includes(q) ||
          n.title.toLowerCase().includes(q) ||
          JSON.stringify(n.metadata).toLowerCase().includes(q),
      )
      .slice(0, maxNodes);
    const matchedIds = new Set(matchedNodes.map((n) => n.id));
    const downstreamEdges = graph.edges.filter((e) => matchedIds.has(e.from));
    const upstreamEdges = graph.edges.filter((e) => matchedIds.has(e.to));

    return {
      matchedNodes,
      upstreamEdges,
      downstreamEdges,
      diagnostics: graph.diagnostics,
    };
  }
}

async function loadGraphRootGitignore(workspaceRoot: string): Promise<Ignore | null> {
  try {
    const raw = await readFile(path.join(workspaceRoot, ".gitignore"), "utf8");
    return ignore().add(raw);
  } catch {
    return null;
  }
}
