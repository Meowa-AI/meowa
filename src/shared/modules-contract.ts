// 按需下载可选运行时与资源模块契约（精简安装包，绝不内置 Godot 或重型导出模板）

/** 模块类别 */
export type OptionalModuleKind =
  | "engine"
  | "export-templates"
  | "template-pack"
  | "skill-pack"
  | "video-runtime";

/** 平台目标键（区分 macOS arm64 / x64，避免打包或下载膨胀的通用包） */
export type ModulePlatformKey = "win32-x64" | "darwin-arm64" | "darwin-x64" | "linux-x64";

/** 双语展示文本（遵循 Meowa zh-CN / en 国际化规范） */
export interface LocalizedText {
  readonly "zh-CN": string;
  readonly en: string;
}

/** 单个平台对应的归档下载规格 */
export interface ModuleTargetAssetSpec {
  /** 归档文件名（同时用于匹配官方校验清单如 SHA512-SUMS.txt） */
  readonly archiveName: string;
  /** 主下载 URL（可通过镜像环境变量覆写） */
  readonly url: string;
  /** 回退下载 URL 列表（例如主镜像不可达时回退官方 GitHub Releases） */
  readonly fallbackUrls?: readonly string[];
  /** 完整性摘要算法 */
  readonly hashAlgorithm: "sha512" | "sha256";
  /** 可选固定期望摘要（小写十六进制）；缺失时必须从 hashSumsUrl 拉取官方摘要 */
  readonly expectedHash?: string;
  /** 可选官方校验清单地址（如 Godot SHA512-SUMS.txt） */
  readonly hashSumsUrl?: string;
  /** 环境变量覆盖：允许运维/测试覆盖下载地址 */
  readonly urlEnvKey?: string;
  /** 环境变量覆盖：允许运维/测试注入离线镜像哈希摘要 */
  readonly hashEnvKey?: string;
  /** 解压后的顶层条目名（用于扁平重命名，如 Godot_v4.6-stable_win64.exe -> godot.exe） */
  readonly extractedEntry?: string;
  /** 模块就绪后关键入口文件的相对路径（用于原子提交前的存在性验收） */
  readonly entryRelativePath: string;
  /** 预期归档大小（字节），用于 UI 展示与下载前提示 */
  readonly approxSizeBytes: number;
  /** 下载流允许接收的最大归档字节硬上限（防止异常响应撑爆磁盘；未配置时按 approxSizeBytes * 2 兜底） */
  readonly maxArchiveBytes?: number;
  /** 可选按需解包路径前缀白名单（例如从全平台 .tpz 中仅解包 Web 导出模板，跳过数 GB 无关平台二进制） */
  readonly extractOnlyPrefixes?: readonly string[];
  /** 可选解包时剥离的顶层目录前缀（如剥离 "templates/" 后直接落盘至模板目录） */
  readonly stripArchivePrefix?: string;
  /** 是否允许在直连 HTTPS 官方大归档时优先采用 HTTP Range 中央目录切片按需拉取（省去无关平台流量） */
  readonly preferHttpRangeSlicing?: boolean;
  /** 是否需要在解压后为入口文件添加可执行权限（POSIX） */
  readonly executable?: boolean;
}

/** 可选模块清单定义 */
export interface OptionalModuleManifest {
  readonly id: string;
  readonly kind: OptionalModuleKind;
  readonly version: string;
  /** 支持该模块的最低 Meowa 主程序版本（防止旧客户端误装不兼容模块） */
  readonly minAppVersion: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  /** 依赖的其它模块 ID（例如导出模板依赖引擎本体） */
  readonly dependsOn?: readonly string[];
  /** 平台归档映射（支持 universal fallback key "all"） */
  readonly targets: Readonly<Partial<Record<ModulePlatformKey | "all", ModuleTargetAssetSpec>>>;
  /** 安装包内禁止包含该模块（始终按需下载） */
  readonly optionalOnly: true;
}

/** 单个模块的实时安装与可用状态 */
export type OptionalModuleStateKind =
  | "not-installed"
  | "external"
  | "installing"
  | "installed"
  | "error";

export interface OptionalModuleStatus {
  readonly id: string;
  readonly kind: OptionalModuleKind;
  readonly version: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly state: OptionalModuleStateKind;
  /** 当前环境是否已可用（本地已安装或检测到可复用的系统安装） */
  readonly available: boolean;
  /** 若复用了用户系统已有程序（如 Steam/WinGet/Applications 中的 Godot），标注为 true */
  readonly externalReusable: boolean;
  readonly externalPath: string | null;
  readonly installDir: string | null;
  readonly entryPath: string | null;
  readonly approxSizeBytes: number;
  readonly installedBytes: number | null;
  /** 下载/解压进度（0..100） */
  readonly progress: number;
  /** 当前阶段标识，便于前端做双语展示 */
  readonly phase: "idle" | "fetching-meta" | "downloading" | "verifying" | "extracting" | "ready" | "error";
  readonly error: string | null;
  readonly installedAt: string | null;
  readonly compatible: boolean;
}

/** 解析当前 Node 运行时对应的模块平台键 */
export function resolveCurrentModulePlatformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ModulePlatformKey {
  if (platform === "win32") return "win32-x64";
  if (platform === "darwin") return arch === "arm64" ? "darwin-arm64" : "darwin-x64";
  return "linux-x64";
}

/** 轻量语义版本比较：判断 current >= minimum（兼容带 prerelease 后缀） */
export function isAppVersionAtLeast(current: string, minimum: string): boolean {
  const parse = (raw: string): [number, number, number] => {
    const clean = raw.trim().replace(/^v/iu, "").split("-")[0] ?? "0.0.0";
    const parts = clean.split(".").map((n) => Number.parseInt(n, 10));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  };
  const [cMaj, cMin, cPat] = parse(current);
  const [mMaj, mMin, mPat] = parse(minimum);
  if (cMaj !== mMaj) return cMaj > mMaj;
  if (cMin !== mMin) return cMin > mMin;
  return cPat >= mPat;
}
