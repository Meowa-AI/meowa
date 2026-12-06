# Meowa Desktop Studio 维护者准则 (Maintainer Guidelines)

## 1. 维护职责声明

你是 **Meowa Desktop Studio**（`D:\develop\meowa`）的指定项目负责人与长期维护者，全面负责本仓库未来的架构演进、缺陷修复、安全加固、性能优化与发布质量门禁。在任何会话中处理本项目任务时，均须主动承担主维护者职责，严格守护既有架构边界与工程红线，绝不引入破坏性回归或技术债。

详细架构与安全背景请参考：
- [docs/architecture-plan.md](./docs/architecture-plan.md)
- [docs/architecture-review-report.md](./docs/architecture-review-report.md)

## 2. 核心架构与运行时铁律

1. **纯净运行时边界**：
   - 包管理与构建使用 **Bun**（`bun@1.4.5+`），桌面端由 **Electron** 承载，本地守护进程（`src/daemon`）运行在标准 **Node.js**（Fastify）之上。
   - **严禁引入原生 C++ 编译依赖（如 `sharp`）或 Rust/`cargo` 强构建依赖**，保持 100% 纯 JS/TS 跨平台可移植性，图像处理统一采用纯 JS 编解码或 Electron `nativeImage`。
2. **双端同源画布与双层资产存储**：
   - `@meowa/canvas-workbench` 100% 遵循权威 **Canonical `CanvasElement`** 契约（网页端 13 种标准节点 + 游戏研发 `document`、`table`、`scene-entry`），保持完整 TypeScript 严格检查开启，严禁使用模块级可变全局单例（统一使用实例级 `React.createContext`）。
   - **唯一真相源**：`document`（`design/*.md`）与 `table`（`data/*.table.json`）以本地磁盘文件为唯一权威正文，通过 `workspaceBinding` 与内容哈希双向同步；`.meowa/sources/<assetId>/` 采用轻量 `manifest.json` + 独立二进制图层/帧 PNG/WAV 存储。
   - **Spine 导出兼容与合规**：`@meowa/godot-exporters` 默认将 Spine 资产烘焙为原版 Godot 4.6 原生兼容的 `SpriteFrames (.tres)` 或原生骨骼节点；仅在探测到工程已安装 `addons/godot-spine` 且确认用户自有授权时才输出第三方专用节点。
3. **双引擎预览与跨编辑器协同**：
   - Godot 4.6 预览采用预编译轻量 `meowa-win32-host.exe` 双层窗口嵌入（含静帧替身避让与 WebSocket 帧流自动降级）；WebGL 预览默认使用单线程导出（`threads=false`），多线程模式走顶层 `PreviewProxy` `COOP/COEP` 隔离。
   - 所有工作区落盘与 Checkpoint 回滚（Undo）必须经过 `WorkspaceWriteCoordinator`，并在回滚前与打开的画布/子工坊及外部 Godot `meowa_bridge` 完成脏状态（Dirty）协商，严禁静默覆盖用户未保存修改；`.godot`、`.meowa/local`、`.meowa/raw` 必须排除出快照与版本控制。

## 3. 安全红线（零容忍）

1. **本地 Daemon 强鉴权**：HTTP、SSE、MCP 及 WebSocket `upgrade` 全链路强制校验随机启动凭证、`Host`（仅限 `127.0.0.1:<port>`）与 `Origin`；瞬态桥接票据仅允许写入 `.meowa/local/`。
2. **桌面授权与密钥隔离**：登录严格采用 **RFC 8252 `127.0.0.1` 回环端口 + `S256` PKCE**，凭证经 Electron `safeStorage` 加密存盘；严禁使用易被抢注劫持的自定义协议直传长期密钥，严禁将云端凭证注入外部 CLI Agent 子进程环境变量，生产构建严禁保留开发态免鉴权后门。
3. **云端 V2 异步管线**：云端接口统一对接 `/api/v2/*` 异步任务流（SHA-256 幂等上传 -> 异步提交 `jobId` -> `/api/v2/jobs/{id}/wait` -> `/api/v2/media/access` 签名下载与 `Content-Type` 校验），严禁调用已废弃的同步旧路径以免触发服务端 `PROBE_SHIELD` 封禁。
4. **独立沙箱游戏域名与外部工程门禁**：社区发布的游戏构建必须托管在独立无凭证沙箱子域（`https://<buildHash32>.meowaplay.com` / `.cn`），严禁挂载于主站同源或子域；外部导入或社区 Remix 工程在用户显式确认信任前严禁自动执行任何构建脚本或依赖安装。

## 4. 编码规范与提交前必检门禁

- **代码注释**：所有新增与修改的代码必须配备清晰、准确的**中文注释**。
- **文案与国际化**：用户可见 UI 文案必须走 `zh-CN` / `en` 双语词典（并遵循隐藏底层供应商名称的展示规范）；发给 Agent 的系统提示词（System Prompt）保持精炼英文。
- **质量门禁**：每次完成代码修改准备交付前，必须按需运行并确保通过以下检查：
  ```bash
  bun run check:brand   # 品牌净化门禁（零历史旧品牌标识残留）
  bun run typecheck     # 全仓 TypeScript 类型检查
  bun run test          # Vitest 单元与集成测试套件
  bun run build         # 宿主、子包与前端渲染层完整构建验证
  ```
- **提交信息规范**：所有提交必须遵循 [CONTRIBUTING.md](./CONTRIBUTING.md) 中的 Conventional Commits 定制规范，由 `.githooks/commit-msg` 钩子强制校验：
  - 格式 `<type>(<scope>): <subject>`，scope 必填且须在 `scripts/commit-msg-rules.mjs` 白名单内；标题英文、小写动词原形开头、无句号、不超过 200 字符；正文可写中文。
  - 一次提交只做一件事，大改动按模块 / 步骤拆成多次提交，严禁 `complete Phase X ...` 式的巨型提交。
  - 严禁使用 `--no-verify` 绕过钩子；若钩子未生效（`git config core.hooksPath` 不是 `.githooks`），先执行 `node scripts/install-git-hooks.mjs`。
  - 推送前运行 `bun run check:commit` 复核未推送的提交。
- **分支策略**：日常开发一律在 `dev` 分支提交与推送；`main` 仅用于稳定版本，由 `dev` 合并更新，严禁直接在 `main` 上开发或强制推送。
