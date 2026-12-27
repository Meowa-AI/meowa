// M6 游戏本地打包导出器与发布清单安全白名单审计（严禁 Service Worker 劫持，放行 .wasm/.pck，拦截 .NET WebGL 误配）
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { ProjectState } from "../../shared/contracts.js";
import { SNAPSHOT_EXCLUDED_ANYWHERE, SNAPSHOT_EXCLUDED_ROOT_PREFIXES } from "../../shared/project-layout.js";
import type {
  ExportPackageResult,
  ExportPackageWarning,
  ExportTargetKind,
} from "../../shared/publish-contract.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import { replaceFileAsync } from "../infra/stored.js";
import { writeZipFile } from "../infra/stream-zip.js";
import type { ZipInputEntry } from "./zip-writer.js";

/** 发布静态构建允许携带的文件后缀白名单（显式放行 Godot WebGL .wasm 与 .pck） */
const ALLOWED_PUBLISH_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".csv",
  ".txt",
  ".md",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".ico",
  ".wav",
  ".ogg",
  ".mp3",
  ".wasm",
  ".pck",
  ".gd",
  ".tscn",
  ".tres",
  ".godot",
  ".cfg",
]);

const FORBIDDEN_SW_FILENAMES = new Set([
  "sw.js",
  "service-worker.js",
  "serviceworker.js",
]);

/**
 * 审计待打包文件表（遵循架构方案 §4.3 清单白名单规范）：
 * 1) 严禁注册或携带 Service Worker（防止单次恶意构建常驻劫持沙箱域响应）；
 * 2) 严禁把 .meowa/local 瞬态票据混入导出包；
 * 3) 校验扩展名位于受控白名单内（包含 .wasm 与 .pck）。
 */
export function auditPublishEntries(entries: readonly ZipInputEntry[]): void {
  if (entries.length === 0) {
    throw new Error("Export bundle contains zero publishable files.");
  }

  for (const entry of entries) {
    const posix = entry.relativePath.replace(/\\/gu, "/");
    const baseLower = path.basename(posix).toLowerCase();

    if (posix.startsWith(".meowa/local/") || posix.startsWith(".meowa/raw/")) {
      throw new Error(`Security block: transient file "${posix}" cannot enter export bundle.`);
    }

    if (FORBIDDEN_SW_FILENAMES.has(baseLower)) {
      throw new Error(
        `Security block: Service Worker script "${posix}" is prohibited in published game bundles.`,
      );
    }

    const ext = path.extname(baseLower);
    if (ext && !ALLOWED_PUBLISH_EXTENSIONS.has(ext)) {
      throw new Error(`Disallowed file extension "${ext}" in publish bundle: ${posix}`);
    }

    if (ext === ".html" || ext === ".js" || ext === ".mjs") {
      const text = Buffer.from(entry.content).toString("utf8");
      if (/navigator\s*\.\s*serviceWorker\s*\.\s*register\s*\(/u.test(text)) {
        throw new Error(
          `Security block: navigator.serviceWorker.register() detected in "${posix}".`,
        );
      }
    }
  }
}

async function scanPublishableFiles(
  workspaceRoot: string,
  relDir = "",
): Promise<ZipInputEntry[]> {
  const fullDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
  const dirEntries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
  const out: ZipInputEntry[] = [];

  for (const d of dirEntries) {
    if (d.isSymbolicLink() || SNAPSHOT_EXCLUDED_ANYWHERE.has(d.name) || d.name === ".meowa") {
      continue;
    }
    const rel = relDir ? `${relDir}/${d.name}` : d.name;
    if (
      SNAPSHOT_EXCLUDED_ROOT_PREFIXES.some(
        (prefix) => rel === prefix || rel.startsWith(`${prefix}/`),
      )
    ) {
      continue;
    }
    if (d.isDirectory()) {
      out.push(...(await scanPublishableFiles(workspaceRoot, rel)));
    } else if (d.isFile()) {
      const ext = path.extname(d.name).toLowerCase();
      if (!ext || ALLOWED_PUBLISH_EXTENSIONS.has(ext) || FORBIDDEN_SW_FILENAMES.has(d.name.toLowerCase())) {
        const bytes = await readFile(path.join(workspaceRoot, rel));
        out.push({ relativePath: rel, content: bytes });
      }
    }
  }
  return out;
}

/** 转义写入壳 HTML 模板的项目文本，消除恶意工程名称导致的反射/存储型 XSS */
function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

export class GameExportPackager {
  constructor(private readonly godotPreviews: GodotPreviewManager) {}

  async exportProjectPackage(
    project: ProjectState,
    target: ExportTargetKind,
  ): Promise<ExportPackageResult> {
    const warnings: ExportPackageWarning[] = [];

    // 若目标是 Godot WebGL，检测是否误用了不支持 WebGL 导出的 Godot .NET / C# 工程或二进制
    if (target === "godot-web") {
      const engineStatus = await this.godotPreviews.getEngineSettings();
      const rootEntries = await readdir(project.workspacePath).catch(() => []);
      const hasCsproj = rootEntries.some((f) => f.toLowerCase().endsWith(".csproj"));
      const binaryLooksMono = /mono|dotnet/iu.test(engineStatus.resolvedPath ?? "");

      if (hasCsproj || binaryLooksMono) {
        warnings.push({
          code: "dotnet-webgl-unsupported",
          message:
            "Godot 4 .NET (C#) builds do not support WebGL export. Switch to stock GDScript or export a desktop package instead.",
        });
      }

      if (!existsSync(path.join(project.workspacePath, "export_presets.cfg"))) {
        warnings.push({
          code: "godot-templates-fallback",
          message:
            "export_presets.cfg / Godot export templates not detected locally; packaged single-thread WebGL-ready project bundle.",
        });
      }
    }

    const entries = await scanPublishableFiles(project.workspacePath);
    auditPublishEntries(entries);

    // 对 Godot WebGL 目标且尚无 index.html 的工程，自动附带单线程 WebGL 壳预览页以便社区沙箱打开
    const hasIndexHtml = entries.some((e) => e.relativePath === "index.html");
    if ((target === "godot-web" || target === "web-zip") && !hasIndexHtml) {
      const safeTitle = escapeHtmlText(project.name);
      const safeTarget = escapeHtmlText(target);
      const shellHtml = `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title></head><body style="background:#10141f;color:#e6edf3;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div><h2>${safeTitle}</h2><p>Packaged by Meowa Studio (${safeTarget}, threads=false)</p></div></body></html>`;
      entries.push({
        relativePath: "index.html",
        content: Buffer.from(shellHtml, "utf8"),
      });
    }

    const releaseDir = path.join(project.workspacePath, "release");
    await mkdir(releaseDir, { recursive: true });
    const safeSlug =
      project.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, "-")
        .replace(/^-+|-+$/gu, "") || "game";

    // 流式直接打包至临时文件并流式计算 SHA-256，彻底告别全包双倍内存缓冲
    const stagingZipPath = path.join(releaseDir, `.export-${randomUUID()}.zip.tmp`);
    let archiveSize = 0;
    let fullSha = "";
    try {
      const packed = await writeZipFile(stagingZipPath, entries);
      archiveSize = packed.archiveSize;
      fullSha = await new Promise<string>((resolve, reject) => {
        const hash = createHash("sha256");
        const rs = createReadStream(stagingZipPath);
        rs.on("data", (chunk: Buffer | string) => {
          hash.update(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
        });
        rs.once("error", reject);
        rs.once("end", () => resolve(hash.digest("hex")));
      });
    } catch (err) {
      await rm(stagingZipPath, { force: true }).catch(() => undefined);
      throw err;
    }

    const buildHash32 = fullSha.slice(0, 32);
    const archivePath = path.join(
      releaseDir,
      `${safeSlug}-${target}-${buildHash32.slice(0, 8)}.zip`,
    );
    await replaceFileAsync(stagingZipPath, archivePath);

    // 判定当前打包产物是否具备真实可运行构建产物（而非把原始 .tscn/.gd 源码包谎报为正式发布包）
    const hasCompiledGodotArtifact = entries.some(
      (e) => e.relativePath.endsWith(".pck") || e.relativePath.endsWith(".wasm"),
    );
    const hasRawGodotScenes = entries.some((e) => e.relativePath.endsWith(".tscn"));
    const exportMode: "release_build" | "source_archive" =
      target === "web-zip" && !hasRawGodotScenes && hasIndexHtml
        ? "release_build"
        : hasCompiledGodotArtifact
          ? "release_build"
          : "source_archive";

    return {
      ok: true,
      target,
      exportMode,
      archivePath,
      archiveSizeBytes: archiveSize,
      buildHash32,
      fileCount: entries.length,
      warnings,
    };
  }
}
