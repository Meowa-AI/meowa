// M5 声明式官方游戏模板引擎（内置精选品类模板秒级实例化 + 双源 GCS/OSS 远程包 SHA-256 强校验 + SKILL.md 自动装配）
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { CanonicalCanvasBoard, GameDataTableDocument } from "../../shared/canvas-contract.js";
import type { GameTuningDocument } from "../../shared/game-tuning.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import type {
  CreateFromTemplateRequest,
  CreateFromTemplateResponse,
  RemoteTemplateArchiveMirror,
  StarterTemplateDescriptor,
} from "../../shared/templates.js";
import {
  buildGodotKeepImportFileContent,
  serializeGameTableToCsv,
} from "../canvas/canvas-service.js";
import { resolveBundledResourcePath } from "../infra/resource-paths.js";
import type { ProjectRegistry } from "./projects.js";
import {
  computeSha256Hex,
  type AtomicFileWriteSpec,
  type WorkspaceWriteCoordinator,
} from "./write-coordinator.js";

interface TemplateCatalogFile {
  readonly version: 1;
  readonly templates: readonly StarterTemplateDescriptor[];
}

/**
 * 从海外 GCS / 国内 OSS 双源镜像拉取远程模板包并执行严格 SHA-256 完整性校验：
 * 任一字节被篡改或哈希不符立即抛错阻断落盘。
 */
export async function fetchAndVerifyRemoteMirrorBytes(
  mirror: RemoteTemplateArchiveMirror,
): Promise<Uint8Array> {
  const urls = [mirror.ossUrl, mirror.gcsUrl].filter((u) => u && u.trim().length > 0);
  let lastError: Error | null = null;

  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${url}`);
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      const actualSha = createHash("sha256").update(buf).digest("hex").toLowerCase();
      const expectedSha = mirror.sha256.trim().toLowerCase();
      if (actualSha !== expectedSha) {
        throw new Error(
          `Remote template SHA-256 mismatch: expected ${expectedSha}, got ${actualSha}`,
        );
      }
      return buf;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error("No valid remote template mirror URL configured.");
}

async function collectDirectoryFilesRecursive(
  rootDir: string,
  relPrefix = "",
): Promise<Array<{ readonly relativePath: string; readonly content: Uint8Array }>> {
  const fullDir = relPrefix ? path.join(rootDir, relPrefix) : rootDir;
  const entries = await readdir(fullDir, { withFileTypes: true });
  const results: Array<{ readonly relativePath: string; readonly content: Uint8Array }> = [];

  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...(await collectDirectoryFilesRecursive(rootDir, rel)));
    } else if (entry.isFile()) {
      const bytes = await readFile(path.join(rootDir, rel));
      results.push({ relativePath: rel, content: bytes });
    }
  }
  return results;
}

export class StarterTemplateService {
  readonly #templatesRoot: string;
  readonly #skillsRoot: string;
  #catalog: readonly StarterTemplateDescriptor[] = [];

  constructor(
    repositoryRoot: string,
    private readonly projects: ProjectRegistry,
    private readonly coordinator: WorkspaceWriteCoordinator,
  ) {
    this.#templatesRoot = resolveBundledResourcePath(repositoryRoot, "templates");
    this.#skillsRoot = resolveBundledResourcePath(repositoryRoot, "skills");
  }

  async load(): Promise<void> {
    const catalogPath = path.join(this.#templatesRoot, "catalog.json");
    if (!existsSync(catalogPath)) {
      this.#catalog = [];
      return;
    }
    const raw = JSON.parse(await readFile(catalogPath, "utf8")) as TemplateCatalogFile;
    this.#catalog = raw.templates ?? [];
  }

  listTemplates(): readonly StarterTemplateDescriptor[] {
    return this.#catalog;
  }

  getTemplate(templateId: string): StarterTemplateDescriptor | undefined {
    return this.#catalog.find((t) => t.id === templateId);
  }

  /**
   * 基于选定官方品类模板一键创建受信任游戏工程：
   * 1) 写入模板代码/场景、GDD 与结构化数值配表（及派生 CSV）；
   * 2) 注入推荐的引擎与资产 SKILL.md 至 .meowa/skills/ 及 AGENTS.md 索引；
   * 3) 自动生成绑定了 GDD、配表、HUD 与场景入口的 Canonical 主画布。
   */
  async createProjectFromTemplate(
    templateId: string,
    req: CreateFromTemplateRequest = {},
  ): Promise<CreateFromTemplateResponse> {
    const template = this.getTemplate(templateId);
    if (!template) {
      throw new Error(`Starter template not found: ${templateId}`);
    }

    const project = await this.projects.createOrOpenProject({
      name: req.projectName?.trim() || template.title.en,
      workspacePath: req.targetWorkspacePath,
      engineKind: template.engineKind,
      origin: "created",
      templateId: template.id,
    });

    const batch: AtomicFileWriteSpec[] = [];
    let gddRelPath = "design/gdd.md";
    let gddContent = `# ${project.name}\n`;
    let tableRelPath: string | null = null;
    let tableDoc: GameDataTableDocument | null = null;
    let tableRawText = "";

    if (template.bundledDirName) {
      const bundleDir = path.join(this.#templatesRoot, template.bundledDirName);
      const files = await collectDirectoryFilesRecursive(bundleDir);
      for (const f of files) {
        batch.push({ relativePath: f.relativePath, content: f.content });
        if (f.relativePath.startsWith("design/") && f.relativePath.endsWith(".md")) {
          gddRelPath = f.relativePath;
          gddContent = Buffer.from(f.content).toString("utf8");
        } else if (f.relativePath.startsWith("data/") && f.relativePath.endsWith(".table.json")) {
          tableRelPath = f.relativePath;
          tableRawText = Buffer.from(f.content).toString("utf8");
          try {
            tableDoc = JSON.parse(tableRawText) as GameDataTableDocument;
          } catch {
            tableDoc = null;
          }
        }
      }
    } else if (template.remoteMirror) {
      const verifiedJsonBytes = await fetchAndVerifyRemoteMirrorBytes(template.remoteMirror);
      const remoteBundle = JSON.parse(
        Buffer.from(verifiedJsonBytes).toString("utf8"),
      ) as { files: Record<string, string> };
      for (const [relPath, text] of Object.entries(remoteBundle.files ?? {})) {
        batch.push({ relativePath: relPath, content: text });
      }
    }

    // 自动为模板中的 .table.json 同步生成一份运行时可读的派生 CSV 及 Godot importer="keep" 保护文件
    let derivedCsvPath: string | undefined;
    if (tableRelPath && tableDoc) {
      derivedCsvPath = tableRelPath.replace(/\.table\.json$/u, ".csv");
      batch.push({
        relativePath: derivedCsvPath,
        content: serializeGameTableToCsv(tableDoc),
      });
      batch.push({
        relativePath: `${derivedCsvPath}.import`,
        content: buildGodotKeepImportFileContent(),
      });
    }

    // 拷贝推荐技能包至工程内 .meowa/skills/<skillId>/SKILL.md 并生成精炼英文 AGENTS.md 索引
    const installedSkills: string[] = [];
    for (const skillId of template.recommendedSkills) {
      const skillFile = path.join(this.#skillsRoot, skillId, "SKILL.md");
      if (existsSync(skillFile)) {
        const skillText = await readFile(skillFile, "utf8");
        batch.push({
          relativePath: `.meowa/skills/${skillId}/SKILL.md`,
          content: skillText,
        });
        installedSkills.push(skillId);
      }
    }

    if (installedSkills.length > 0) {
      const agentsMd = [
        `# ${project.name} — Meowa Studio Agent Guide`,
        "",
        `Starter Genre: \`${template.genre}\` | Engine: \`${template.engineKind}\``,
        "",
        "Read the project skills before making gameplay or asset changes:",
        ...installedSkills.map((s) => `- \`.meowa/skills/${s}/SKILL.md\``),
        "",
        "- Keep `design/gdd.md` and `data/*.table.json` synchronized with gameplay mechanics.",
        "",
      ].join("\n");
      batch.push({ relativePath: "AGENTS.md", content: agentsMd });
    }

    // 为起步模板自动预置品类专属实时手感调参表（Godot: data/tuning.json · Web: tuning.json / public/tuning.json），开局即可免重启拖动滑块调优手感
    const hasTuningAlready = batch.some(
      (item) =>
        item.relativePath === "data/tuning.json" ||
        item.relativePath === "public/tuning.json" ||
        item.relativePath === "tuning.json",
    );
    if (!hasTuningAlready) {
      const hasPublicDir = batch.some((item) => item.relativePath.startsWith("public/"));
      const tuningRel =
        template.engineKind === "web"
          ? hasPublicDir
            ? "public/tuning.json"
            : "tuning.json"
          : "data/tuning.json";
      const starterTuning: GameTuningDocument = buildStarterTuningForGenre(template.genre);
      batch.push({
        relativePath: tuningRel,
        content: `${JSON.stringify(starterTuning, null, 2)}\n`,
      });
    }

    // 构建预绑定了策划案、数值表、UI 与入口卡片的 Canonical 主画布
    const starterBoard: CanonicalCanvasBoard = {
      format: "meowa-canonical-canvas",
      schemaVersion: 1,
      id: "main",
      title: `${project.name} Canvas`,
      revision: 1,
      elements: [
        {
          id: "node_gdd_main",
          type: "document",
          title: "Game Design Document",
          x: 60,
          y: 60,
          width: 340,
          height: 250,
          document: {
            schemaVersion: 1,
            readonlyPreviewExcerpt: gddContent.slice(0, 240),
            wordCount: gddContent.trim().split(/\s+/u).length,
          },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: gddRelPath,
            syncedSha256: computeSha256Hex(gddContent),
          },
        },
        ...(tableRelPath && tableDoc
          ? [
              {
                id: "node_table_main",
                type: "table" as const,
                title: tableDoc.title,
                x: 440,
                y: 60,
                width: 380,
                height: 250,
                table: {
                  schemaVersion: 1 as const,
                  columnCount: tableDoc.columns.length,
                  rowCount: tableDoc.rows.length,
                  ...(derivedCsvPath ? { derivedCsvPath } : {}),
                },
                workspaceBinding: {
                  schemaVersion: 1 as const,
                  relativePath: tableRelPath,
                  syncedSha256: computeSha256Hex(tableRawText),
                },
              },
            ]
          : []),
        {
          id: "node_scene_entry",
          type: "scene-entry",
          title:
            template.engineKind === "web"
              ? "Playable Web Entry (/)"
              : "Main Scene (res://main.tscn)",
          x: 60,
          y: 350,
          width: 300,
          height: 120,
          sceneEntry: {
            schemaVersion: 1,
            engine: template.engineKind === "web" ? "web" : "godot",
            targetPath: template.engineKind === "web" ? "/" : "res://main.tscn",
          },
        },
        {
          id: "node_hud_layout",
          type: "ui",
          title: "Starter HUD Layout",
          x: 440,
          y: 350,
          width: 260,
          height: 140,
          payload: { widgetCount: 3 },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: "meowa/ui/node_hud_layout/node_hud_layout.tscn",
          },
        },
      ],
    };

    batch.push({
      relativePath: `${PROJECT_PATHS.canvasBoardsDir}/main.json`,
      content: `${JSON.stringify(starterBoard, null, 2)}\n`,
    });

    await this.coordinator.writeBatchAtomically(project.workspacePath, batch);

    return {
      project,
      template,
      installedSkills,
    };
  }
}

function buildStarterTuningForGenre(genre: string): GameTuningDocument {
  if (genre === "action-platformer") {
    return {
      schemaVersion: 1,
      parameters: [
        { id: "jump_velocity", label: "Jump Velocity", type: "number", value: 420, min: 180, max: 900, step: 10 },
        { id: "coyote_ms", label: "Coyote Time (ms)", type: "number", value: 90, min: 0, max: 250, step: 10 },
        { id: "double_jump", label: "Enable Double Jump", type: "boolean", value: true },
      ],
    };
  }
  if (genre === "deckbuilder-roguelike") {
    return {
      schemaVersion: 1,
      parameters: [
        { id: "starting_energy", label: "Turn Energy", type: "number", value: 3, min: 1, max: 8, step: 1 },
        { id: "hand_size", label: "Draw Count", type: "number", value: 5, min: 3, max: 10, step: 1 },
        { id: "show_enemy_intent", label: "Show Enemy Intent", type: "boolean", value: true },
      ],
    };
  }
  return {
    schemaVersion: 1,
    parameters: [
      { id: "player_speed", label: "Player Speed", type: "number", value: 240, min: 80, max: 600, step: 10 },
      { id: "spawn_rate", label: "Enemy Spawn Rate", type: "number", value: 1.5, min: 0.2, max: 8, step: 0.1 },
      { id: "screen_shake", label: "Screen Shake", type: "boolean", value: true },
    ],
  };
}
