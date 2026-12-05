# Meowa Game Harness 跨仓源码级深度对比与三模交叉审计报告（v2.0 定稿）

> [!IMPORTANT]
> **四基线源码取证 + 三大模型独立交叉复核声明**：
> 本报告在初版四方对比基础上，进一步由 **Gemini 4**、**Claude Opus 5.5** 与 **Codex GPT-6.2 Astra** 三个独立模型对以下真实仓库源码完成了逐行交叉取证与纠偏：
> 1. **当前目标仓**：`D:/develop/meowa`（已完成 Phase 0 `7e5d03b` 与 Phase 1 `6521445`，含最新规范 [game-harness-spec.md](./game-harness-spec.md)）；
> 2. **游戏创作桌面端参照仓**：`D:/develop/ohmygame`（同构 `Electron + Fastify + @earendil-works/pi-coding-agent` 游戏 IDE）；
> 3. **通用自进化 Agent 标杆仓**：`D:/develop/hermes-agent`（Nous Research 多端共享内核、强 Prompt Cache 纪律与技能治理体系）；
> 4. **初版待核对比稿**：`game-harness-comparative-analysis.md`（v1.0）。

---

## 一、三模交叉审计对初版对比报告（v1.0）的 9 项关键勘误与安全收紧

三大模型一致确认：初版报告指出的**“重底层文件防篡改、轻 Prompt Cache 经济学与游戏手感调优”**大方向成立，但初版报告存在 **9 处源码事实偏差或直接照搬会引发 P0/P1 安全退化的隐蔽陷阱**，已全部核实修正如下：

| 编号 | 初版报告（v1.0）原表述 | 三模源码级核查真相（Gemini + Claude + Codex 共识） | `meowa` 最终采纳的安全定稿方案 |
| :--- | :--- | :--- | :--- |
| **勘误 1** | 建议 `Plan` 模式“系统提示词与 `tools[]` 恒定 + 仅靠 `MeowaMcpHub` 入口拦截” | **直接照搬会导致未信任工程 RCE（P0）**：① `Pi` 内置 `write`/`edit`/`bash` 根本不经过 `MeowaMcpHub`；② 未信任工程若传入 `SettingsManager.inMemory({})`，`Pi` 1.3.0 默认 `projectTrusted = true` 会自动发现项目扩展；③ OpenCode CLI 原生无 `--read-only` 标志。 | **按信任域分层恒定**：未信任工程显式传 `{ projectTrusted: false, noExtensions: true }` 且会话期固定暴露纯只读工具表（天然不破缓存且结构性零写盘）；**已信任工程**单会话内保持 `tools[]` 恒定，同时在 **`Pi` `pi.on("tool_call")`（含 `catch` 显式返回 `{ block: true }`）+ `MeowaMcpHub` 执行入口**双层硬拦截非只读调用；无只读沙箱参数的外部 CLI 强制在只读 `candidateRoot` 运行后丢弃。 |
| **勘误 2** | 称在系统提示词注入轻量 `gameDesignMetadata`（含 `revision`） | **自相矛盾破缓存**：`ohmygame`（`src/daemon/agent.ts:1223-1225`）实际是将含 `revision` 的 `gameDesignMetadata` 注入**每轮用户消息后缀**而非系统提示词；若写进系统提示词，每改一次 GDD 就会击穿整段系统提示词缓存！ | **系统提示词零动态版本号**：系统提示词仅含静态工程契约（由 `test/prompt-surface.test.ts` 快照锁死）；`gameDesignMetadata`、`<mode_switch>`、`<workspace-restore-notice>` 与跨运行时 `<conversation-handoff>` 统一追加在**用户消息层边界**。 |
| **勘误 3** | 称外部 CLI 续接每轮前置拼接 `SKILL.md`“击穿缓存” | **定性修正**：拼接发生在**新用户消息**而非历史前缀，不会击穿已缓存历史前缀，真实代价是**每轮重复计费的输入 Token 冗余**。真正击穿缓存的四大元凶是：`Plan` 切工具表、外部 MCP 列表刷新、`.meowa/skills` 动态显隐、信任翻转。 | 外部 CLI 存在 `resumeSessionId` 时跳过重复拼接静态技能；会话存续期冻结工具目录快照，信任状态翻转时开启新会话。 |
| **勘误 4** | 建议对 Windows 未改大素材目录做“只读挂载隔离”，或仅在内存中维护 `deferredRelPaths` | **双重陷阱**：① Windows 普通用户态目录映射只有 NTFS Junction，而目录 `READONLY` 属性不阻止写穿目标文件；② 若 `deferredRelPaths` 仅存内存可选集合，一旦漏传或进程重启，未物化大素材会在冻结时被当成“已删除”误删！ | 严禁任何硬链接/符号链接/Junction；采用 **SQLite `candidate_overlays` 表持久绑定 `runId` 的三级按需物化**（`doc_fastpath` / `lazy_overlay` / `full_isolated`），冻结阶段强制从账本 Fail-Closed 读取延迟集，且 `bash` 首次执行前自动 `promoteOverlayToFullTree`。 |
| **勘误 5** | 称吸收 `hermes` 两段式进程回收在 Windows 先发无 `/F` 的 `taskkill` | **平台语义误植**：`hermes`（`process_registry_termination.py:40-62`）仅在 POSIX 做两段式 `SIGTERM -> SIGKILL`，Windows 分支直接 `taskkill /T /F`。Windows 不带 `/F` 的 `taskkill` 对无窗口控制台进程 100% 失败（ExitCode 128）导致白等 1.8s；且对已退出进程再按旧 PID 强杀会因 PID 复用误杀无关进程。 | `process-lifecycle.ts` 已修正：已退出进程严禁二次按 PID 广播信号；Windows 仅在 `hasGuiWindow: true` 时尝试温和关闭，控制台进程先关 `stdin` 留 80ms 自退窗后仅对仍存活子进程执行单次进程树清理并等待句柄释放。 |
| **勘误 6** | 称 `GameTuning` 在 `ohmygame` 已支持双引擎热调参且路径为 `data/tuning.json` | **上游事实核正**：`ohmygame` 上游仅支持 Web（`public/tuning.json` 或 `tuning.json`，值类型仅 `number | boolean`），Godot 端空白（其本地未跟踪 `src/daemon/godot` 实为从 `meowa` 逆向拷贝的试验代码）。 | `meowa` 采用**引擎感知路径**（Web 优先 `public/tuning.json`，Godot 使用 `data/tuning.json`），严格限定有限标量 `number | boolean` 白名单赋值（禁 `str_to_var`），维护保存期 `moved` 并发拖动队列，且 **`candidate:<runId>` 验证视口严禁接收未落盘调参草稿**。 |
| **勘误 7** | 建议 `RunawayStreamWatch` 监控 `.tscn` / TileMap 生成，且 `Spill` 阈值设为 `4 KiB` | **误杀与往返膨胀风险**：① TileMap 单行紧凑数组无换行，若将流式复读检测挂在**工具调用参数**上会 100% 误杀正常关卡数据；② 200 行 `.gd` 文件即达 `6~8 KiB`，若对 `read` 工具做 `4 KiB` 落盘溢出，会迫使模型多花一轮重读。 | `RunawayStreamWatch` **仅挂载于可见 `text_delta` 与 `thinking_delta`**（`16,000` 字符起检、`64 KiB` 尾窗、唯一行率 `<= 0.5`，触发后消毒替换为固定中断占位串）；`SpillManager` **豁免 `read` 类工具**，仅对超限命令输出/构建日志/外部 MCP 输出落盘（上限 `5 MiB`）。 |
| **勘误 8** | 原计划用 `node:vm` 运行 Phase 2 `run_game_script`（PTC），并称 `SkillsGuard` 为“150~300 行 Fail-Closed 边界” | **P0 沙箱逃逸与定性偏差**：① `node:vm` 官方明确声明非安全边界，可通过原型/构造器链逃逸读取宿主内存令牌；② `hermes` 的 `skills_guard.py`（1,084 行）与 `deferral.py`（1,021 行）均为大型模块，且正则扫描无法捕获动态路径拼接，属启发式纵深防御而非唯一边界。 | Phase 2 `run_game_script` **严禁在 Daemon 进程内裸跑 `node:vm`**，改用 **独立子进程 + Node 24 原生 `--permission` 零文件/零网络/零子进程沙箱 + 纯 stdio JSON-RPC 工具桥（附带 `tool_errors_since` 吞错显影与内存/超时硬上限）**；`SkillsGuard` 升级游戏专属规则（拦截 `@tool`/`.gdextension`/`[autoload]`/`postinstall`）并强制绑定“用户审阅确认 + 仅限 `storagePath` 按需加载”。 |
| **勘误 9** | 将规范规划、在研未接线代码与已生效防线混同表述（如称已启动 `--headless --editor` 序列化进程） | **工程透明度校准**：Phase 1 `godot-authoritative-signer.ts` 采用的是 Daemon 受控确定性结构化 CST 序列化 + 全文 `@tool`/`[Tool]`/`addons/meowa_bridge` 哈希核验（零候选代码执行），而非每次节点微调都冷启动重型编辑器子进程；且 `ohmygame` 的 20+ 技能位于外部插件包（含 Apache-2.0 与旧品牌词），严禁拷贝正文。 | 在下表增设**五列真实状态追踪（实现位置 / 正式入口 / 失效条件 / 验收回执 / 实测状态）**；内置技能 100% 原创净室编写并通过 `bun run check:brand`。 |

---

## 二、三仓核心架构八维深度对比（`meowa` vs `ohmygame` vs `hermes-agent`）

| 维度 | `D:/develop/meowa`（主仓规范 v1.2） | `D:/develop/ohmygame`（前代游戏创作 IDE） | `D:/develop/hermes-agent`（通用自进化 Agent） | 架构取舍结论 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 运行时与纯洁边界** | Bun + Electron + `<20KB` C# `MeowaWin32Host` / `MeowaSafeSwap` + Node 24 Fastify + 原生 `node:sqlite` Worker（**100% 零 C++/Rust 编译依赖**）。 | Electron + Fastify + `Pi`，但引入 `sharp`、`@silvia-odwyer/photon-node`（Rust WASM）、`ffmpeg-static` 及 50+ 文件私有插件宿主。 | 单一 Python 3.11 内核支持 25+ 端与 6 种终端后端，Profile 级严格隔离。 | 坚守 `meowa` 纯 TS 零原生编译铁律；吸收 `ohmygame` 的 `.meowa-owner` SQLite `BEGIN EXCLUSIVE` 防双开锁。 |
| **2. 画布、配表与资产管线** | **最强**：`@meowa/canvas-workbench` 双端同源 Canonical 契约（`document`/`table` 磁盘唯一真相源 + `.csv.import` `keep`），`.meowa/sources/` 分离存储，云端统一走 `/api/v2/*` 异步网关 + SQLite `cloud_outbox` 确定性幂等键。 | 自定义 React Flow 画布 + 40+ 个散装多云供应商直连迁移文件 + 文件级 `MediaTaskJournal` 五态指纹与进程内去重锁。 | 无无限画布与游戏资产烘焙管线。 | 保留 `meowa` 同源画布与 V2 网关，已将 `MediaTaskJournal` 的进程内并发去重与 `OUTCOME_UNKNOWN` 防重扣费合入 `AssetMaterializer`。 |
| **3. 引擎协同与事务隔离** | **最强**：工程外三级按需物化 `candidateRoot` + `authorizedHead { generation, image }` 并集终核 + `MeowaSafeSwap` 单排他句柄跨越 `T_post` 四项复核 + 四步脏草稿协商 Undo Saga。 | 主工作区原地替换 + 文件检查点；上游仅 Web 完备，Godot 依赖外部插件无内置双 HWND 嵌入与权威签章。 | 可插拔终端后端，无游戏引擎场景事务或双向编辑器脏草稿协商。 | `meowa` 事务防改坏能力行业领先；结合 NTFS `lazy_overlay` + CAS 单遍流式查重彻底消除大工程拷贝卡顿。 |
| **4. 预览、试玩与实时手感调参** | 双作用域 `(projectId, "main" \| "candidate:<runId>")` + Godot 双 HWND 静帧避让 + `--fixed-fps 60` + Web Offscreen 沙箱 + 空白帧像素方差预检 `analyzePngBlankFrame` + 双引擎 `GameTuning`。 | Web 端 `game_use` 极成熟（隐藏窗口 + Watch 窗、`analyzeBitmap` 空白帧检测、`actTogether` 多窗口同步采样、60s 录屏、Web `GameTuning`）。 | 通用 CDP 浏览器自动化与 `hermes verify` 服务探活配方。 | 融合 `meowa` Godot 原生优势与 `ohmygame` Web 空白帧检测、`GameTuning`（扩展至双引擎）及 `actTogether` 多端采样。 |
| **5. Prompt Cache 纪律与多模态预算** | 按信任域锁定单会话字节恒定系统提示词与 `tools[]`（`test/prompt-surface.test.ts` 快照门禁）+ `Pi` 15 分钟热驻留 + `20MiB->10MiB` 高低水位持久化分支图像淘汰与 `recall_image`。 | `20MiB/64 -> 10MiB/32` 滞回淘汰 + `recall_image` + OpenAI WS 增量续传强；但切换模式调 `setActiveToolsByName` 且将恢复通知写进系统提示词。 | **理论标杆**：字节恒定第一铁律、提示词面 CI 快照、冷热缓存感知前置修剪 `ProactivePrune`、缓存保活精算模型 `economics.py`。 | 取 `hermes` 字节恒定纪律 + `ohmygame` 持久化分支滞回图像预算与 `recall_image`，纠偏 `ohmygame` 污染系统提示词的缺陷。 |
| **6. 工具暴露与安全 PTC 沙箱** | 窄腰常驻核心工具 + 本地 BM25 `tool_search / tool_describe / tool_call`（支持 `calls[]` 批量派发、禁外部 `$ref`、底层权限重验）+ Node `--permission` 进程隔离 `run_game_script`（含 `tool_errors_since` 吞错显影）。 | 按能力裁剪 `game_use` 参数 + `tool-hooks` 统一拦截，无通用 PTC 脚本沙箱。 | 窄腰核心 + BM25 延迟暴露桥 + 本地 RPC `execute_code`（含 `tool_errors_since` 宿主错误账本）。 | 跨语言净室移植 `hermes` 的 BM25 延迟桥与 `tool_errors_since` 防吞错机制，并用 Node 24 `--permission` 隔离进程替代不安全的 `node:vm`。 |
| **7. 会话连续性、容灾与流式防护** | SQLite WAL 单写者账本 + `RunawayStreamWatch` 文本/思考复读熔断消毒 + Undo 保留上下文并注入单次 `<workspace-restore-notice>` + 跨运行时零 LLM `<conversation-handoff>`。 | Undo 保留会话并写恢复通知 + 零 LLM `<conversation-handoff>` + `CodexServerPool` 与额度重置自动续跑。 | 跨进程会话租约与活性看门狗解耦（`DurableTurnLease` + `TurnLivenessWatchdog`）+ 压缩水位围栏 + 中断副作用证据保留。 | 吸收 `ohmygame` 跨引擎 `<conversation-handoff>` / Undo 防幻觉通知，以及 `hermes` 流式复读消毒与活性看门狗思想。 |
| **8. 技能体系与经验沉淀** | 高密度原创垂类技能（`<= 60` 字符索引 + 标准章节 + 工具名 CI 校验）+ `Auxiliary` 同供应商优先小模型分流 + `SkillsGuard` 扫描与用户确认的 `storagePath/learned-skills` 沉淀。 | 25+ 成熟垂类技能包（位于外部插件商店），无自进化沉淀。 | 60 字符索引硬门禁 + `Skill Curator`（只归档不删除、`pinned` 豁免）+ `SkillsGuard` 静态威胁扫描。 | 技能内容原创净室编写，治理闭环吸收 `hermes` 的归档策展 + 游戏专属投毒扫描规则 + 人工确认门禁。 |

---

## 三、三模深潜新挖掘的 10 项高价值机制（初版报告遗漏项）

1. **零模型开销的截图黑屏/纯色空白帧像素方差预检（`analyzePngBlankFrame`）**：均匀抽样最多 `10,000` 个像素计算 `opaqueRatio` 与 `luminanceVariance`（`< 0.01` 或 `< 1.0` 立即标记 `likelyBlank: true`），0ms 捕获 WebGL 未就绪或摄像机偏离黑屏。
2. **零 LLM 成本、防标签闭合逃逸的跨运行时交接摘要（`<conversation-handoff>`）**：同一会话在 `Pi` 与 Claude/Codex/OpenCode 间切换时，确定性提取最近轮次、已改文件与**末尾未消解工具报错**，消除跨引擎失忆。
3. **Undo 不抹除对话历史 + 单次用户层 `<workspace-restore-notice>`**：回退磁盘与热会话缓存的同时保留对话上下文，在下一轮用户消息尾部注入带 `projectCommitSeq` 的恢复提醒，兼顾上下文连贯与防幻觉。
4. **提示词面字节稳定 CI 快照门禁（`test/prompt-surface.test.ts`）**：机器级锁死“工程类型 × 信任状态”的系统提示词与 `tools[]` 列表，任何破坏缓存前缀的改动立即在单测阶段显形。
5. **PTC 宿主侧“吞错显影器”（`tool_errors_since`）与 Node `--permission` 进程级沙箱**：宿主独立记录脚本内每一次工具调用成败，脚本退出时强制附上内部失败调用明细，杜绝模型脚本 `try/catch` 吞错谎报成功；同时用 `--permission` 子进程彻底封死 `node:vm` 原型链逃逸。
6. **`GameTuning` 并发拖动 `moved` 保护队列与 `candidate:*` 草稿隔离**：异步写盘期间用户继续拖动滑块的新值存入 `moved` 队列不被旧落盘覆盖；后台验证预览绝不读取未保存草稿，保证验证回执 100% 可复现。
7. **`SpillManager` 对 `read` 类工具豁免**：仅对命令输出、构建日志与外部 MCP 大负载执行落盘溢出，避免常规代码读取被迫二次调用。
8. **CAS 单遍流式先查重后落盘（零双写放大）**：`ImmutableCasStore.storeFile` 先单遍流式算 SHA-256 探测桶内对象是否已存在，命中时零临时文件写入直接返回。
9. **延迟工具桥 `tool_call(calls[])` 批量派发、禁外部 `$ref` 与底层权限二次裁决**：盲调缺参直接回显目标工具 Schema 省一轮往返，拒绝外部 `$ref` 防 SSRF，并在执行前按真实底层工具重验 `Plan`/信任权限。
10. **辅助模型 `Auxiliary` 同供应商优先路由**：默认仅在同一已授权供应商内自动匹配轻量 Flash/Haiku/Mini 模型，杜绝未经显式开启的跨供应商上下文与截图外发。

---

## 四、核心能力五维落地追踪矩阵（规范 vs 入口 vs 验收状态）

| 能力模块 | 实现位置 | 正式产品入口 | 失效/阻断条件 | 权威验收回执 / 证据 | 实测状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **未信任受限模式 & 凭据保险箱** | `src/daemon/workspace/projects.ts` · `src/desktop/daemon-supervisor.ts` | `submitPrompt` · `/projects/:id/trust-scan` · 全部预览/云管线路由 | `!project.trustedAt` 拦截一切写回合、CLI、Godot 与脚本；`noExtensions: true` 阻断扩展自发现 | `test/phase0-harness-hardening.test.ts` | **已接线通过（Phase 0 `7e5d03b`）** |
| **SQLite 单写者账本 & NTFS 三级物化 & 四步合回/Undo** | `src/daemon/infra/sqlite-ledger*.ts` · `safe-fs.ts` · `src/daemon/harness/*` · `MeowaSafeSwap.cs` | `ConversationService.submitPrompt` · `godot_scene_txn` · `/projects/:id/harness/*` | 外部句柄占用报 `SWAP_CONTENTION`；未连桥 Godot 报 `EXTERNAL_EDITOR_UNBRIDGED`；后继修订报 `SUCCESSOR_REVISION_EXISTS` | `VerificationReceipt` + `project_revisions` + `test/phase1-transactional-loop.test.ts` | **已接线通过（Phase 1 `6521445`）** |
| **字节稳定 Prompt Cache、15m 热会话、滞回图像淘汰 & 流式复读熔断** | `src/daemon/harness/multimodal-context-engine.ts` · `conversation-service.ts` · `mcp-hub.ts` | `ConversationService.submitPrompt` · `recall_image` · `meowa_read_spilled_output` | `Plan` 模式下双入口（`pi.on("tool_call")` + `MeowaMcpHub`）阻断一切写/命令工具；超 `32MiB` 受保护图本地快败；复读超阈值立即 `abort` 消毒 | `test/prompt-surface.test.ts` + `test/phase1_5-prompt-cache-and-guards.test.ts` | **Phase 1.5 实装验收** |
| **Game Context Graph、双引擎 `GameTuning`、Offscreen Web、PTC & 20 任务 Eval** | `src/daemon/harness/game-context-graph.ts` · `game-tuning-service.ts` · `game-ptc-runtime.ts` · `game-eval-suite.ts` | `/projects/:id/harness/context-graph` · `/tuning` · `LivePreviewPanel` 调参抽屉 · `run_game_script` · `tool_search` | `candidate:*` 预览拒收调参草稿；PTC `--permission` 子进程越权访问即刻拒绝并回显 `tool_errors_since` | `test/phase2-context-ptc-eval.test.ts`（含逃逸红队与 20 标准任务回放） | **Phase 2 实装验收** |
| **五工种有界自治流水线、`fencingToken` 租约 & `SkillsGuard` 技能策展** | `src/daemon/harness/role-pipeline-orchestrator.ts` · `skills-guard-curator.ts` | `/projects/:id/harness/pipelines` · `/learned-skills` · MCP 流水线工具 | 角色越权工具调用阻断；过期 `fencingToken` 拒签提交；`SkillsGuard` 命中高危规则或未确认 diff 拒绝激活 | `GameRoleHandoffPacket` + `test/phase3-role-pipeline.test.ts` | **Phase 3 实装验收** |
