# Meowa 架构方案三方跨仓库交叉评审报告（Codex × Claude × 内部架构子 Agent）

> **评审对象**：`D:/develop/meowa/docs/architecture-plan.md`（v1 初稿）及用户补充战略目标（逐步补齐 `nano-banana-webapp` + `meowart-server` 网页端全部无限画布与资产生成能力，承接老用户工作流）。  
> **取证仓库**：`ohmygame` × `meowa-desktop-app` × `meowart-server` × `nano-banana-webapp`（全部经源码逐行核实）。

---

## 一、三方评审高度共识的 5 大 P0 阻断项（已全部源码核实）

### P0-1：【高危安全 · 全站账号接管】社区游戏不能挂在 `meowa.ai/play/<gameId>` 或 `*.meowa.ai` 下
- **提出方**：Codex (#1) · Claude (P0-1 / P0-2) · 子 Agent (P0-1) 三方一致命中。
- **源码实锤**：
  - `meowart-server/app/core/config.py:339-351` 会话 Cookie 作用域为 `.meowart.ai` 与 `.meowa.ai`；
  - `meowart-server/app/api/routes/auth.py:1648-1674` 中 `POST /api/auth/api-keys` 仅凭会话 Cookie 即可直接创建并返回明文 `ma_live_...` API Key；
  - `meowart-server/app/game_development/publication.py:22-28` 已有硬编码防线 `if base.hostname.split('.')[-2:] == protected.hostname.split('.')[-2:]: raise ValueError('publication_requires_separate_site')`，明确禁止在主站同源或子域托管用户游戏；
  - `meowart-server/app/game_development/static_artifacts.py:17-35` 当前白名单不含 `.wasm`/`.pck`，且 `publication.py:104-106` 的 CSP 禁用了 `'wasm-unsafe-eval'`、`worker-src` 与 `frame-ancestors`。
- **v2 修正落点**：
  1. 复用并扩展 `publication.py` 独立无凭证沙箱域名模型：注册独立根域名（如海外 `*.meowaplay.com` / 国内 `*.meowaplay.cn`），每个不可变构建分配独立子域 Origin `https://<buildHash32>.meowaplay.com/`（同时隔离主站 Cookie 与不同游戏间的 `localStorage`）；
  2. `meowa.ai` 官网与桌面客户端广场页仅作为可信外壳，用受限 `<iframe sandbox="allow-scripts allow-same-origin allow-pointer-lock">` 内嵌沙箱子域，并通过 `postMessage` 下发绑定单 `gameId` 的短期玩家票据；
  3. 为游戏沙箱静态服务新增 WebGL 档案规则（放行 `.wasm`/`.pck`、CSP 允许 `'wasm-unsafe-eval'` 与 `worker-src 'self' blob:`、放宽单文件体积上限）。

---

### P0-2：【致命协议失配】`meowa-desktop-app` 中的 `MeowaCloudClient` 5 个接口在后端 100% 不存在且会触发 IP 封禁
- **提出方**：Codex (#5) · Claude (P0-4) · 子 Agent (P0-2) 三方一致命中。
- **源码实锤**：
  - `meowa-desktop-app/packages/meowa-cloud-client/src/index.ts:72,95,111,133` 请求的 `/api/pixelate/one-click`、`/api/remove-background`、`/api/spine-agent/reskin`、`/api/audio/generate-*` 在 `meowart-server` 中全部不存在（100% 返回 404），且误按同步二进制流读取；
  - `meowart-server/app/core/config.py:56-60` 开启了 `PROBE_SHIELD_ENABLED = True`（60 秒内 8 次未匹配路由 404 直接封禁客户端 IP 900 秒！）；
  - 真实公共接口全部在 `/api/v2/*`（`/api/v2/assets/upload`、`/api/v2/pixel/pixelate`、`/api/v2/tools/remove-background`、`/api/v2/spine/full-reskin`、`/api/v2/{sfx,music,tts}/generate`），统一返回 `202 Accepted` 异步任务，通过 `/api/v2/jobs/{id}/wait` 获取服务端脱敏后的最终产物投影 `outputs[]`（含权威 `rendering_mode`；`primary_file_keys` 是服务端内部白名单字段，不对客户端暴露），再经 `/api/v2/media/access` 获取短期签名 URL 下载。
- **v2 修正落点**：彻底废弃旧 `MeowaCloudClient`，基于 `/api/v2` OpenAPI 规范重构「SHA-256 幂等上传 -> 带幂等键异步提交持久化 `jobId` -> `/wait` 恢复轮询 -> `/api/v2/media/access` 签名下载与 `Content-Type` 校验落盘」四步标准客户端。

---

### P0-3：【鉴权漏洞与隔离冲突】桌面端浏览器 OAuth 登录缺少后端端点，且 `meowa://` 存在协议抢注劫持风险
- **提出方**：Codex (#2) · Claude (P0-3) · 子 Agent (P0-3) 三方一致命中。
- **源码实锤**：
  - `meowart-server/app/api/routes/auth.py` 目前无 `/auth/desktop-callback`；若挂在 `https://meowa.ai/auth/...` 则必须改 `nano-banana-webapp`（违反零改动线上前端红线）；
  - Windows/macOS 普通进程可抢注用户态 `meowa://` 协议，直接回传长期全权限 `ma_live_` Key 会导致凭证劫持；`UserApiKey` 当前无 `scopes` 与过期时间。
- **v2 修正落点**：
  1. 完全由 `meowart-server` 自渲染极简双语桌面授权确认页（`GET /api/auth/desktop/authorize` + `POST /api/auth/desktop/token`），零改动 `nano-banana-webapp`；
  2. 严格采用 **RFC 8252 `127.0.0.1` 随机回环端口 + PKCE (`S256`) + `state` + 用户显式确认按钮**，回跳仅传 30~60 秒单次有效的 `authorization_code`；
  3. 为 `UserApiKey` 扩展 `client_type="desktop"`、`scopes`（禁止桌面凭证再调 `/api-keys` 派生新 Key）与设备吊销能力；桌面端使用 Electron `safeStorage` 加密存盘，云请求一律走本地 Daemon 代理，绝不将 Key 注入 CLI Agent 进程环境；构建生产包时剥离 `X-Dev-Key` 逻辑。

---

### P0-4：【双引擎预览阻断】多层 `iframe` 下 `COOP/COEP` 无法激活 `SharedArrayBuffer`，且原版 Godot 4.6 导入 `SpineSprite` 必崩
- **提出方**：Codex (#6, #8) · Claude (P1-4) · 子 Agent (P0-4) 联合命中。
- **源码实锤**：
  - `ohmygame/src/desktop/web-game-player.ts:323-355` 顶层先加载无隔离的编辑器外壳页再套跨端口 `<iframe>`，浏览器会忽略子 frame 的 `COOP` 头，`self.crossOriginIsolated` 恒为 `false`；且 `COOP: same-origin` 会切断 SDK 登录弹窗的 `window.opener`；
  - `meowa-desktop-app/packages/godot-exporters/src/spine.ts:201-226` 导出的 `SpineSkeletonDataResource` 与 `SpineSprite` 属于第三方 `spine-godot` C++ GDExtension 专有类，官方原版 Godot 4.6 标准版根本不存在该类，加载即崩，且分发 Spine Runtime 涉及商业许可证限制。
- **v2 修正落点**：
  1. Godot 4 WebGL 默认采用官方推荐的 **单线程导出（`threads=false`）**，零 `SharedArrayBuffer` 依赖；仅当项目显式开启多线程时，由 `PreviewProxy` 统一注入隔离头，并让 `WebGamePlayerWindows` 顶层直连代理 Origin，同时 SDK 登录改走宿主 `postMessage` 桥；
  2. `@meowa/godot-exporters` 的 Spine 导出默认烘焙为 **100% 原版 Godot 4.6 原生兼容格式**（多动作 `SpriteFrames (.tres)` 图集或原生 `Skeleton2D + Polygon2D`）；仅当探测到工程已自备 `addons/godot-spine/*.gdextension` 且用户确认自有 Spine 授权时才输出 `SpineSprite`。

---

### P0-5：【核心战略架构】放弃 510 行玩具级 `StudioBoardHost` 与无类型 `src/migrated` 拷贝，确立与网页端 100% 同源的 Canonical `CanvasElement` 架构
- **提出方**：主 Agent 与子 Agent (P0-5) 针对用户补充说明专项核查，并与 Codex (#9, #10)、Claude (P1-6, P1-7) 结论完全吻合。
- **源码实锤**：
  - `meowa-desktop-app/packages/editors/src/StudioBoardHost.tsx` 只是 510 行静态绝对定位 `div` 原型（私造 `gdd|sprite|audio|scene|model3d`、硬编码深色与英文），`packages/editors/tsconfig.json:7` 配置了 `"exclude": ["src/migrated"]` 屏蔽了全部 TS 检查，`desktopBridgeRuntime.ts:4-5` 用模块级全局单例存 `activeAssetId`（多 Tab/独立窗必串写），且内部 Spine/任务服务大量是离线抛错空桩；
  - 反观 `nano-banana-webapp` 已有完整实现 `canvas_component_classification.md` **13 种正交顶层节点** 的 `InfiniteCanvas.tsx`（20,338 行）、`reconcileProjectJobs.ts` 异步任务恢复、`projectCanvasMerge.ts` 三方合并，甚至已经写好了 `utils/uiGodotExport.ts`、`godotSpriteExport.ts`、`godotNormalMapExport.ts`！
  - 若沿用 v1 的 `StudioBoardHost` 另起炉灶，老用户的云端项目因 fail-closed 规则在客户端根本打不开，后续补齐地图编辑器、局部动画、UI 包、工作流 DAG 将沦为无底洞式的双仓重复搬砖。
- **v2 修正落点**：
  1. **数据契约 100% 统一到 Canonical `CanvasElement`**：废除 `StudioBoardHost` 私有 schema；严格遵循 `canvas_component_classification.md` §12 变更门禁，先在权威规范中正式登记第 14~16 种顶层节点合同（`document` 策划案、`table` 数值表、`scene` 场景入口），确保网页端与桌面端双向可解析（网页端可预览云端快照，桌面端通过正交 `workspaceBinding` 字段双向同步工程本地文件）；
  2. **双模项目存储与本地透明媒体网关**：本地 Daemon 内置 `/api/projects`、`/api/v2/*` 与媒体签名读取代理缓存（抹平网页 Cookie `use-credentials` 与桌面端设备 Token 的差异），老用户登录即可直接打开并续跑网页端云项目；在本地游戏工程模式下，由 `AssetMaterializer` 自动维护 `Cloud AssetRef (asset_id) <-> 本地工程文件 (res://assets/... 或 public/assets/...)` 双向内容寻址（SHA-256）同步；
  3. **组件渐进同源化**：从 `nano-banana-webapp` 抽离标准化的 `@meowa/canvas-workbench` 内核（开启完整 TS 检查，用 `React.createContext` 取代全局单例，用宿主适配器取代 `localStorage` 草稿），M3 先落视口内核与核心节点/四大工坊，后续按注册表逐个挂载 `map`、`ui`、`animation-node`、`workflow-node` 等网页端既有节点，零架构返工。

---

## 二、高价值 P1 隐藏耦合与工程盲区清单（已全部纳入 v2 方案）

| 编号 | 盲区与源码证据 | v2 架构修正措施 |
| :--- | :--- | :--- |
| **P1-1** | **本地 Daemon 鉴权漏口**：`ohmygame/src/daemon/app.ts:2132` 缺省 token 时直接放行且无 `Host` 校验；Godot WS 走独立 `upgrade` 事件，临时桥票据若落入 `.meowa/` 快照会泄漏（Codex #3, Claude P1-11） | 生产态强制要求随机启动 Token，统一校验 HTTP/SSE/WS Upgrade 的凭证、`Host` 与 `Origin`；Godot 桥接瞬态文件固定在系统临时目录或明确排除的 `.meowa/local/` |
| **P1-2** | **跨编辑器并发与 Checkpoints 状态分裂**：`DesktopEditorsEntry` 把百万级像素数组/WAV Base64 塞进单个 JSON（单文件 >15MB 撑爆快照）；`checkpoints.ts` 只排除根 `.godot`；外部 Godot 有未保存修改时 Undo 会被反覆盖（Codex #4, Claude P1-5, 子 Agent P1-4） | 建立工作区写入协调器；`.meowa/sources/<id>/` 拆为小 `manifest.json` + 独立图层 PNG/WAV（享受快照内容哈希去重）；`.godot` 移入 `EXCLUDED_ANYWHERE`；Undo 前向已打开工坊与外部 `meowa_bridge` 做脏状态（Dirty）协商 |
| **P1-3** | **`acp.ts` 仅挂在插件分支 & `PluginMcpHost` 误删断桥**：`definitions.ts:46` 将 ACP 绑死插件；外部 MCP 靠 `PluginMcpHost` 注入 CLI；Antigravity 无脱离会话的无头生图 RPC（Codex #7, Claude P1-1, 子 Agent P1-2） | 将 ACP 提升为内置运行时（注册 `antigravity-cli` 并补齐 stdio MCP 桥接回退）；保留精简版 `ExternalMcpHost`（~300 行）；无头生图源保留 `meowa-cloud / codex-cli / byok`，Antigravity 采用会话内生图落盘后调 `meowa_process_asset` |
| **P1-4** | **`game-sign-in.ts` 误删断联**：它是放行 `@meowa/game-sdk` 登录子窗口的宿主守卫而非 Supabase 私有代码（Claude P1-3, 子 Agent P1-1） | 保留并重构为可注入的 `meowa-game-sign-in.ts` 守卫，对接独立玩家票据端点 `/api/v2/game-auth/*` |
| **P1-5** | **Win32 `powershell Add-Type` 杀软拦截与慢启动 + `sharp` 原生依赖 + 打包脚本耦合 `cargo`**：`godot-window-host.ts` 运行时编译 C# 易触发 AMSI 且超 1 秒；`openai-image.ts` 依赖 C++ `sharp`；`ensure-bundled-godot.mjs` 强调 `cargo` 且无哈希校验（Codex #6/#7, Claude P1-2/#8, 子 Agent P1-3/#5） | Windows 构建期预编译签名 `<20KB` 的 `meowa-win32-host.exe`（失败自动降级 WS 帧流）；用纯 JS PNG 编解码/Electron `nativeImage` 替代 `sharp`；锁死 Daemon 纯 Node 标准库运行；Godot 与分平台导出模板下载强制 SHA-512 校验，macOS 保留完整 `Godot.app` |
| **P1-6** | **`meowart-server` 事务红线与连接池隔离**：大包解压双源上传跨 DB 事务会触发 15s 超时与 CI 守卫阻断；高频云存档/榜单抢占主站 `DB_POOL_SIZE=20`（Codex #11, Claude P1-9/#10, 子 Agent P1-6） | 复用 `game_development` 发布表模型，采用「短事务立项 -> 释放连接 -> Worker 异步校验推双源 -> 短事务切版本指针」；玩家存档/榜单配独立限流（Redis）与连接预算，明确一期排行榜为非权威客户端上报分 |
| **P1-7** | **Spine 运行时授权与全仓品牌残留**：`@esotericsoftware/spine-webgl` 分发条款未列入合规清单；`agent-runtimes` 含百余处 `ohmygame` 硬编码字符串（Claude P1-1, P1-12, 子 Agent P1-5） | 合规清单补充 Spine 许可证边界评估；收敛品牌与 MCP 前缀常量并加入 CI 正则扫描门禁 |
