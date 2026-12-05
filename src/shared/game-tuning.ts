// 双引擎实时游戏手感热调参（GameTuning）跨进程共享契约
// 严格遵循：仅允许 number / boolean 有限标量、上限 256KiB / 100 项 / 标签 <= 80 字符、且候选验证预览严禁读取未保存草稿

export const GAME_TUNING_LIMITS = {
  maxFileBytes: 256 * 1024,
  maxParameters: 100,
  maxLabelLength: 80,
} as const;

export type GameTuningParameterSpec =
  | {
      readonly id: string;
      readonly label: string;
      readonly type: "number";
      readonly value: number;
      readonly min: number;
      readonly max: number;
      readonly step?: number;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly type: "boolean";
      readonly value: boolean;
    };

export interface GameTuningDocument {
  readonly schemaVersion: 1;
  readonly parameters: readonly GameTuningParameterSpec[];
}

export interface GameTuningStateView {
  readonly relativePath: string;
  readonly existsOnDisk: boolean;
  readonly parameters: readonly GameTuningParameterSpec[];
  /** 当前内存中尚未保存落盘的滑块草稿值（仅对 main 主预览生效，严禁流入 candidate:* 验证作用域） */
  readonly unsavedDraftValues: Readonly<Record<string, number | boolean>>;
  readonly hasDirtyDraft: boolean;
}
