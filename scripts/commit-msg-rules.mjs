// 提交信息规范校验规则（Conventional Commits 定制版）
// 纯 JS、零依赖：同时供 git commit-msg 钩子、CI 区间检查与 Vitest 单元测试复用。
// 规范说明见仓库根目录 CONTRIBUTING.md「提交信息规范」一节。

/** 允许的提交类型及其含义 */
export const COMMIT_TYPES = Object.freeze({
  feat: "新功能",
  fix: "缺陷修复",
  refactor: "重构（不改变外部行为）",
  perf: "性能优化",
  test: "新增或调整测试",
  docs: "文档",
  build: "构建、打包与依赖（bun / vite / electron-builder）",
  ci: "CI 流水线",
  chore: "杂项维护（脚本、配置等）",
  style: "纯格式调整（不影响逻辑）",
  revert: "回滚先前提交",
});

/**
 * 允许的 scope 白名单，按模块归类。
 * 新增模块时在这里追加并同步更新 CONTRIBUTING.md，避免随手造词导致历史检索困难。
 */
export const COMMIT_SCOPES = Object.freeze([
  // 运行时与进程
  "core", // 跨模块契约（src/shared）
  "daemon", // 本地守护进程（src/daemon）
  "desktop", // Electron 主进程与 preload（src/desktop）
  "security", // 鉴权、凭证与安全加固
  "network", // 代理与网络设置
  // 前端与交互
  "ui", // 通用界面与主题
  "chat", // 对话时间线
  "i18n", // 双语词典
  "studio", // 工作室整体编排
  // 业务域
  "agent", // Agent 运行时、CLI Agent 与消息队列
  "harness", // Harness 管线
  "mcp", // 本地 MCP Hub
  "canvas", // @meowa/canvas-workbench 与画布
  "workspace", // 工作区落盘、Checkpoint 与 Undo
  "godot", // Godot 嵌入、桥接与导出
  "preview", // Godot / WebGL 双引擎预览
  "cloud", // 云端 V2 管线与登录
  "publish", // 社区发布与沙箱域
  "sdk", // @meowa/game-sdk
  "exporters", // @meowa/godot-exporters
  "templates", // 起始模板与 SKILL 包
  "assets", // 资产存储与素材处理
  // 工程
  "build", // 构建脚本与打包
  "deps", // 依赖升级
  "dev", // 本地开发体验
  "ci", // CI 配置
  "test", // 测试基础设施
  "docs", // 文档
  "repo", // 仓库级配置（钩子、规范、gitignore）
  "release", // 版本发布
]);

/** 标题行最大长度（放宽到 200 字符，便于写清完整的改动描述） */
export const MAX_HEADER_LENGTH = 200;

// 标题行格式：type(scope[,scope])!: subject
const HEADER_PATTERN = /^(?<type>[a-z]+)(?:\((?<scope>[^()]*)\))?(?<breaking>!)?: (?<subject>.*)$/u;

// 无需校验的特殊提交：git 自动生成的合并 / 回滚，以及 autosquash 的临时提交
const EXEMPT_PATTERNS = [/^Merge /u, /^Revert "/u, /^(fixup|squash|amend)! /u];

/**
 * 预处理提交信息：去掉 git 注释行与 `--verbose` 产生的剪刀线之后的 diff。
 * @param {string} raw 原始提交信息（.git/COMMIT_EDITMSG 内容或 git log 正文）
 * @returns {string[]} 清理后的行数组（首尾空行已去除）
 */
export function normalizeCommitMessage(raw) {
  const lines = raw.replace(/\r\n/gu, "\n").split("\n");
  const scissorsIndex = lines.findIndex((line) => line.startsWith("# ------------------------ >8 ------------------------"));
  const kept = (scissorsIndex >= 0 ? lines.slice(0, scissorsIndex) : lines).filter((line) => !line.startsWith("#"));
  // 去除首尾空行，保留正文内部的空行结构
  while (kept.length > 0 && kept[0].trim() === "") kept.shift();
  while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
  return kept;
}

/**
 * 校验一条提交信息是否符合规范。
 * @param {string} raw 原始提交信息
 * @returns {{ ok: boolean, exempt: boolean, errors: string[] }}
 */
export function validateCommitMessage(raw) {
  const lines = normalizeCommitMessage(raw);
  const errors = [];

  if (lines.length === 0) {
    return { ok: false, exempt: false, errors: ["提交信息为空"] };
  }

  const header = lines[0];
  if (EXEMPT_PATTERNS.some((pattern) => pattern.test(header))) {
    return { ok: true, exempt: true, errors: [] };
  }

  const match = HEADER_PATTERN.exec(header);
  if (!match?.groups) {
    return {
      ok: false,
      exempt: false,
      errors: [`标题行格式应为 "<type>(<scope>): <subject>"，实际为 "${header}"`],
    };
  }

  const { type, scope, subject } = match.groups;

  // 1. 类型必须在白名单内
  if (!Object.hasOwn(COMMIT_TYPES, type)) {
    errors.push(`未知的 type "${type}"，可选：${Object.keys(COMMIT_TYPES).join(", ")}`);
  }

  // 2. scope 必填，允许用逗号列出多个，但每个都必须在白名单内
  if (scope === undefined || scope.trim() === "") {
    errors.push("缺少 scope，例如 fix(godot): ...");
  } else {
    const unknownScopes = scope
      .split(",")
      .map((item) => item.trim())
      .filter((item) => !COMMIT_SCOPES.includes(item));
    if (unknownScopes.length > 0) {
      errors.push(
        `未知的 scope "${unknownScopes.join(", ")}"，可选：${COMMIT_SCOPES.join(", ")}（新增模块请先更新 scripts/commit-msg-rules.mjs）`,
      );
    }
  }

  // 3. subject：非空、小写开头、英文 ASCII、不以句号结尾
  if (subject.trim() === "") {
    errors.push("subject 不能为空");
  } else {
    if (subject !== subject.trim()) {
      errors.push("subject 首尾不能有多余空格");
    }
    if (/^[A-Z]/u.test(subject)) {
      errors.push("subject 应以小写动词原形开头，例如 add / fix / remove");
    }
    if (/[.。]$/u.test(subject)) {
      errors.push("subject 结尾不要加句号");
    }
  }
  if (/[^\x20-\x7e]/u.test(header)) {
    errors.push("标题行请使用英文（仅限 ASCII 字符），中文说明可写在正文中");
  }

  // 4. 标题长度
  if (header.length > MAX_HEADER_LENGTH) {
    errors.push(`标题行长度 ${header.length} 超过上限 ${MAX_HEADER_LENGTH}，请拆分提交或精简描述`);
  }

  // 5. 标题与正文之间必须空一行
  if (lines.length > 1 && lines[1].trim() !== "") {
    errors.push("标题行与正文之间需要空一行");
  }

  return { ok: errors.length === 0, exempt: false, errors };
}
