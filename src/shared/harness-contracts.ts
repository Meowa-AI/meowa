// 游戏开发专属 Harness 核心共享契约（覆盖 Phase 1 事务隔离闭环、Phase 2 上下文图/确定性试玩 Eval 与 Phase 3 多工种流水线）

import { toPosixRelativePath } from "./project-layout.js";

/**
 * 单一排除规则源（100% 对齐 AGENTS.md 红线与 project-layout.ts）：
 * 候选基线物化、工程修订快照、验证输入清单、受保护路径终核、正向合回与 Undo 写集枚举统一调用此规则。
 */
export const UNIFIED_EXCLUDED_PREFIXES = [
  ".meowa/local/",
  ".meowa/raw/",
  "node_modules/",
  ".godot/",
  "dist/",
  "out/",
  "build/",
  ".next/",
  ".turbo/",
  ".cache/",
  "release/",
] as const;

/** 判断工程相对路径是否属于统一排除集合（覆盖根级与嵌套子工程的 .godot / node_modules / .git） */
export function isUnifiedHarnessExcluded(relativePath: string): boolean {
  const clean = toPosixRelativePath(relativePath).replace(/\/+$/u, "");
  if (!clean || clean === ".") return false;

  for (const prefix of UNIFIED_EXCLUDED_PREFIXES) {
    const trimmedPrefix = prefix.slice(0, -1);
    if (clean === trimmedPrefix || clean.startsWith(prefix)) {
      return true;
    }
  }

  const segments = clean.split("/");
  for (const seg of segments) {
    if (
      seg === ".git" ||
      seg === ".godot" ||
      seg === "node_modules" ||
      seg === "__pycache__" ||
      seg === ".DS_Store" ||
      seg === "Thumbs.db"
    ) {
      return true;
    }
  }
  return false;
}

/** 判断相对路径是否属于必须经过权威序列化与代次账本核验的 Godot 受保护文件 */
export function isProtectedGodotAssetPath(relativePath: string): boolean {
  const clean = toPosixRelativePath(relativePath).toLowerCase();
  if (isUnifiedHarnessExcluded(clean)) return false;
  const base = clean.split("/").pop() ?? "";
  return (
    base === "project.godot" ||
    base === "export_presets.cfg" ||
    clean.endsWith(".tscn") ||
    clean.endsWith(".tres") ||
    clean.endsWith(".import") ||
    clean.endsWith(".uid")
  );
}

/** 权威产品级 Turn 状态机枚举 */
export type GameTurnLifecycleState =
  | "accepted"
  | "planning"
  | "staging"
  | "importing_or_building"
  | "verifying"
  | "committing"
  | "committed"
  | "waiting"
  | "cancelled"
  | "failed"
  | "outcome_unknown"
  | "conflict"
  | "rolled_back";

/** 工程全局单调修订来源分类 */
export type CommitSourceKind =
  | "ai_turn"
  | "workshop_save"
  | "manual_sync"
  | "cloud_materialize"
  | "library_materialize"
  | "engine_sync";

/** 主工作区置换完成后的同步证明等级 */
export type MainSyncState = "synced_quiescent" | "synced_observed";

/** 可恢复四步 Undo Saga 阶段状态 */
export type UndoSagaStage =
  | "clients_suspended"
  | "disk_restored"
  | "session_rewound"
  | "engine_synced"
  | "engine_sync_pending";

/** 双作用域预览隔离键（区分用户右侧主预览与候选回合验证沙箱预览） */
export type WorkspacePreviewScope = "main" | `candidate:${string}`;

/** 快照与验证清单中的文件三态描述 */
export type HarnessEntryState =
  | { readonly kind: "absent" }
  | {
      readonly kind: "present";
      readonly sha256: string;
      readonly size: number;
      readonly mode?: number;
    }
  | { readonly kind: "legacy_uncaptured"; readonly observedSize: number };

/** 受保护引擎文件在本回合账本内的单调代次头（基线代次固定为 0，删除保留墓碑 g + 1） */
export interface ProtectedAuthorizedHead {
  readonly generation: number;
  readonly image: "absent" | string;
}

/** 单条验证断言评估记录 */
export interface VerificationAssertionRecord {
  readonly id: string;
  readonly passed: boolean;
  readonly actualValue: unknown;
  readonly detail: string;
}

/** 绑定不可变 CAS 冻结树的权威验证回执（缺有效回执严禁进入主工作区合回阶段） */
export interface VerificationReceipt {
  readonly receiptId: string;
  readonly runId: string;
  readonly projectId: string;
  /** 覆盖全量受验文件树、受保护路径 {path, generation, image} 排序清单及 depsTreeDigest 的总摘要 */
  readonly candidateTreeDigest: string;
  /** 受保护路径并集代次清单摘要 */
  readonly protectedHeadsDigest: string;
  readonly verifiedAt: string;
  readonly verificationInputManifest: Readonly<Record<string, HarnessEntryState>>;
  readonly depsTreeDigest?: string;
  readonly mainBaseRevision: number;
  readonly executorKind:
    | "godot_headless_locked_fps"
    | "electron_offscreen_sandboxed"
    | "integrity_static_gate";
  readonly sessionEpoch: string;
  readonly seed: number;
  readonly stepsRequested: number;
  readonly stepsVerified: number;
  readonly assertions: readonly VerificationAssertionRecord[];
  readonly evidenceRefs: readonly string[];
}

/** 全局单调 projectCommitSeq 工程修订记录 */
export interface ProjectRevisionRecord {
  readonly projectCommitSeq: number;
  readonly projectId: string;
  readonly parentProjectRevision: number;
  readonly commitSourceKind: CommitSourceKind;
  readonly ownerConversationId?: string;
  readonly runId?: string;
  readonly treeCasSha256: string;
  readonly depsTreeDigest?: string;
  readonly mainSyncState: MainSyncState;
  readonly createdAt: string;
}

/** 阶段 0 全客户端脏状态协商与写挂起确认回执 */
export interface ClientDirtySuspendAck {
  readonly clientId: string;
  readonly clientKind: "canvas" | "workshop" | "godot_bridge";
  readonly observedCommitSeq: number;
  readonly dirty: boolean;
  readonly suspended: boolean;
  readonly dirtyPaths?: readonly string[];
  readonly detail?: string;
}

/** 完备 Godot 4.6 权威场景事务操作联合类型（禁止调用 str_to_var） */
export type GodotAuthoritativeSceneOp =
  | {
      readonly op: "add_node";
      readonly parent_path?: string;
      readonly node_name: string;
      readonly node_type: string;
      readonly properties?: Readonly<Record<string, string | number | boolean>>;
    }
  | {
      readonly op: "create_inherited_scene";
      readonly base_scene_path: string;
      readonly root_name?: string;
    }
  | {
      readonly op: "remove_node";
      readonly node_path: string;
    }
  | {
      readonly op: "delete_scene_file";
    }
  | {
      readonly op: "rename_or_move_resource";
      readonly target_path: string;
    }
  | {
      readonly op: "reparent_node";
      readonly node_path: string;
      readonly new_parent_path: string;
    }
  | {
      readonly op: "set_property";
      readonly node_path: string;
      readonly property: string;
      readonly value: string | number | boolean;
    }
  | {
      readonly op: "attach_script";
      readonly node_path: string;
      readonly script_path: string;
    }
  | {
      readonly op: "instance_scene";
      readonly parent_path?: string;
      readonly node_name: string;
      readonly child_scene_path: string;
    }
  | {
      readonly op: "upsert_sub_resource";
      readonly sub_id: string;
      readonly resource_type: string;
      readonly properties?: Readonly<Record<string, string | number | boolean>>;
    }
  | {
      readonly op: "remove_sub_resource";
      readonly sub_id: string;
    }
  | {
      readonly op: "connect_signal";
      readonly signal_name: string;
      readonly from_path: string;
      readonly to_path: string;
      readonly method_name: string;
    }
  | {
      readonly op: "disconnect_signal";
      readonly signal_name: string;
      readonly from_path: string;
      readonly to_path: string;
      readonly method_name: string;
    };

/** Phase 3 有界五工种自治流水线角色定义 */
export type GamePipelineRoleId =
  | "designer"
  | "asset_smith"
  | "scene_assembler"
  | "gameplay_coder"
  | "qa_playtester";

/** Phase 3 跨工种结构化交接契约（Handoff Artifact） */
export interface GameRoleHandoffPacket {
  readonly packetId: string;
  readonly pipelineRunId: string;
  readonly fromRole: GamePipelineRoleId;
  readonly toRole: GamePipelineRoleId;
  readonly baseCommitSeq: number;
  readonly summary: string;
  readonly touchedPaths: readonly string[];
  readonly acceptanceCriteria: readonly string[];
  readonly verificationReceiptId?: string;
  readonly tokenSpent: number;
  readonly createdAt: string;
}

/** 带单调 fencingToken 的场景/资源/数值表细粒度租约锁 */
export interface ResourceFencingLease {
  readonly resourceKey: string;
  readonly projectId: string;
  readonly holderRunId: string;
  readonly role: GamePipelineRoleId;
  readonly fencingToken: number;
  readonly expiresEpochMs: number;
}

/** 跨前后端共享的游戏上下文血缘图谱节点与边视图 */
export type GameGraphNodeKind =
  | "gdd_doc"
  | "data_table"
  | "tuning_config"
  | "godot_scene"
  | "godot_script"
  | "web_module"
  | "game_asset";

export interface GameContextGraphNodeView {
  readonly id: string;
  readonly kind: GameGraphNodeKind;
  readonly relativePath: string;
  readonly title: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface GameContextGraphEdgeView {
  readonly from: string;
  readonly to: string;
  readonly relation: string;
  readonly detail?: string;
}

export interface GameContextGraphDiagnosticView {
  readonly severity: "warning" | "error";
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly message: string;
}

export interface GameContextGraphView {
  readonly generatedAt?: string;
  readonly nodes?: readonly GameContextGraphNodeView[];
  readonly edges?: readonly GameContextGraphEdgeView[];
  readonly matchedNodes?: readonly GameContextGraphNodeView[];
  readonly upstreamEdges?: readonly GameContextGraphEdgeView[];
  readonly downstreamEdges?: readonly GameContextGraphEdgeView[];
  readonly diagnostics: readonly GameContextGraphDiagnosticView[];
}

/** 跨前后端共享的项目级自进化技能与安全扫描视图 */
export interface SkillScanFindingView {
  readonly ruleId: string;
  readonly category: string;
  readonly severity: "caution" | "dangerous";
  readonly detail: string;
}

export interface SkillSecurityScanView {
  readonly scannerVersion: string;
  readonly contentSha256: string;
  readonly verdict: "safe" | "caution" | "dangerous";
  readonly blocked: boolean;
  readonly findings: readonly SkillScanFindingView[];
}

export interface LearnedSkillView {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly origin: "agent" | "user";
  readonly pinned: boolean;
  readonly usageCount: number;
  readonly contentSha256: string;
  readonly scannerVersion: string;
  readonly scanVerdict: "safe" | "caution" | "dangerous";
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastUsedAt: string | null;
  readonly archivedAt: string | null;
}

/** 跨前后端共享的五工种流水线运行视图 */
export interface PipelineStageView {
  readonly role: GamePipelineRoleId;
  readonly status: "completed" | "failed" | "rolled_back" | "circuit_broken";
  readonly attempts: number;
  readonly startCommitSeq: number;
  readonly committedSeq: number;
  readonly tokensSpent: number;
  readonly cloudCreditsSpent: number;
  readonly touchedPaths: readonly string[];
  readonly handoffPacket?: GameRoleHandoffPacket;
  readonly error?: string;
}

export interface PipelineRunView {
  readonly pipelineRunId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly goal: string;
  readonly status: "running" | "completed" | "failed" | "circuit_broken" | "rolled_back";
  readonly initialBaseCommitSeq: number;
  readonly latestCommitSeq: number;
  readonly totalTokensSpent: number;
  readonly totalCloudCreditsSpent: number;
  readonly breakerReason?: string;
  readonly stages: readonly PipelineStageView[];
  readonly handoffPackets: readonly GameRoleHandoffPacket[];
  readonly createdAt: string;
  readonly updatedAt: string;
}
