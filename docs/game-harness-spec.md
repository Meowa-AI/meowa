# Meowa 游戏开发专属 Harness 架构演进与安全规范（Game-Dev Native Harness Spec）

> **目标仓库**：`D:\develop\meowa`  
> **版本状态**：v1.2 定稿（融合 `meowa`、`meowa-desktop-app`、`deepseek-harness`、`ohmygame` 与 `hermes-agent` 五仓源码精粹，经三模独立源码交叉审计纠偏与安全收紧）  
> **关联文档**：[architecture-plan.md](./architecture-plan.md) · [architecture-review-report.md](./architecture-review-report.md) · [game-harness-comparative-analysis.md](./game-harness-comparative-analysis.md)

---

## 1. 架构演进背景与五仓横向取舍

1. **`meowa` 轻量化底座定调**：坚定保留「Electron 桌面宿主 + 预编译 `<20KB` C# `meowa-win32-host.exe` / `meowa-safe-swap.exe` 原生辅助程序 + 纯 TS/Node Fastify 本地守护进程 + React 19 工作台 + Godot 4.6 / Web 双引擎」的纯净跨平台拓扑（零原生 C++ `sharp`、零 Rust `cargo` 编译链）。
2. **对 `meowa-desktop-app` 的定点吸收**：绝不回退重型 `Effect-TS` 单体；定点吸收其 `EventSink` 单事务原子提交（`commandId` 幂等、事件、投影、`receipt`、`outbox`）、非终态回合启动对账恢复与候选隔离合回语义。
3. **对 `deepseek-harness` 的核心吸收**：吸收 **Durable-First 控制回路**（先落盘确认意图再执行外部副作用，中断重启严格区分 `TOOL_NOT_STARTED` 与 `TOOL_OUTCOME_UNKNOWN`）、工具超限 `Spill`、80% 阈值压缩钉住三要素、`[3, 5, 8]` `repeat-tool-reminder` 循环熔断、受限 `node:vm` **Game PTC (`run_game_script`)** 与 **20 任务 Game Harness Eval Suite**。
4. **对 `ohmygame`（Pi 同构游戏创作生态）的高收益吸收**：
   - **`Pi` 15 分钟热会话驻留 + 高低水位批量滞回 `PlaytestImageOffloader`（`16MiB -> 8MiB`）与 `recall_image`**：替代逐轮滑动改写历史，保护多轮 KV Prompt Cache 前缀；
   - **`GameTuning` 实时手感热调参（`data/tuning.json`）**：免重启、免消耗 Token 的双引擎实时滑块热推，一键经 `projectCommitSeq` 固化为可 Undo 提交；
   - **轻量 `gameDesignMetadata` 索引摘要、`actTogether` 多玩家同步试玩采样及五态计费状态机**（严拒重型私有插件市场、散装多云直连与 `sharp` 依赖）。
5. **对 `hermes-agent`（认知内核与自进化标杆）的跨语言吸收**：
   - **神圣的 Prompt Cache 字节稳定铁律**：单会话生命周期内系统提示词与 `tools[]` 字节级恒定；`Plan` 只读模式改走**执行器入口硬拦截 + 用户消息层 `<mode_switch>` 指令**，外部 CLI 续接去重技能注入；
   - **`verification_stop` 变更集分类门禁与非代码短路** + **`RunawayStreamWatch` 流式复读机实时熔断消毒** + **两段式父优先进程优雅终止**；
   - **`Auxiliary` 辅助小模型槽位** + **窄腰核心与 `tool_search` BM25 渐进暴露桥** + **受 `SkillsGuard` 静态扫描保护的 `storagePath` 级技能沉淀**。

---

## 2. 八大核心架构与强制性工程规范

### 2.1 双层控制回路、NTFS 分级候选物化与变更集短路门禁

1. **权威产品级 Turn 状态机与变更集分类短路（`verification_stop`）**：
   - 正向主路径：`accepted -> planning -> staging -> importing_or_building -> verifying -> committing -> committed`（附带可观测标注如 `committed_with_oob_capture`）；异常分支：`waiting | cancelled | failed | outcome_unknown | conflict | rolled_back`。
   - **变更集分类门禁**：
     - 仅修改 `design/*.md` 纯策划文档：跳过无头 Godot / Offscreen Web 启动，直接走 `integrity_static_gate` 秒级哈希核验合回；
     - 修改 `data/*.table.json`、`data/tuning.json` 或画布资产：运行 JSON Schema / 导出器校验与 `.csv.import` `keep` 轻量屏障；
     - 修改 `.gd`、`.tscn`、`.gdshader`、`.ts`/`.tsx`/`.js`/`.html` 等可执行游戏逻辑：必须通过引擎冒烟/试玩门禁；若 Agent 未运行有效验证（含识别管道命令吞退出码伪验证）即试图结束回合，由 `verification_stop` 注入最多 `max_attempts = 2` 次精确验证追问。
2. **工程外候选工作区分级物化（根治标准 Windows NTFS 大工程拷贝瓶颈，零硬链接穿透）**：
   - 候选根固定位于工程目录之外：`<meowaLocalDataDir>/candidates/<projectId>/<runId>/`；单一排除规则源 `UNIFIED_EXCLUDED_PREFIXES` 统一排除 `.meowa/local/**`、`.meowa/raw/**`、`node_modules/**` 与 `.godot/**`。
   - **三级物化策略（严禁向 `candidateRoot` 或主工作区暴露任何 `fs.link` 硬链接或符号链接）**：
     - **Tier 1 `doc_fastpath`（纯文档/配表快速通道）**：结合增量 `(mtimeMs, size) -> sha256` 元数据索引免除重复扫描哈希，零大体积二进制拷贝，单文件写时按需独立字节物化；
     - **Tier 2 `lazy_overlay`（内置受控工具写时复制暂存）**：立即物化轻量文本/代码/场景文件（`< 1 MiB`），对 `>= 1 MiB` 未改静态大素材（音频/序列帧/字体/模型）延迟物化——仅在文件被写操作触碰时执行块克隆或独立字节拷贝，冻结阶段未改延迟项直接继承已验证基线 CAS 条目；
     - **Tier 3 `full_isolated`（全量物化隔离树）**：当外部 CLI、自定义命令或引擎全量构建需要完整物理目录树时，将延迟静态资源补齐为独立文件副本（非 CoW 卷累计拷贝超 **`1 GiB`** 时向前端发出空间提示）。
3. **冻结前受控依赖装配与不可变 `depsTreeDigest` 成对切换（Web 游戏 `node_modules`）**：
   - 在候选冻结与 `verifying` 之前完成 `candidateRoot/node_modules` 就绪并绑定不可变 `depsTreeDigest`；主工作区合回与 Undo 从 `<meowaLocalDataDir>/deps-cache/<projectId>/<lockHash>` 同卷暂存成对切换，严禁在主区重跑包管理器。
4. **全后代进程写边界、专属 `driver-state` 与两段式优雅回收**：
   - 为每个 `(projectId, driverKind)` 分配专属 `<meowaLocalDataDir>/driver-state/<projectId>/<driverKind>/`（只读锁定配置与 hooks，仅放行 session/cache 可写）；进入 `verifying` 后 `candidateRoot` 强制只读。
   - **父优先两段式进程回收**：停止 Godot 或 Chromium 预览/验证子进程时，先发送温和退出信号并留出短宽限期供父进程刷盘释放 `.godot` 锁与临时子进程，超时后再由 Windows Job Object / 进程组强杀兜底。

### 2.2 Godot 引擎权威序列化层、纯净 Worker 与进程外独立签章

1. **职责边界**：`tscn-parser.ts` 仅承担纯只读解析与结构校验；`.godot/**` 不进逐文件回执链。
2. **带单调代次的 `authorizedHead = { generation, image }` 与冻结并集终核**：
   - 为受保护路径（`*.tscn`、`*.tres`、`*.import`、`*.uid`、`project.godot`、`export_presets.cfg`）维护 `{ generation, image: "absent" | sha256 }`（基线代次 `0`，删除写 `absent` 墓碑 `g + 1`，重命名双端推进，新资产经 `godot_import_scan` 推进）。
   - 签发回执前对**基线、回合账本、冻结 CAS 树**受保护路径取并集逐项核对 `authorizedHead.image`，未触碰路径须满足 `generation === 0` 且等于基线，排序摘要绑定进 `candidateTreeDigest`。
3. **纯净无代码执行隔离与独立 CST 签章**：
   - 序列化期强制隔离候选区 `*.gdextension` 与第三方 `@tool` 脚本（严禁调用 `str_to_var()`），遇到来自被屏蔽扩展的未知自定义类节点一律 Fail-Closed 拒签；Daemon 在自身进程内独立重读输出字节核验 CST 结构合法性。

### 2.3 专用 Worker 线程 `node:sqlite` WAL + 分块流式 CAS

1. **非阻塞单写者数据库线程**：`node:sqlite` (`DatabaseSync`) 运行在专用 `node:worker_threads` 线程；关键持久事务在 `BEGIN IMMEDIATE` 外切换 `PRAGMA synchronous = FULL`；单列绑定 `<= 32 KiB`。
2. **分块流式 CAS 与三态快照条目**：
   - 流式 SHA-256 解除 `32MiB` 限制，同卷临时文件核验哈希 + `fsync` 后入库；快照显式区分 `absent | present | legacy_uncaptured`，仅确证 `absent` 允许删除磁盘文件。
   - Cloud V2 计费异步任务采用持久 `outbox` 意图与五态指纹防重复扣费。

### 2.4 全局单调 `projectCommitSeq`、可组合单步句柄置换与四步 Undo

1. **全来源单调 `projectCommitSeq`**：统一登记 `ai_turn | workshop_save | manual_sync | cloud_materialize | engine_sync`（含画布/配表/`GameTuning` 保存）；单会话 Undo 遇到非本回退集合的后继修订立即返回 `conflict`。
2. **阶段 0 全客户端脏状态协商（`clients_suspended`）**：收集绑定当前 `projectCommitSeq` 的 `InfiniteCanvas`、子工坊/`GameTuning` 与已连桥 Godot `dirty/suspend ACK`，并枚举拦截未连桥外部 Godot 进程。
3. **单步原子置换协议与 `T_post` 四项完整终审复核**：
   - Windows 由预编译 `meowa-safe-swap.exe` 持有无 `DELETE` 祖先目录保护句柄与单排他文件句柄（`DELETE | GENERIC_READ | SYNCHRONIZE`、`FILE_SHARE_READ`、`FileRenameInfoEx` 不覆盖移入备份与目标）直至 `T_post` 完成（达 `synced_quiescent`）；POSIX 基于 `(st_dev, st_ino)` 目录链核验与原子交换保留具名备份（达 `synced_observed`）。
   - `T_post` 依次复核：① 写集后像与成对 `depsTreeDigest`、② 备份前像二次哈希、③ 非写集受验输入、④ 外部 Godot 二次枚举与 POSIX 目录链；通过后推进 `committed` 或四步 Undo（`disk_restored -> session_rewound -> engine_synced | engine_sync_pending`）。

### 2.5 双作用域预览、实时手感热调参（`GameTuning`）与确定性试玩

1. **双作用域预览键**：`(projectId, workspaceScope: "main" | "candidate:<runId>")` 物理隔离用户右侧主视口与候选后台验证。
2. **三分支 Godot `ImportBarrier`、锁 60FPS 试玩与 `actTogether` 多端采样**：
   - 分三路验收烘焙型资源、`importer="keep"` 直通 CSV 与原生脚本/场景；试玩启用 `--fixed-fps 60` + 确定性种子，断言强制核验节点与属性存在；Web 端提供沙箱化 Electron Offscreen Runner 与多会话同步采样 `actTogether` 接口。
3. **`GameTuning` 免重启实时手感热调参（`data/tuning.json`）**：
   - 标准化数值参数契约（`id, label, category, value, min, max, step`），Agent 通过 MCP 工具声明关键玩法手感参数；右侧预览面板渲染实时调参抽屉，拖动滑块通过 Web `postMessage`（`window.__MEOWA_TUNING__`）与 Godot `meowa_bridge` 零延迟热推入运行态，确认后经 `CommitAndUndoCoordinator` 原子落盘并记入 `projectCommitSeq`（`workshop_save`）。

### 2.6 Prompt Cache 字节稳定纪律、滞回多模态预算、安全 PTC 与 `Auxiliary` 路由

1. **按信任域锁定的单会话字节稳定前缀铁律（由 `test/prompt-surface.test.ts` 快照门禁强制守护）**：
   - **信任状态为会话级常量**：未信任工程（`!trustedAt`）显式传入 `{ projectTrusted: false, noExtensions: true }`，会话固定暴露纯只读工具子集（结构性零写盘且天然不破缓存）；已信任工程（`trustedAt`）单会话内系统提示词与 `tools[]` 定义保持 **100% 字节级恒定**；
   - **动态元数据严格归位用户消息层**：系统提示词严禁包含任何随编辑变化的 `revision`、动态 `runId` 或 `Plan` 提示词；`gameDesignMetadata`（含 GDD 版本哈希）、`<mode_switch>`、单次 `<workspace-restore-notice>`（Undo 后不擦除对话上下文，改为单次提醒重读磁盘）与跨运行时确定性 `<conversation-handoff>` 统一追加在用户消息边界；
   - **双入口硬拦截 `Plan` 模式 + 15 分钟热驻留**：已信任工程切换 `Plan <-> Default` 时保持 `tools[]` 不变，同时在 **`Pi` `pi.on("tool_call")`（`try/catch` 均显式返回 `{ block: true }`）+ `MeowaMcpHub` 执行入口**双层硬拦截一切非只读工具与 `bash`；外部 CLI `resume` 轮次不重复拼接技能；内置 `Pi` 支持 **15 分钟空闲热驻留**（Undo、模型切换或信任变更时立即销毁失效）。
2. **持久化分支级高低水位 `PlaytestImageOffloader`（`20MiB/64 -> 10MiB/32`）+ 空白帧像素预检 + 豁免 `read` 的 `Spill` + `RunawayStreamWatch`**：
   - `SpillManager` **豁免 `read` 类工具**，仅对超 `16 KiB`（单文件上限 `5 MiB`）的命令/构建日志/外部 MCP 输出落盘并返回首尾摘录；
   - 试玩与预览 PNG 截图内嵌 0ms 纯 JS 像素方差预检 `analyzePngBlankFrame`（`10,000` 像素采样，`opaqueRatio < 0.01 || luminanceVariance < 1.0 => likelyBlank: true`）；
   - 历史试玩截图采用持久化至会话账本的**高低水位批量滞回淘汰**（超 `20 MiB` / `64` 张一次性淘汰至 `10 MiB` / `32` 张，单请求硬上限 `32 MiB`，仅保护最新一条用户消息附图 + 最近 2 次试玩观测，存入 CAS 并暴露绑定会话/分支纪元的只读 `recall_image`）；
   - `RunawayStreamWatch` **仅挂载于可见 `text_delta` 与 `thinking_delta`**（`16,000` 字符起检、`64 KiB` 尾窗、唯一行率 `<= 0.5`），触发后立即中止并以固定无毒占位串替换，严禁挂载于工具 JSON 参数以免误杀大型关卡数据。
3. **`Auxiliary` 同供应商优先小模型路由、`tool_search` 渐进桥与 Node `--permission` 进程级安全 PTC**：
   - `ModelCatalogService` 增设 `auxiliary` 槽位（默认仅在同一已授权供应商内匹配轻量模型，防跨供应商静默外发，零主对话流 UI 干扰）；
   - 低频工坊与外部 MCP 工具支持通过本地 BM25 `tool_search / tool_describe / tool_call(calls[])` 渐进按需调用（禁外部 `$ref`，底层权限二次重验）；
   - Phase 2 `run_game_script`（PTC）**严禁在宿主进程内裸跑易逃逸的 `node:vm`**，统一运行于 **Node 24 原生 `--permission` 零文件/零网络/零子进程权限的独立受限子进程**（通过纯 stdio JSON-RPC 调用受控宿主工具桥，并在宿主侧通过 `tool_errors_since` 显影脚本内吞没的工具失败）。

### 2.7 安全红线、`safeStorage` 凭据 Broker 与 `SkillsGuard` 技能治理

1. **`trustedAt` 未信任受限模式与全链路 `safeStorage` 凭据 Broker**：保持 Phase 0 已落地的零写盘、零不可信代码执行与四条凭据链主进程加密托管铁律。
2. **内置垂类技能规范与受 `SkillsGuard` 保护的项目级技能沉淀**：
   - 内置 `resources/skills/*/SKILL.md` 遵循 `<= 60` 字符精准 `description` 与 `When to Use -> Quick Reference -> Procedure -> Pitfalls -> Verification` 五段式结构；
   - 多工种流水线与复杂工程排障经验可沉淀至 `<projectStorageDir>/learned-skills/`（不污染用户工程根目录），落盘前强制经纯 TS `SkillsGuard` 静态威胁扫描（Fail-Closed 阻断篡改 `AGENTS.md`/`.claude`/凭据外传/危险命令注入）并支持按使用率自动归档。

---

## 3. 五阶段交付里程碑与放行硬门禁

| 阶段 | 核心目标 | 放行硬门禁 |
| :--- | :--- | :--- |
| **Phase 0（已完成 `7e5d03b`）** | 止血、防假通过与安全封堵 | 未信任工程零写盘零代码执行；防试玩假阳性；流式三态 CAS；四条凭据链全进 `safeStorage` Broker；Spine 贴图保护与 CSV `keep` `.import`。 |
| **Phase 1** | 单写者可恢复事务闭环与 NTFS 分级物化 | 落地 SQLite Worker、NTFS 三级候选物化（`doc_fastpath` / `lazy_overlay` / `full_isolated` + `1 GiB` 拷贝预警）、`verification_stop` 变更集短路、两段式优雅进程终止、成对 `depsTreeDigest`、双轨预览键、纯净 Godot 序列化签章 + `authorizedHead` 并集终核、单步句柄置换与四步合回/Undo，通过完整验收测试矩阵。 |
| **Phase 1.5** | Prompt Cache 保卫战与流式防护 | 落地单会话字节稳定提示词与 `tools[]`（执行器入口硬拦截 `Plan`/未信任写操作 + CLI `resume` 去重）、`Pi` 15 分钟热驻留、高低水位滞回 `PlaytestImageOffloader` + `recall_image`、`>4 KiB` `Spill` 与 `RunawayStreamWatch` 复读熔断。 |
| **Phase 2** | 上下文图、实时手感调参、PTC 与 20 任务 Eval | 落地 `GameContextGraph`、`GameTuning`（`data/tuning.json` 双引擎免重启滑块热推 + 一键可 Undo 保存）、Electron Offscreen Web Runner、`--fixed-fps 60` 锁帧与 `actTogether`、`Auxiliary` 辅助模型路由、`tool_search` BM25 渐进桥、五段式 `SKILL.md` 升级、`run_game_script` PTC 与 20 任务 **Game Harness Eval Suite**。 |
| **Phase 3** | 五工种有界自治流水线与技能自进化 | 落地 `designer → asset_smith → scene_assembler → gameplay_coder → qa_playtester` 有界流水线、结构化 Handoff 契约、带 `fencingToken` 的场景/配表并发租约锁，以及受 `SkillsGuard` 静态扫描保护的项目级技能沉淀与自动归档。 |
