// 内置按需模块清单目录（固定官方发行版与完整性校验来源，支持镜像环境变量覆写）
import type { OptionalModuleManifest } from "../../shared/modules-contract.js";

const GODOT_VERSION = "4.6-stable";
const GODOT_RELEASE_BASE = `https://github.com/godotengine/godot-builds/releases/download/${GODOT_VERSION}`;
/** Meowa 官方国内加速镜像基址（与后端运维模块 §6.2 对齐，GitHub 直连失败时自动回退） */
const MEOWA_GODOT_MIRROR_BASE = `https://downloads.meowa.ai/mirrors/godot/${GODOT_VERSION}`;
const GODOT_SHA512_SUMS_URL = `${GODOT_RELEASE_BASE}/SHA512-SUMS.txt`;

/**
 * 随精简版客户端下发的权威模块目录：
 * - 绝不在安装包内预置 Godot 本体或导出模板；
 * - 用户首次需要对应能力时，若未探测到系统已有安装，再按需经 SHA-512 校验下载至 <dataDir>/modules/。
 */
export const BUILTIN_OPTIONAL_MODULES: readonly OptionalModuleManifest[] = [
  {
    id: "godot-engine",
    kind: "engine",
    version: GODOT_VERSION,
    minAppVersion: "0.1.0",
    title: {
      "zh-CN": "Godot 4.6 引擎",
      en: "Godot 4.6 Engine",
    },
    description: {
      "zh-CN": "用于创建、实时预览和运行 Godot 2D/3D 游戏。若本机已安装（Steam/WinGet/Scoop/Applications），将直接复用。",
      en: "Required to create, preview, and run Godot 2D/3D games. Reuses an existing system install automatically when detected.",
    },
    optionalOnly: true,
    targets: {
      "win32-x64": {
        archiveName: `Godot_v${GODOT_VERSION}_win64.exe.zip`,
        url: `${GODOT_RELEASE_BASE}/Godot_v${GODOT_VERSION}_win64.exe.zip`,
        fallbackUrls: [`${MEOWA_GODOT_MIRROR_BASE}/Godot_v${GODOT_VERSION}_win64.exe.zip`],
        hashAlgorithm: "sha512",
        hashSumsUrl: GODOT_SHA512_SUMS_URL,
        urlEnvKey: "MEOWA_GODOT_ARCHIVE_URL",
        hashEnvKey: "MEOWA_GODOT_WIN64_SHA512",
        extractedEntry: `Godot_v${GODOT_VERSION}_win64.exe`,
        entryRelativePath: "godot.exe",
        approxSizeBytes: 75 * 1024 * 1024,
      },
      "darwin-arm64": {
        archiveName: `Godot_v${GODOT_VERSION}_macos.universal.zip`,
        url: `${GODOT_RELEASE_BASE}/Godot_v${GODOT_VERSION}_macos.universal.zip`,
        hashAlgorithm: "sha512",
        hashSumsUrl: GODOT_SHA512_SUMS_URL,
        urlEnvKey: "MEOWA_GODOT_ARCHIVE_URL",
        hashEnvKey: "MEOWA_GODOT_MACOS_SHA512",
        extractedEntry: "Godot.app",
        entryRelativePath: "Godot.app/Contents/MacOS/Godot",
        approxSizeBytes: 115 * 1024 * 1024,
        executable: true,
      },
      "darwin-x64": {
        archiveName: `Godot_v${GODOT_VERSION}_macos.universal.zip`,
        url: `${GODOT_RELEASE_BASE}/Godot_v${GODOT_VERSION}_macos.universal.zip`,
        hashAlgorithm: "sha512",
        hashSumsUrl: GODOT_SHA512_SUMS_URL,
        urlEnvKey: "MEOWA_GODOT_ARCHIVE_URL",
        hashEnvKey: "MEOWA_GODOT_MACOS_SHA512",
        extractedEntry: "Godot.app",
        entryRelativePath: "Godot.app/Contents/MacOS/Godot",
        approxSizeBytes: 115 * 1024 * 1024,
        executable: true,
      },
      "linux-x64": {
        archiveName: `Godot_v${GODOT_VERSION}_linux.x86_64.zip`,
        url: `${GODOT_RELEASE_BASE}/Godot_v${GODOT_VERSION}_linux.x86_64.zip`,
        hashAlgorithm: "sha512",
        hashSumsUrl: GODOT_SHA512_SUMS_URL,
        urlEnvKey: "MEOWA_GODOT_ARCHIVE_URL",
        hashEnvKey: "MEOWA_GODOT_LINUX_SHA512",
        extractedEntry: `Godot_v${GODOT_VERSION}_linux.x86_64`,
        entryRelativePath: "godot4",
        approxSizeBytes: 65 * 1024 * 1024,
        executable: true,
      },
    },
  },
  {
    id: "godot-web-templates",
    kind: "export-templates",
    version: GODOT_VERSION,
    minAppVersion: "0.1.0",
    dependsOn: ["godot-engine"],
    title: {
      "zh-CN": "Godot 4.6 Web 导出模板",
      en: "Godot 4.6 Web Export Templates",
    },
    description: {
      "zh-CN": "按需仅拉取 WebGL 导出模板（约 25MB，无需下载 980MB 全平台包），并自动隔离部署至托管 Godot 自包含目录。",
      en: "Fetches only the WebGL export templates (~25MB via HTTP Range slicing instead of the 980MB full bundle) into the isolated Godot directory.",
    },
    optionalOnly: true,
    targets: {
      all: {
        archiveName: `Godot_v${GODOT_VERSION}_export_templates.tpz`,
        url: `${GODOT_RELEASE_BASE}/Godot_v${GODOT_VERSION}_export_templates.tpz`,
        fallbackUrls: [`${MEOWA_GODOT_MIRROR_BASE}/Godot_v${GODOT_VERSION}_export_templates.tpz`],
        hashAlgorithm: "sha512",
        hashSumsUrl: GODOT_SHA512_SUMS_URL,
        urlEnvKey: "MEOWA_GODOT_TEMPLATES_URL",
        hashEnvKey: "MEOWA_GODOT_TEMPLATES_SHA512",
        // 优先通过 HTTP Range 从远程 .tpz 仅拉取 version.txt 与 Web 模板（约 25MB），不支持 Range 时自动回退整包流式校验
        preferHttpRangeSlicing: true,
        extractOnlyPrefixes: ["templates/version.txt", "templates/web"],
        stripArchivePrefix: "templates/",
        entryRelativePath: "version.txt",
        approxSizeBytes: 28 * 1024 * 1024,
        maxArchiveBytes: 1500 * 1024 * 1024,
      },
    },
  },
];
