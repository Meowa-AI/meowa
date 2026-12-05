# Meowa 游戏开发专属 Harness 架构演进与安全规范（Game-Dev Native Harness Spec）

> **目标仓库**：`D:\develop\meowa`  
> **版本状态**：v1.0 定稿（基于 `meowa`、`meowa-desktop-app`、`deepseek-harness` 三仓源码级深度审查与三方九轮交叉收敛定稿）  
> **关联文档**：[architecture-plan.md](./architecture-plan.md) · [architecture-review-report.md](./architecture-review-report.md)

---

## 1. 架构演进背景与三仓横向取舍

1. **`meowa` 轻量化底座定调**：坚定保留「Electron 桌面宿主 + 预编译 `<20KB` C# `meowa-win32-host.exe` 双 HWND 视口 + 纯 TS/Node Fastify 本地守护进程 + React 19 工作台 + Godot 4.6 / Web 双引擎」的纯净跨平台拓扑（零原生 C++ `sharp`、零 Rust `cargo` 编译链）。
2. **对 `meowa-desktop-app` 的定点吸收**：绝不回退重型 `Effect-TS` 单体；定点吸收其 `EventSink` 单事务原子提交（`commandId` 幂等、事件、投影、`receipt`、`outbox`）、非终态回合启动对账恢复、Provider 能力矩阵与候选隔离合回语义。
3. **对 `deepseek-harness` 的核心吸收**：吸收 **Durable-First 控制回路**（先落盘确认意图再执行外部副作用，中断重启严格区分 `TOOL_NOT_STARTED` 与 `TOOL_OUTCOME_UNKNOWN`）、**四层多模态上下文工程**（工具超限 `Spill`、首尾裁剪 `Pruner`、历史试玩帧卸载 `PlaytestImageOffloader`、80% 阈值压缩与钉住三要素）、**`repeat-tool-reminder` 循环熔断**、**Fail-Closed 安全写根边界**，以及中期 **Game PTC (`run_game_script`)** 与确定性 **Game Harness Eval Suite**。

---

## 2. 七大核心架构与强制性工程规范

### 2.1 双层控制回路与工程外候选工作区（Out-of-Tree Candidate Workspace）

1. **权威产品级 Turn 状态机**：
   - 正向主路径：`accepted -> planning -> staging -> importing_or_building -> verifying -> committing -> committed`（附带可观测标注如 `committed_with_oob_capture`）。
   - 非终态与异常分支：`waiting | cancelled | failed | outcome_unknown | conflict | rolled_back`。
   - **同步入场锁与预写铁律**：首次异步 I/O 前同步登记会话活跃占位锁；任何状态跃迁与外部副作用意图先经持久事务确认落盘后再对外执行；收到 `cancel` 后已发出的外部副作用仍须完成状态对账方可结案。
2. **统一工程外候选工作区与 `1 GiB` 非块克隆卷拷贝预警阈值**：
   - 无论 Git 或非 Git 游戏工程，所有写回合均在工程目录之外建立候选根：`<meowaLocalDataDir>/candidates/<projectId>/<runId>/`。
   - **单一排除规则源（`UNIFIED_EXCLUDED_PREFIXES`）**：候选基线、工程修订快照、Shadow Git、`verificationInputManifest`、受保护路径终核、正向合回与 Undo 写集枚举统一排除 `.meowa/local/**`、`.meowa/raw/**`、`node_modules/**` 与 `.godot/**`（确保 `.meowa/raw/` 原始候选大素材绝不入库、绝不被合回或 Undo 改写/误删）。
   - **块克隆探针与零硬链接穿透**：运行时探针检测目标卷是否支持内核块克隆（macOS APFS `clonefile`、Linux btrfs/XFS `FICLONE`、Windows ReFS/Dev Drive `FSCTL_DUPLICATE_EXTENTS_TO_FILE`）；不支持时（如标准 Windows NTFS）一律执行完整独立字节拷贝，当预计拷贝体积超过 **`1 GiB`（`DEFAULT_CANDIDATE_COPY_WARN_BYTES = 1073741824`）** 时向前端发出空间占用提示；**严禁将任何 CAS blob 或主工作区文件以硬链接（`fs.link`）或符号链接暴露进 `candidateRoot` 或主工作区**。
   - **Shadow Git 安全参数锁死**：内部辅助 Shadow Git 调用强制携带 `GIT_CONFIG_NOSYSTEM=1 git -c core.autocrlf=false -c core.fsmonitor=false -c core.hooksPath=<emptyDir> -c protocol.file.allow=never -c filter.lfs.smudge= -c filter.lfs.process=`，严禁读取用户工程 `.git/config` 中的可执行钩子或过滤器。
3. **冻结前受控依赖装配与不可变 `depsTreeDigest` 成对切换（Web 游戏 `node_modules`）**：
   - 对已通过 `trustedAt` 的 Web 工程，在 `importing_or_building` 阶段（严格位于候选冻结与 `verifying` 之前）完成 `candidateRoot/node_modules` 就绪：锁文件未变时从 `<meowaLocalDataDir>/deps-cache/<projectId>/<lockHash>` 经块克隆或独立副本物化；锁文件变更时在沙箱内执行包安装（默认 `--ignore-scripts`）。
   - 冻结时计算不可变 `depsTreeDigest` 绑定至验证回执（验证期强制只读，构建缓存重定向至 `<ephemeralVerifyTempDir>/vite-cache`）；主工作区合回与 Undo 从不可变缓存同卷暂存执行可恢复目录切换（**严禁在主区重跑包管理器**），确保锁文件与 `node_modules` 成对落定、成对回退。
4. **全后代进程写边界与专属 `driver-state` 隔离**：
   - 所有执行候选工程代码的进程及其全部后代均置于宿主强制的 OS 写权限边界内，并为每个 `(projectId, driverKind)` 分配专属 `<meowaLocalDataDir>/driver-state/<projectId>/<driverKind>/`（重定向 `CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`npm_config_cache`、Godot 用户目录），其配置与 hooks 子目录由 Daemon 生成并锁定只读，凭据经内存/管道瞬时注入不落明文。
   - 进入 `verifying` 阶段后，整个 `candidateRoot`（含 `node_modules`）对验证器及后代强制只读。

### 2.2 Godot 引擎权威序列化层、纯净 Worker 与进程外独立签章

1. **职责边界**：`tscn-parser.ts` 仅承担纯只读解析与结构校验；`.godot/**` 不进逐文件回执链。
2. **带单调代次的 `authorizedHead = { generation, image }` 与冻结并集终核**：
   - 回合账本为每条受保护路径（`*.tscn`、`*.tres`、`*.import`、`*.uid`、`project.godot`、`export_presets.cfg`）维护本回合单调代次头 `{ generation: number, image: "absent" | sha256 }`（基线初始代次为 `0`，删除保留墓碑 `g + 1`，重命名同时推进双端代次，新资产导入须经受控 `godot_import_scan` 命令推进代次）。
   - 全部候选写者退出并封存 CAS 后、签发验证回执前，Daemon 对**基线、回合账本、冻结 CAS 树**（按单一排除规则过滤）中的全部受保护路径取并集，逐项核对冻结树最终 `image` 与 `authorizedHead.image` 严格一致（未触碰路径须满足 `generation === 0` 且与基线一致），并将排序后的 `{ path, generation, image }` 清单摘要绑定进 `candidateTreeDigest`；失配立即停止签发回执并在改盘前返回 `conflict`。
3. **Daemon 进程外独占签章与纯净 `--headless --editor` Worker**：
   - 签章权严格保留在 Daemon 受控进程内；纯净序列化 Worker 在独立配置视图运行 `godot --headless --editor`，挂载宿主固定只读桥接组件，强制屏蔽候选工程内的 `*.gdextension` 与第三方 `EditorPlugin`/`@tool` 脚本（断言 `Engine.is_editor_hint() == true` 且 `(scr == null or scr.is_tool() or not scr.instance_has(node))`，严禁使用 `--headless --script` 或 `str_to_var()`）。
   - Daemon 签发回执前独立比对输入输出字节与授权 `ops[]` 的结构差异约束，无法无损往返的扩展节点一律 Fail-Closed 拒绝签发。

### 2.3 专用 Worker 线程 `node:sqlite` WAL + 分块流式 CAS

1. **非阻塞单写者数据库线程**：内置 `node:sqlite` (`DatabaseSync`) 运行在专用 `node:worker_threads` 线程；关键持久事务在 **`BEGIN IMMEDIATE` 开启前（事务外）**切换 `PRAGMA synchronous = FULL`，提交确认后再执行外部副作用，随后切回 `NORMAL`；单列绑定 `<= 32 KiB`。
2. **分块流式 CAS 与三态快照条目**：
   - 分块流式 SHA-256 读写彻底解除 `32MiB` 单文件体积上限，CAS 对象同卷写临时文件、核验哈希、执行文件 `fsync` 与父目录持久屏障后再入库引用。
   - 快照条目显式区分三态：`absent | present(sha256, size, mode) | legacy_uncaptured`——**仅确证 `absent` 允许在回滚时删除目标磁盘文件**，历史遗留未捕获大资产标记为 `legacy_uncaptured` 绝不静默误删。
   - Cloud V2 计费任务发送前先落盘持久 `outbox` 意图，丢失 `jobId` 且无法反查时置 `OUTCOME_UNKNOWN` 严禁自动重发计费请求。

### 2.4 全局单调 `projectCommitSeq`、可组合单步句柄置换与四步 Undo

1. **全来源单调 `projectCommitSeq`**：统一登记 `ai_turn | workshop_save | manual_sync | cloud_materialize | engine_sync`；单会话 Undo 遇到任何非本回退集合的后继修订立即返回 `conflict`。
2. **阶段 0 全客户端脏状态协商（`clients_suspended`）**：首次主工作区改盘前，`WorkspaceWriteCoordinator` 在 `ProjectLease` 下建立 `.meowa/local/commit-barrier.lock`，核验零存活沙箱进程，向所有打开的受影响 `InfiniteCanvas` 实例、全部子工坊及外部已连桥 Godot 实例收集绑定当前 `projectCommitSeq` 的 `dirty/suspend ACK`（存在脏草稿、缺失 ACK 或检测到未连桥外部 Godot 进程立即停在改盘前）。
3. **两级安全文件系统边界与单步原子置换协议（正向合回 & Undo 共用）**：
   - **第一级（沙箱候选写者）**：三大平台强制内核级持续路径包含；主工作区在全部候选写者退出后才可进入合回。
   - **第二级（主工作区同 UID 协同）**：
     - **Windows**：祖先目录保护句柄**不申请 `DELETE` 访问权**，以 `FILE_SHARE_READ | FILE_SHARE_WRITE`（排除 `FILE_SHARE_DELETE`）持有；已有目标覆盖/删除直接复用排空阶段打开的**同一个排他句柄**（`DELETE | GENERIC_READ | SYNCHRONIZE`、`dwShareMode = FILE_SHARE_READ`、`FILE_FLAG_OPEN_REPARSE_POINT`，严禁混用自锁冲突的 `ReplaceFileW`）流式核验 `expectedPreImage` 后调用 `SetFileInformationByHandle(FileRenameInfoEx)`（不设 `REPLACE_IF_EXISTS`）移入同卷备份路径并持续持有；暂存新文件同样持 `DELETE | GENERIC_READ | SYNCHRONIZE`（`FILE_SHARE_READ`）经 `FileRenameInfoEx` 排他移入目标路径并持续持有至终态。
     - **Linux / macOS（POSIX）**：显式采用基于 `dirfd` `(st_dev, st_ino)` 的**“目录对象身份”契约**；Linux 尝试 `F_SETLEASE(F_RDLCK)` 配合 `renameat2(RENAME_NOREPLACE / RENAME_EXCHANGE)`；macOS 经 `proc_pidinfo(PROC_PIDLISTFDS)` 核验无外部可写 fd 后使用 `renameatx_np(RENAME_EXCL / RENAME_SWAP)` 核验换出备份前像，失配则采入 `out_of_band_capture` CAS 并安全补偿转 `conflict`。
4. **`T_post` 四项完整终审复核（推进 `committed` / `disk_restored` 前必过）**：
   1. **本批写集后像与目标方向 `depsTreeDigest` 复核**（新建/覆盖核对普通文件 `nlink === 1` 与 SHA-256，删除核对 `absent`，重命名核对双端，依赖树核对 `afterDepsDigest` / `beforeDepsDigest`）；
   2. **被置换备份前像二次哈希复核**；
   3. **非写集受验输入与目录成员复核**；
   4. **外部 Godot 二次枚举与 POSIX `(st_dev, st_ino)` / `F_GETPATH` 目录链复核**。
   - 任一不符严禁发布成功终态，保留现场及具名备份转入 `conflict`；随后推进会话分支回退（`session_rewound`）与引擎同步（在线 `ImportBarrier` 重载为 `engine_synced`，离线标 `engine_sync_pending`）。

### 2.5 双作用域预览隔离、三分支 `ImportBarrier` 与多模态上下文工程

1. **双作用域预览键**：`(projectId, workspaceScope: "main" | "candidate:<runId>")` 物理隔离用户主预览与候选自动试玩。
2. **三分支 Godot `ImportBarrier`**：`fs.scan()` + 让出 2 帧轮询 `not fs.is_scanning()` 后分三路验收：① 烘焙资源核验 `.import` 与非空 `.godot/imported/*`；② `importer="keep"` 直通资源（派生 `data/*.csv` 自动伴生 `.csv.import`）接受零 `.godot/imported/*` 产物；③ 原生 `.gd/.gdshader/.tscn/.tres` 核验加载与 `*.uid` 一致；试玩启用 `--fixed-fps 60` + 固定种子，断言前强制校验节点唯一存在与属性存在（根除 `undefined != expected` 假阳性）。
3. **沙箱化 Electron Offscreen Web Runner**：独立无持久化 partition 隐藏窗口（`offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false`）执行真实交互与 `capturePage()` 截屏；无真实浏览器连接时禁止对交互式步骤返回假通过。
4. **动态技能装配与多模态上下文管线**：不向用户工程根强写生成的 `AGENTS.md`/`CLAUDE.md`；内置 `Pi` 实装 `>4 KiB` `Spill`、`PlaytestImageOffloader` 与 80% 压缩钉住三要素。

### 2.6 安全、全链路 `safeStorage` 凭据 Broker 与进程树监管

1. **`trustedAt` 未信任受限模式**：独立持久化 `trustedAt`（旧 `engagedAt` 不再赋予外部工程执行信任）；`untrusted` 状态硬性拦截非 `Plan` 对话、外部 CLI、全部 Godot 进程启动及包管理器脚本，保证未信任审阅期**零工作区写盘、零不可信代码执行**。
2. **主进程 `safeStorage` 凭据 Broker**：统一接管 ① `pi-agent/auth.json` 内置服务商密钥、② `model-preferences.json` 自定义网关 `apiKey`、③ `pkce-auth.ts` Cloud V2 令牌、④ `mcp-hub.ts` 外部 MCP 凭据四条读写链；启动时自动执行“写入加密保险箱 → 回读校验 → 擦除磁盘旧明文”迁移，确保磁盘零明文密钥复现。
3. **本机回环护栏与进程树清理**：移除 `/api/v2/game-auth/guest-ticket` 与 `/v1/games/*` 的通配 `ACAO: *`，增加票据限流与 `merge-guest` 源游客身份校验；`preview-proxy` 严格校验入站回环 `Host` 防 DNS 重绑定；子进程经 `ProcessSupervisor` 纳入进程树/Job Object 统一回收。

---

## 3. 四阶段交付里程碑与放行硬门禁

| 阶段 | 核心目标 | 放行硬门禁 |
| :--- | :--- | :--- |
| **Phase 0** | 止血、防假通过与安全封堵 | 未信任工程零写盘零代码执行；无浏览器/缺节点属性零误报通过；`>32MiB` 大资产与失败回合快照零误删零漏拍；四条凭据链全进 `safeStorage` Broker 且磁盘零明文复现；修复 Spine 贴图覆写、CSV `.import`、`SKILL.md` 工具名与进程树清理。 |
| **Phase 1** | 单写者可恢复事务闭环 | 落地 SQLite Worker、工程外 `candidateRoot`（`1 GiB` 拷贝预警）、成对 `depsTreeDigest`、双轨预览键、纯净 `--headless --editor` Worker + Daemon 进程外签章 + `authorizedHead` 并集终核、可组合单步句柄置换与 `T_post` 四项复核的四步合回/Undo，通过九大故障注入矩阵。 |
| **Phase 2** | Game Context Graph 与确定性 Eval | 落地跨文档/配表/场景图的 `Game Context Graph`、Electron Offscreen Web Runner、`--fixed-fps 60` 锁帧探针、`PlaytestImageOffloader`、Game PTC（`run_game_script`）与 20 任务 **Game Harness Eval Suite**。 |
| **Phase 3** | 五工种有界自治流水线 | 开放策划 → 资产 → 关卡装配 → 玩法程序 → 试玩质检 5 角色有界流水线、结构化 Handoff 契约与带 fencing token 的场景/配表租约锁。 |
