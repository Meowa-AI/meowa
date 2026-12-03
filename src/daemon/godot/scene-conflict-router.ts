// 双通道场景修改防冲突路由器
// 当外部 Godot 编辑器已连接且打开了目标 .tscn 时走内存 UndoRedo 通道，否则安全原子写入磁盘
import type { SceneMutationRoute } from "../../shared/godot.js";

/** 外部 Godot 编辑器桥接会话状态快照 */
export interface ExternalGodotBridgeSession {
  readonly connected: boolean;
  readonly openScenePaths: readonly string[];
}

/** 决定指定 .tscn 场景的修改路由通道，防止外部 Godot Ctrl+S 覆盖冲掉 AI 修改 */
export function resolveSceneMutationRoute(
  targetResScenePath: string,
  session: ExternalGodotBridgeSession,
): SceneMutationRoute {
  if (session.connected && session.openScenePaths.includes(targetResScenePath)) {
    return "plugin-memory-undoredo";
  }
  return "disk-tscn-direct";
}
