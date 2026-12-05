# Meowa 桌面端与全功能游戏/资产创作工作台架构设计方案（v2.0 经三方评审修订版）

> **目标仓库**：`D:\develop\meowa`  
> **版本状态**：v2.0（已完成 `Codex` × `Claude Code` × `内部架构评审子 Agent` 跨五仓源码核查修订，并纳入「承接 Meowa 网页端老用户工作流、逐步补齐 `nano-banana-webapp` + `meowart-server` 全量无限画布与资产能力」的终局演进目标）。  
> **配套评审报告**：[architecture-review-report.md](./architecture-review-report.md) · **游戏专属 Harness 延展与安全规范（最新基线）**：[game-harness-spec.md](./game-harness-spec.md)

---

## 1. 核心架构拍板决策总表（v2.0 修订锁定）

| 决策域 | v2.0 定案方案 | 核心工程收益与避坑价值 |
| :--- | :--- | :--- |
| **1. 基座与运行时边界** | 在 `D:\develop\meowa` 从 0 搭建干净基座：**Bun 负责包管理与构建，Electron 内置 Node 运行本地 Fastify Daemon（100% 纯 JS/TS，零原生 C++ `sharp` / Rust 编译依赖）** | 彻底消除 Electron 跨平台打包 `ERR_DLOPEN_FAILED` 崩溃与用户机器未装 Bun 的运行隐患，同时告别 `ohmygame` 20 万行耦合枢纽与 `t3code` 的 `Effect-TS` 泥潭 |
| **2. 双端同源画布战略** | **废弃 `meowa-desktop-app` 临时的 510 行 `StudioBoardHost` 玩具模型与无类型 `src/migrated` 副本**；桌面端 100% 采用 `meowart-server/standards/canvas_component_classification.md` 的 **Canonical `CanvasElement` 权威数据结构**；**初期先从 `nano-banana-webapp` 将对应核心目录以干净、完整开启 TS 检查的子包提取进 `D:\develop\meowa\packages\canvas-workbench` 独立快速迭代**（待桌面端适配跑稳后，可零数据结构改造地决定是否抽为双端共享包） | **老用户零门槛迁移 + 初期零跨仓耦合负担**：登录即可在桌面端直接打开、编辑和恢复网页端已有的云端画布项目（`/api/projects` + V2 Job 恢复），同时保证线上 `nano-banana-webapp` 100% 物理隔离不触碰 |
| **3. 策划案与配表正交扩展** | 严格按《Canvas 正交分类规范》§12 门禁，先在权威规范正式登记 **`document`（GDD 策划案）** 与 **`table`（数值策划表）** 两个顶层合同（`scene` 作为项目内导航引用事实）；画布仅存稳定 ID 与布局，权威正文存本地 `design/*.md` 与 `data/*.table.json`，通过正交字段 `workspaceBinding` 与内容哈希同步 | 彻底杜绝「画布 JSON 存一份正文、磁盘文件又存一份正文」的双源分裂；网页端打开同一项目时可优雅降级只读预览快照，本地 Coding Agent 改磁盘文件时桌面画布带乐观锁冲突保护实时同步 |
| **4. 双引擎预览一等公民** | **Godot 4.6 预览**（预编译签名的轻量 `<20KB` `meowa-win32-host.exe` 双层 `ClipHwnd` 原生嵌入 + 静帧替身避让 + WebSocket 帧流自动降级/跨平台兜底 + 内置 SHA-512 校验原版 Godot 4.6）+ **完整 Web 游戏预览**（迁入 `PreviewManager`、`PreviewProxy`、`WebGamePlayerWindows` 与双端 `playtest-driver` `game_use`） | 解决运行时 `powershell Add-Type` 被杀软（Defender/火绒/360）拦截及冷启动超 1s 的隐患；**Godot 4 WebGL 默认采用 `threads=false` 单线程导出**，规避多层跨源 `iframe` 下 `SharedArrayBuffer` 失效与切断登录弹窗 `window.opener` 的死锁（高级多线程模式由 `PreviewProxy` 与顶层视图直连专门承载） |
| **5. Spine 与双层资产协议** | `.meowa/sources/<assetId>/` 拆分为极小 `manifest.json` + 独立二进制图层/帧 PNG/WAV 文件；`@meowa/godot-exporters` 的 Spine 导出**默认烘焙为原版 Godot 4.6 原生可跑的 `SpriteFrames (.tres)` 或 `Skeleton2D`**（仅当探测到工程已装 `godot-spine` 插件且确认授权时才输出 `SpineSprite`） | 根治单个 `.meowa.json` 内联百万级像素数组（>15MB）撑爆 Git 与快照磁盘的问题，完美复用 `CheckpointStore` 文件哈希去重；彻底避免原版 Godot 4.6 因缺少 `SpineSprite` C++ 类启动即崩及 Spine 商业运行时分发风险 |
| **6. BYOS + BYOK 全阵容** | 内置 `Pi Agent`（40+ 服务商 BYOK）+ 本地 CLI 四大内置驱动（**Claude Code · Codex · Antigravity CLI (`agy acp`) · OpenCode**）；将 `acp.ts` 从插件专属提升为内置运行时并补齐 `stdio` MCP 转发回退，保留轻量 `ExternalMcpHost`（~300 行） | 砍掉 2.8 万行私有插件沙箱后，依然保证 `agy acp` 与用户在设置页配置的任意标准外部 MCP 服务器能同时桥接给内置 Pi 与四大本地 CLI Agent |
| **7. V2 云端异步管线与 PKCE 授权** | 桌面端授权采用 `meowart-server` 自渲染确认页 + **RFC 8252 `127.0.0.1` 回环端口 + PKCE (`S256`)** 换取带 `scopes` 限制与设备标识的桌面凭证（Electron `safeStorage` 加密存盘，禁用易劫持的 `meowa://` 传参）；全面按 **`/api/v2/*` 异步管线** 重写 `MeowaCloudClient` | 零修改 `nano-banana-webapp` 即可安全登录；根除旧客户端 5 个虚构同步路径 100% 404 及触发后端 `PROBE_SHIELD` 封禁 IP 的致命问题；本地 Daemon 充当透明媒体与 API 网关，对前端抹平网页 Cookie 与桌面凭证差异 |
| **8. 跨编辑器写入协调与安全 Undo** | 建立统一 `WorkspaceWriteCoordinator`；调整 `checkpoints.ts`（将 `.godot` 移入 `EXCLUDED_ANYWHERE`，排除 `.meowa/local` 与 `.meowa/raw` 大体积中间原图）；执行 Checkpoint Undo 前强制与打开的画布/工坊（替换全局单例为实例级 `React.Context`）及外部 `meowa_bridge` 做脏状态（Dirty）协商 | 根除多 Tab 工坊全局单例串写覆盖，以及外部 Godot 存在未保存手改时执行 Undo 被后续 `Ctrl+S` 静默冲掉的事故 |
| **9. 官方品类模板与安全信任边界** | 声明式「Meowa 专供游戏模板库」（内置精选 + 从国内 OSS / 海外 GCS 公共桶校验 SHA-256 下载）；官方模板默认受信任秒跑，从社区下载二创（Remix）的外部工程继承 `projectEngaged` 首次运行显式确认守卫 | 新手点选官方品类模板 3 秒即跑即改；同时防止恶意社区二创工程打开即静默执行任意 `npm install` 脚本或外部命令 |
| **10. 独立沙箱域名社区与分期联机** | 复用并扩展 `meowart-server` 既有 `game_development/publication.py` 模型：**游戏静态包严禁挂在 `meowa.ai` 同站或子域**，统一托管至**独立无凭证根域名的每构建随机子域**（如 `https://<buildHash32>.meowaplay.com`）；一期由 FastAPI（短事务 + 异步 Worker 双源推送 + 独立连接预算/Redis 限流）承载双端社区广场与 `@meowa/game-sdk` / `MeowaSDK.gd` 云存档排行榜；二期平滑挂载 Colyseus 联机服 | 100% 阻断恶意上传游戏窃取 `.meowa.ai` 会话 Cookie 盗签 `ma_live_` Key 的 P0 安全漏洞，同时严守 `meowart-server`「外部存储 I/O 期间绝不持有数据库事务」的铁律 |

---

## 2. 全局系统架构拓扑（v2.0）

```mermaid
flowchart TB
    subgraph MeowaDesktop["Meowa Desktop App (Electron + React 19 + Tailwind v4)"]
        subgraph ShellUI["工作台界面 (--ui-* 三套配色 · zh-CN/en 双语)"]
            NavRail["全局侧栏: 模板开局 | 本地与云端项目库 | 游戏社区广场 | 设置"]
            ChatCol["中区: 多模型对话流 · Plan 规划 · 脏状态安全 Checkpoint Undo"]
            subgraph Workbench["右区: 可拖拽分屏 + [⛶ 一键铺满 85%] + [↗ 弹出独立窗] (实例级 Context)"]
                TabCanvas["Tab 1: 同源 InfiniteCanvas (13 种标准节点 + GDD document + 数值 table)"]
                TabWorkshops["专业子工坊: 像素 | 逐帧与 VFX | Spine | 音效 | (渐进挂载 UI/地图/局部动画/工作流)"]
                TabPreview["Tab 2: 双引擎实时预览 (Godot 4.6 原生/帧流 + Web 预览)"]
                TabCode["Tab 3: 文件树与 Git / Turn Diff 审阅"]
            end
        end

        subgraph HostProcess["Electron Main 桌面安全宿主层"]
            SafeVault["Electron safeStorage (DPAPI / Keychain 加密保管设备凭证)"]
            Win32Host["预编译签名 meowa-win32-host.exe (ClipHwnd + 静帧替身避让)"]
            WebPlayerHost["WebGamePlayerWindows + meowa-game-sign-in 守卫"]
            WebPlaytest["ElectronPlaytestDriver (网页键鼠自动试玩)"]
            BundledGodot["内置 SHA-512 校验原版 Godot 4.6 (支持切换 .NET / 自定义路径)"]
        end

        subgraph LocalDaemon["Local Fastify Daemon (Node 标准运行时 · 强制随机 Token + Host/Origin 校验)"]
            WriteCoord["WorkspaceWriteCoordinator + Checkpoints (内容寻址快照与脏状态协商)"]
            AgentMgr["AgentManager: Pi SDK (40+ BYOK) + 会话 JSONL"]
            RuntimeSvc["AgentRuntimeService: Claude | Codex | Antigravity (内置 ACP + stdio 回退) | OpenCode"]
            MediaGateway["本地透明云网关: /api/v2/* 异步 Job 恢复 + /api/v2/media/access 签名磁盘缓存 + AssetMaterializer"]
            GodotSvc["GodotPreviewManager: 导入守卫 · 帧流 WS (独立票据) · 双通道 .tscn 路由 · 试玩探针"]
            WebPreviewSvc["PreviewManager + PreviewProxy (按需注入 COOP/COEP · 报错采集)"]
            McpBridge["统一本地 MCP 中心 (meowa-mcp + ExternalMcpHost)"]
        end
    end

    subgraph ProjectDisk["本地游戏工程目录 (与云端 ProjectDocument 双向可映射)"]
        DesignFiles["design/*.md (GDD 权威正文) & data/*.table.json (数值表权威数据)"]
        MeowaDir[".meowa/canvas/ (Canonical JSON) + .meowa/sources/<id>/ (manifest + 分层 PNG/WAV)"]
        TransientDir[".meowa/local/ (瞬态桥接票据 · 排除出快照与 Git)"]
        RuntimeAssets["运行时产物: res:// (.tscn/.tres/.png/.gd) 或 Web src/public/"]
    end

    subgraph MeowaCloud["Meowa 云端生态 (meowart-server + 独立沙箱游戏域)"]
        DesktopAuth["/api/auth/desktop/{authorize,token} (自渲染确认页 + Loopback PKCE S256)"]
        V2Workflows["/api/v2/* 异步管线 (assets/upload · pixel · tools · animate · spine · ui · map · audio · jobs/wait)"]
        PubService["游戏发布与玩家 API (短事务 + Worker 推双源 · 玩家短期票据 · 云存档与限流榜单)"]
        SandboxOrigin["独立无凭证游戏托管域: https://<buildHash32>.meowaplay.com / .cn"]
        WebMain["meowa.ai 官网 (零侵入原有画布代码 · 共用社区游戏列表 API + sandbox iframe 试玩)"]
        ColyseusP2["[二期] @meowa/game-server (Colyseus 房间服 · 校验玩家短期票据)"]
    end

    ChatCol <-->|"HTTP + SSE (强制鉴权)"| AgentMgr & RuntimeSvc
    RuntimeSvc & AgentMgr <--> McpBridge & ExternalMcpHost
    TabCanvas & TabWorkshops <-->|"CanvasRuntimeAdapter"| MediaGateway & WriteCoord
    MediaGateway <-->|"读取加密设备凭证"| SafeVault
    MediaGateway <-->|"V2 异步任务 & 云项目同步"| V2Workflows
    MediaGateway -->|"物化导出 (@meowa/godot-exporters / uiGodotExport)"| RuntimeAssets
    WriteCoord <--> DesignFiles & MeowaDir & RuntimeAssets
    GodotSvc <--> Win32Host & BundledGodot & TransientDir
    WebPreviewSvc <--> WebPlayerHost & WebPlaytest
    LocalDaemon <--> DesktopAuth & PubService
    PubService --> SandboxOrigin
    WebMain & NavRail -->|"受限 sandbox iframe"| SandboxOrigin
```

---

## 3. 支撑「网页端全量画布平滑补齐」的同源双模画布架构

针对 **「让 Meowa 老用户在客户端直接完成网页端全部画布与资产生成工作，并逐步补齐 `nano-banana-webapp` 全能力」** 这一核心目标，v2 确立以下三层解耦设计：

### 3.1 第一层：单一权威数据结构（Canonical `CanvasElement` + 正交工作区绑定）

1. **零分叉继承网页端 13 种顶层合同**：`image`、`audio`、`video`、`spine`、`map`、`animation-node`、`image-expansion-node`、`seedance-frame-node`、`parallax`、`ui`、`local-animation-node`、`workflow-node`、`group` 完全保持 `canvas_component_classification.md` 定义，确保网页端 `/api/projects` 云项目在客户端直接可打开、可恢复未完结 V2 任务（`reconcileProjectJobs`）、可三方合并（`projectCanvasMerge`）。
2. **正式登记游戏研发专属顶层合同（遵循规范 §12 准入门槛）**：
   - 在 `meowart-server/standards/canvas_component_classification.md` 正式登记 `type: "document"`（GDD 策划案）与 `type: "table"`（结构化数值配表），带显式 `schemaVersion: 1`。
   - **唯一真相源原则**：画布节点 JSON 仅存节点 ID、坐标宽高与 `workspaceBinding: { relativePath: "design/gdd.md", expectedSha256: "..." }`（云端同步时附带最近一次只读文本摘要快照供网页端安全浏览，不触发 fail-closed 拒载；桌面端始终以磁盘 `design/*.md` 和 `data/*.table.json` 为唯一权威正文，CSV 仅作为显式导入或单向编译导出产物）。
   - Godot 场景或 Web 路由快捷卡片不另起伪媒体类型，按正交引用规范以项目入口卡片合同登记。

### 3.2 第二层：本地 Daemon 透明云网关 + 内容寻址物化桥（`AssetMaterializer`）

解决网页端（依赖 `.meowa.ai` Cookie、`crossorigin="use-credentials"` 与 IndexedDB）与桌面端（依赖 `safeStorage` 设备凭证与本地 `res://` 文件）的底层环境差异：

```typescript
// src/daemon/meowa-cloud/asset-materializer.ts
// 连接云端 V2 ProjectFileAsset (asset_id) 与本地游戏工程真实文件的双向内容寻址桥

export interface AssetLinkRecord {
  /** 本地文件内容 SHA-256，用于零冗余防重复上传与外部修改检测 */
  readonly sha256: string;
  /** 对应的 meowart-server V2 输入/输出资产 ID（绑定账号与环境 Origin） */
  readonly cloudAssetId?: string;
  /** 物化落盘到游戏工程内的相对路径，如 "assets/sprites/hero_idle.png" */
  readonly workspaceRelativePath?: string;
  /** 服务端 V2 产物投影返回的权威渲染采样模式（驱动画布与聊天缩略图 nearest 像素采样） */
  readonly renderingMode: "pixelated" | "smooth";
}

export interface DesktopCloudGatewayContract {
  /**
   * 为前端 <img> / <video> / <audio> 提供本机回环鉴权代理或已缓存本地文件流：
   * 满足前端规范「媒体 GET 请求不带自定义 Header」，由 Daemon 内部换取 /api/v2/media/access 短期签名并落盘缓存。
   */
  resolveDisplayUrl(assetIdOrLocalPath: string): string;

  /**
   * 当任意本地图片（无论来自 Codex Image、Antigravity 生图、BYOK 还是像素画板手绘）
   * 被选为 Meowa V2 工作流输入时，按 SHA-256 查缓存或幂等调 POST /api/v2/assets/upload 换取 asset_id。
   */
  ensureCloudInputAssetId(localFilePath: string): Promise<string>;

  /**
   * 当 V2 异步任务（/api/v2/jobs/{id}/wait）完成时，校验响应 Content-Type 白名单，
   * 下载最终产物投影写入工程目录，并按需触发 Godot .tres / UI / 法线导出器（复用 godotSpriteExport / uiGodotExport）。
   */
  materializeJobOutputs(jobId: string, targetDir: string): Promise<readonly AssetLinkRecord[]>;
}
```

### 3.3 第三层：渐进式同源组件挂载路线（初期本仓干净子包提取，拒绝无类型死快照）

- **代码组织策略（已锁定）**：初期零触碰线上 `D:\develop\nano-banana-webapp`，将对应核心画布与子工坊目录以**干净、有完整 TypeScript 类型、经统一 `CanvasRuntimeAdapter` 解耦的子包**提取进 `D:\develop\meowa\packages\canvas-workbench` 内快速迭代；因底层 100% 严守同一套 Canonical `CanvasElement` 契约，待桌面端边界稳定后可随时按需演进为双端共用子模块或私有包。
- **清除历史技术债**：在 `packages/canvas-workbench` 中开启 100% TypeScript 严格检查（严禁 `exclude: ["src/migrated"]`），将 `desktopBridgeRuntime` 全局单例全部替换为实例级 `React.createContext`（支持多 Tab 与弹出独立窗并行编辑不串写），将 `localStorage` 草稿统一收归 `WorkspaceWriteCoordinator`，并在主渲染端 CSS 显式配置 `@source "../../packages/canvas-workbench/src/**/*.{ts,tsx}";` 与 Vite `?worker&inline` 内联打包。
- **分批无痛补齐网页端全能力**：
  - **第一批（M4 核心闭环）**：同源 `InfiniteCanvas` 视口内核（平移缩放、框选编组、`--ui-*` 三套配色、离屏零开销性能门禁）+ `image` / `audio` / `spine` / `document` / `table` / `group` + 像素画板、逐帧与 VFX 工坊、Spine 编辑器、音效工坊（含官方免费音效库对接）。
  - **第二批（M5+ 渐进挂载，架构零改动）**：依托已打通的 V2 网关与 Canonical `CanvasElement`，按节点注册表依次挂载网页端现成的 **`animation-node`（首尾帧/关键帧动画卡）、`ui`（可编辑 UI 工坊 + `uiGodotExport.ts` 一键导出 Godot UI 场景）、`map`（Dual-Grid Pro 与等轴测地图编辑器）、`image-expansion-node`、`local-animation-node`（局部动画融合）与 `workflow-node`（自定义工作流 DAG）**。

---

## 4. 关键安全与稳定性加固设计（响应三方 P0/P1 审查）

### 4.1 四道安全信任边界
1. **本地 Daemon 强鉴权**：Electron 启动 Daemon 时通过一次性管道注入高熵随机主凭证，生产态缺失凭证直接拒绝启动；统一拦截校验全部 HTTP、SSE、MCP 路由与 **WebSocket `upgrade` 握手**（校验 `Host` 仅限 `127.0.0.1:<port>` 防 DNS Rebinding，校验 `Origin` 防恶意网页跨域探测）；Godot 桥接与预览页面仅颁发绑定 `(projectId, role, generation)` 的短期最小权限票据，且瞬态配置文件存放在快照与打包器强制忽略的 `.meowa/local/`。
2. **桌面端 RFC 8252 PKCE 登录与密钥隔离**：
   - `meowart-server` 新增 `GET /api/auth/desktop/authorize`（自渲染含防 CSRF 令牌的显式授权确认页）与 `POST /api/auth/desktop/token`（校验 `code_verifier` S256）；
   - 为 `UserApiKey` 增加 `client_type="desktop"`、`scopes`（仅限资产/项目/游戏发布，禁止再创建/列出 API Key）与 `expires_at`；
   - 桌面端用 Electron `safeStorage` 加密存储，Key 永不离开 Daemon 内存（绝不注入 Claude/Codex/Antigravity 子进程环境变量）；生产构建在编译期彻底剔除 `X-Dev-Key` 开关。
3. **社区游戏独立可注册域名沙箱**：
   - 严禁在 `meowa.ai`、`*.meowa.ai` 或共用单域名 CDN 直接渲染用户上传的 HTML/JS；
   - 沿用并升级 `meowart-server/app/game_development/publication.py`，将每个发布的静态构建绑定至独立无 Cookie 域名的随机哈希子域：`https://<buildHash32>.meowaplay.com/`（国内线路对应独立备案沙箱域）；
   - 玩家存档与排行榜不使用主站 Cookie，统一由外层广场宿主页通过受控 `postMessage`（双向校验 `event.origin`）下发绑定单个 `gameId` 的短期玩家 JWT。
4. **外部工程与二创（Remix）执行门禁**：从本地外部目录导入或从社区广场 Remix 下载的项目，默认标记 `origin: "imported"` 且不自动执行任何构建脚本或 `npm install`，直至用户显式确认信任并点击运行。

### 4.2 工作区原子写入协调器与跨编辑器安全 Undo
- **分层二进制存储**：将 `.meowa/sources/<assetId>/` 规范为轻量 `manifest.json`（图层结构、参数、目标 `res://` 输出清单与期望哈希）+ 独立无损 `layer_N.png` / `frame_N.png` / `audio.wav`；生成的原始未采用候选图存于 `.meowa/raw/`（默认写入 `.meowa/.gitignore` 并排除出每轮 Checkpoint 快照，防磁盘膨胀）。
- **先暂存编译、再原子切换**：工坊按 `Ctrl+S` 时先在临时暂存目录完成 `@meowa/godot-exporters` 无头编译与格式校验，再一次性原子重命名提交源清单与运行时产物，避免半成品破坏游戏运行。
- **Undo 前脏状态三方协商**：用户点击某轮对话的「撤回修改（Undo）」前，`WorkspaceWriteCoordinator` 先检查：① 磁盘文件是否有 AI 回合后的人工新增改动（复用 `CheckpointConflictError` 提示选择）；② 当前打开的画布或子工坊是否有未保存草稿；③ 通过 `meowa_bridge` 查询外部 Godot 编辑器是否有打开且处于 Dirty 未保存态的 `.tscn` 场景。存在未保存手改时明确弹窗请用户选择「先保存当前手改再对比」或「放弃未保存手改并回滚」，绝不静默丢弃用户劳动成果。

### 4.3 `meowart-server` 后端扩展规范守卫
- **异步无事务 I/O 发布流水线**：桌面端发布游戏采用「短事务校验权限并创建 `pending_upload` 记录 -> `end_read_only_transaction` 释放 DB 连接 -> 上传包体由异步 Worker 执行解压清单白名单审计（拒绝 Service Worker，放行 `.wasm`/`.pck`）、推送海外 GCS 与国内 OSS 双源不可变对象并双端可读性校验 -> 最终短事务原子切换公开构建指针」。
- **连接池与限流保护**：玩家云存档（`PUT /v1/games/:gameId/saves/:key`，带 `ifVersion` 乐观锁）与排行榜（`POST .../leaderboards/:board/scores`，Redis 滑动窗口限流 + 单条 `ON CONFLICT` 短事务 Upsert，明确标记一期为客户端上报非权威榜单）独立控制并发配额，绝不挤占主站生图扣费核心连接池。

---

## 5. `D:\develop\meowa` 目录规划（v2.0 修正版）

```text
D:/develop/meowa/
├── package.json                        # Bun Workspaces（零原生 C++ sharp / 零 Rust 强依赖；附带 CI 品牌残留扫描脚本）
├── electron-builder.yml                # 桌面打包配置（含内置 Godot 4.6、预编译签名 meowa-win32-host.exe 与 NOTICE）
├── patches/                            # @earendil-works/pi-ai 诊断与兼容补丁
├── docs/
│   ├── architecture-plan.md            # 本架构设计方案（v2.0）
│   └── architecture-review-report.md   # Codex × Claude × 子 Agent 三方跨仓库评审档案
├── resources/
│   ├── godot/                          # 经官方 SHA-512 硬校验的原版 Godot 4.6（Windows 单文件 / macOS 完整 Godot.app + LICENSE）
│   ├── win32-host/                     # 构建期由系统 csc 预编译并签名的 <20KB meowa-win32-host.exe（免运行时 Add-Type）
│   ├── godot-addon/                    # 自动注入工程的 addons/meowa_bridge 与 addons/meowa_sdk/MeowaSDK.gd
│   ├── skills/                         # 内置标准技能包（godot-game / web-game / meowa-v2-assets / game-sdk）
│   └── templates/                      # 内置精选官方游戏模板包与远程双源模板清单
├── packages/
│   ├── godot-exporters/                # [@meowa/godot-exporters] 纯 JS PNG/音频/法线/像素修复 + 默认烘焙原生 SpriteFrames 的 Spine 导出器
│   ├── canvas-workbench/               # [@meowa/canvas-workbench] 与网页端同源的 Canonical InfiniteCanvas 与子工坊包（100% 开启 TS 检查 + 实例级 Context）
│   └── game-sdk/                       # [@meowa/game-sdk] 对接短期玩家票据的云存档、排行榜与（二期）Colyseus 联机 SDK
└── src/
    ├── shared/                         # 跨进程契约（含集中收敛的 project-layout.ts 目录常量与品牌常量）
    ├── daemon/                         # 纯 Node 标准 API 编写的本地 Fastify 守护进程（强制鉴权 + V2 云网关 + 双引擎预览 + MCP 中心）
    ├── desktop/                        # Electron 主进程（safeStorage 凭证保险箱 + Win32 宿主调度 + WebGamePlayerWindows + meowa-game-sign-in）
    └── renderer/                       # React 19 + Tailwind v4（显式 @source 扫描子包 + 三套 --ui-* 主题 + zh-CN/en 双语）
```

---

## 6. 重排后的七阶段实施路线图（M0 ~ M6，前置契约冻结与纵向切片）

吸纳三方评审对里程碑前置依赖的修正建议，新增 **M0 契约冻结** 并将重负载阶段合理切分：

### M0：跨端契约与安全边界冻结（开工第 1 步，约 1~2 天）
- **核心交付**：
  1. 在 `D:\develop\meowa` 建立 `src/shared/project-layout.ts`（锁死 `.meowa/canvas`、`.meowa/sources`、`.meowa/local`、`.meowa/raw` 与 `Checkpoints` 排除规则）及单一品牌常量配置。
  2. 按《Canvas 正交分类规范》§12 完成 `document` 与 `table` 顶层节点合同登记草案，冻结 `WorkspaceWriteCoordinator` 乐观锁与脏状态 Undo 协商接口。
  3. 冻结 `meowart-server` 桌面 PKCE 授权接口、V2 异步客户端类型与社区独立沙箱域名（`*.meowaplay.*`）安全契约。

### M1（拆分为 M1a / M1b）：干净基座、强鉴权 Daemon 与多模型编码闭环
- **M1a（基座 + Pi BYOK + 安全 Undo）**：搭通 `Electron + Node Fastify Daemon（含 HTTP/SSE/WS 全链路强制 Token 与 Host/Origin 校验）+ React 19 三栏可一键铺满工作台`；跑通内置 `Pi Agent`（40+ BYOK）、文件树/Diff 面板与重构排除规则后的 `Checkpoints` 快照回滚。
- **M1b（四大 BYOS CLI + 外部 MCP 桥）**：迁入 `agent-runtimes` 与精简版 `ExternalMcpHost`，将 `acp.ts` 升级为内置运行时（实测打通 `Claude Code`、`Codex`、`Antigravity CLI (agy acp)` 含 stdio MCP 回退、`OpenCode`），并跑通纯 JS 图像处理的 `CodexImageProvider`。

### M2：双引擎实时预览、自动试玩与分平台导出模板
- **核心交付**：
  1. 实装带官方 SHA-512 硬校验的 `ensure-bundled-godot.mjs`（macOS 保留完整 `.app`）及按需从双源 CDN 拉取精简导出模板（如 `web_nothreads` ~35MB，设置页明确提示 Godot `.NET` C# 版不支持导出 WebGL）。
  2. 集成预编译 `meowa-win32-host.exe` 双层 `ClipHwnd` 嵌入（含静帧替身避让与失败自动降级 WebSocket 帧流）、`addons/meowa_bridge` 双通道 `.tscn` 协同（补齐外部脏场景检测）与 `MeowaRuntimeBridge` 试玩断言。
  3. 迁入完整 Web 预览与双端 `playtest-driver`（`game_use`），实装 Godot 单线程 WebGL 默认预览与按需顶层 `COOP/COEP` 隔离模式。

### M3：桌面 PKCE 授权 + V2 云端异步资产网关（纵向切片先行）
- **核心交付**：
  1. 在 `meowart-server` 实装 `/api/auth/desktop/{authorize,token}` Loopback PKCE 流程与受限桌面 `scopes`；桌面端通过 `safeStorage` 加密接入并展示 `/api/v2/account/credits` 积分余额。
  2. 基于真实 `/api/v2/*` 重写 `MeowaCloudClient` 与本地透明媒体网关（`AssetMaterializer`），跑通 **「Codex/Antigravity/本地原图 -> `/api/v2/assets/upload` -> `/api/v2/pixel/pixelate` & 去背 & 拆帧动画 & 音频 -> 重启可恢复 `/wait` 轮询 -> `/api/v2/media/access` 签名下载 -> 落盘编译 Godot `.tres` 并在预览窗运行」** 完整纵向切片。

### M4：同源 `InfiniteCanvas`（含 GDD/数值表）与美术子工坊挂载
- **核心交付**：
  1. 建立 `@meowa/canvas-workbench`（开启完整 TS 检查，改为实例级 Context，分层存储 `.meowa/sources/<id>/` PNG/WAV，Spine 默认烘焙原生 `SpriteFrames`）。
  2. 挂载同源 `InfiniteCanvas` 视口内核、`document`（`design/*.md`）与 `table`（`data/*.table.json`）双向绑定卡片、像素画板、逐帧 VFX 工坊、Spine 编辑器与音效工坊；打通老用户 `/api/projects` 云端画布项目直接打开与 Release 构建性能验收（含混合动图/Spine/长文档离屏零开销测试）。

### M5：Meowa 官方游戏模板库 + 网页端高阶画布工坊渐进挂载
- **核心交付**：
  1. 实装声明式模板引擎与首批 Godot / Web 标杆品类模板（含预置画布 GDD/配表与专属品类 `SKILL.md`）。
  2. 沿同源 `CanvasElement` 注册表渐进挂载网页端可编辑 UI 工坊（含 `uiGodotExport.ts`）、地图编辑器（Dual-Grid Pro）与首尾帧/局部动画节点。

### M6：独立沙箱域名发布、双端社区广场、云存档排行榜（及二期 Colyseus 联机）
- **核心交付**：
  1. 基于 `meowart-server/app/game_development/publication.py` 升级独立沙箱域名（`https://<buildHash32>.meowaplay.*`）静态托管、异步 Worker 双源分发与 Godot WebGL CSP 配置；打通客户端与 `meowa.ai` 官网同源社区游戏广场（含 Remix 安全导入守卫）。
  2. 落地短期玩家票据（`/api/v2/game-auth/*` + `postMessage` 桥 + `meowa-game-sign-in.ts`）、云存档、游客合并与 Redis 限流排行榜（Web `@meowa/game-sdk` + Godot `MeowaSDK.gd`）。
  3. **二期独立里程碑**：部署校验同一玩家票据的 `@meowa/game-server`（Colyseus），解锁回合制与实时多人房间联机。

---

## 7. 合规、许可与质量门禁清单

1. **第三方开源与商业许可证合规**：
   - 根仓库内置完整 `LICENSE` 与 `NOTICE`：保留自 `ohmygame`（Apache-2.0）迁入代码的原始版权声明；附带内置原版 Godot 4.6 的官方 MIT 许可文本；
   - **Spine 许可证合规边界**：针对编辑器内使用的 `@esotericsoftware/spine-webgl`，在上线前核验 Esoteric Spine Runtimes License 关于桌面工具集成与最终用户持有 Spine Essential/Professional 授权的条款要求；默认导出原版 Godot `SpriteFrames` 帧图集不向用户游戏工程注入 Spine Runtime 代码。
2. **品牌净化 CI 门禁**：构建与 CI 流水线内置正则扫描，除 `NOTICE` 致谢文件外，源码、协议头、MCP 工具前缀、窗口类名及隐藏目录名中禁止残留 `ohmygame`。
3. **跨仓隔离与代码规范**：
   - 保持线上 `nano-banana-webapp` 生产入口 100% 稳定，所有新增与改造代码配备清晰中文注释；
   - 用户可见文案 100% 走 `zh-CN` / `en` 双语词典（遵守 Meowa 供应商名称隐藏规范），发给 Agent 的系统指令统一采用精炼英文。
