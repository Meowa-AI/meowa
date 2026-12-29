// 项目预览能力静态分析器（纯只读、零写盘）：按真实文件结构自动识别 Web / Vite / HTML5 与 Godot 4.6 工程
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ProjectState } from "../../shared/contracts.js";
import type {
  ProjectPreviewAnalysis,
  RecommendedPreviewTargetType,
  WebPreviewAnalysisSummary,
} from "../../shared/preview-analysis.js";
import { discoverGodotProjects } from "../godot/godot-project-discovery.js";

/** 依次探测可能包含静态入口 index.html 的工作区相对目录 */
const STATIC_HTML_CANDIDATES = [".", "build/web", "export/web", "dist", "public", "web"] as const;

/** 常见前端游戏框架检测表（按游戏引擎识别优先级排序） */
const GAME_FRAMEWORK_MATCHERS: ReadonlyArray<{ readonly pkg: string; readonly label: string }> = [
  { pkg: "phaser", label: "Phaser" },
  { pkg: "three", label: "Three.js" },
  { pkg: "pixi.js", label: "PixiJS" },
  { pkg: "@babylonjs/core", label: "Babylon.js" },
  { pkg: "babylonjs", label: "Babylon.js" },
  { pkg: "kaplay", label: "KAPLAY" },
  { pkg: "kaboom", label: "Kaboom" },
  { pkg: "excalibur", label: "Excalibur" },
  { pkg: "playcanvas", label: "PlayCanvas" },
  { pkg: "melonjs", label: "melonJS" },
];

/** 常见 Web 构建工具与应用框架检测表 */
const WEB_TOOL_MATCHERS: ReadonlyArray<{ readonly pkg: string; readonly label: string }> = [
  { pkg: "vite", label: "Vite" },
  { pkg: "next", label: "Next.js" },
  { pkg: "nuxt", label: "Nuxt" },
  { pkg: "astro", label: "Astro" },
  { pkg: "webpack", label: "Webpack" },
  { pkg: "parcel", label: "Parcel" },
  { pkg: "react", label: "React" },
  { pkg: "vue", label: "Vue" },
  { pkg: "svelte", label: "Svelte" },
];

interface ParsedPackageInfo {
  readonly scripts?: Record<string, string>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

/** 基于依赖表推导易读的 Web 框架与构建工具组合标签 */
function detectWebFrameworkLabel(pkg: ParsedPackageInfo): string | null {
  const allDeps = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
  const gameMatch = GAME_FRAMEWORK_MATCHERS.find((m) => allDeps.has(m.pkg));
  const toolMatch = WEB_TOOL_MATCHERS.find((m) => allDeps.has(m.pkg));

  if (toolMatch && gameMatch) {
    return `${toolMatch.label} · ${gameMatch.label}`;
  }
  if (gameMatch) {
    return gameMatch.label;
  }
  if (toolMatch) {
    // 若仅有 Vite 且同时存在 React/Vue/Svelte，合并呈现更有辨识度
    if (toolMatch.pkg === "vite") {
      const uiMatch = WEB_TOOL_MATCHERS.find(
        (m) => (m.pkg === "react" || m.pkg === "vue" || m.pkg === "svelte") && allDeps.has(m.pkg),
      );
      return uiMatch ? `${toolMatch.label} · ${uiMatch.label}` : toolMatch.label;
    }
    return toolMatch.label;
  }
  return null;
}

/** 按锁文件推断项目首选包管理器 */
function detectPackageRunner(workspaceRoot: string): "bun" | "pnpm" | "yarn" | "npm" {
  if (
    existsSync(path.join(workspaceRoot, "bun.lock")) ||
    existsSync(path.join(workspaceRoot, "bun.lockb"))
  ) {
    return "bun";
  }
  if (existsSync(path.join(workspaceRoot, "pnpm-lock.yaml"))) {
    return "pnpm";
  }
  if (existsSync(path.join(workspaceRoot, "yarn.lock"))) {
    return "yarn";
  }
  return "npm";
}

/** 扫描工作区内 Web 工程特征（package.json 开发脚本、静态 HTML 目录及 Godot WebGL 导出产物） */
async function inspectWebPreviewCapabilities(
  workspaceRoot: string,
): Promise<WebPreviewAnalysisSummary> {
  let frameworkLabel: string | null = null;
  let hasDevScript = false;
  let devScriptName: "dev" | "start" | null = null;
  let packageRunner: "bun" | "pnpm" | "yarn" | "npm" | null = null;
  let missingNodeModules = false;

  const pkgPath = path.join(workspaceRoot, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(await readFile(pkgPath, "utf8")) as ParsedPackageInfo;
      frameworkLabel = detectWebFrameworkLabel(parsed);
      devScriptName = parsed.scripts?.dev
        ? "dev"
        : parsed.scripts?.start
          ? "start"
          : null;
      hasDevScript = devScriptName !== null;
      packageRunner = detectPackageRunner(workspaceRoot);
      const hasDeps =
        Object.keys(parsed.dependencies ?? {}).length > 0 ||
        Object.keys(parsed.devDependencies ?? {}).length > 0;
      missingNodeModules =
        hasDevScript && hasDeps && !existsSync(path.join(workspaceRoot, "node_modules"));
    } catch {
      // 忽略格式异常的 package.json，继续探测静态 HTML
    }
  }

  const staticDirectories: string[] = [];
  let hasGodotWebGlExport = false;

  for (const rel of STATIC_HTML_CANDIDATES) {
    const dirPath = path.resolve(workspaceRoot, rel);
    if (!existsSync(path.join(dirPath, "index.html"))) continue;
    staticDirectories.push(rel);
    // 检查该目录是否包含 Godot WebGL 导出的 .pck / .wasm 产物
    const entries = await readdir(dirPath).catch(() => [] as string[]);
    if (entries.some((name) => /\.(?:pck|wasm)$/iu.test(name))) {
      hasGodotWebGlExport = true;
    }
  }

  const detected = hasDevScript || staticDirectories.length > 0;
  return {
    detected,
    frameworkLabel,
    hasDevScript,
    devScriptName,
    packageRunner,
    missingNodeModules,
    staticDirectories,
    hasGodotWebGlExport,
  };
}

/**
 * 综合分析项目的可预览目标：
 * 1. 优先以工作区真实文件结构为准（不盲从创建时的历史 engineKind）；
 * 2. 纯 Web 工程只推荐 web，绝不默认切到 Godot；
 * 3. 纯 Godot 工程推荐 godot；混合工程优先按真实入口与项目类型给出推荐，同时暴露全部探测结果供用户自由切换；
 * 4. 外部打开的空/非标目录在未检出任何已知入口时返回 none，引导用户手动选择预览类型或输入自定义 URL。
 */
export async function analyzeProjectPreviewCapabilities(
  project: ProjectState,
): Promise<ProjectPreviewAnalysis> {
  const [godotProjects, web] = await Promise.all([
    discoverGodotProjects(project.workspacePath, 4),
    inspectWebPreviewCapabilities(project.workspacePath),
  ]);

  const hasGodot = godotProjects.length > 0;
  const hasWeb = web.detected;

  let recommendedType: RecommendedPreviewTargetType;
  let detectedTypes: readonly ("web" | "godot")[];
  let summaryLabel: string | null = null;

  const describeWeb = (): string => {
    if (web.frameworkLabel) return web.frameworkLabel;
    if (web.hasGodotWebGlExport) return "WebGL";
    if (web.hasDevScript && web.devScriptName) {
      return `${web.packageRunner ?? "npm"} run ${web.devScriptName}`;
    }
    const firstStatic = web.staticDirectories[0];
    return firstStatic && firstStatic !== "." ? `${firstStatic}/index.html` : "index.html";
  };

  const describeGodot = (): string => {
    const first = godotProjects[0];
    if (!first || first.relativePath === ".") return "project.godot";
    return `${first.relativePath}/project.godot`;
  };

  if (hasWeb && !hasGodot) {
    recommendedType = "web";
    detectedTypes = ["web"];
    summaryLabel = describeWeb();
  } else if (hasGodot && !hasWeb) {
    recommendedType = "godot";
    detectedTypes = ["godot"];
    summaryLabel = describeGodot();
  } else if (hasGodot && hasWeb) {
    // 若 Web 目录仅是 Godot WebGL 导出产物且无前端 dev 脚本，默认优先推荐 Godot 原生预览
    if (!web.hasDevScript && web.hasGodotWebGlExport) {
      recommendedType = "godot";
      detectedTypes = ["godot", "web"];
      summaryLabel = describeGodot();
    } else if (project.engineKind === "web") {
      recommendedType = "web";
      detectedTypes = ["web", "godot"];
      summaryLabel = describeWeb();
    } else {
      recommendedType = "godot";
      detectedTypes = ["godot", "web"];
      summaryLabel = describeGodot();
    }
  } else {
    // 未探测到任何物理入口文件：仅本机新建的空白项目沿用创建时选定的引擎倾向，外部导入目录返回 none 由用户选择
    detectedTypes = [];
    if (project.origin === "created" && project.engineKind === "godot") {
      recommendedType = "godot";
    } else if (project.origin === "created" && project.engineKind === "web") {
      recommendedType = "web";
    } else {
      recommendedType = "none";
    }
    summaryLabel = null;
  }

  return {
    projectId: project.id,
    recommendedType,
    detectedTypes,
    summaryLabel,
    web,
    godot: {
      detected: hasGodot,
      projects: godotProjects,
    },
  };
}
