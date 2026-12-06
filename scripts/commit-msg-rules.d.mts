// commit-msg-rules.mjs 的类型声明，供 TypeScript 测试在严格模式下导入
export declare const COMMIT_TYPES: Readonly<Record<string, string>>;
export declare const COMMIT_SCOPES: readonly string[];
export declare const MAX_HEADER_LENGTH: number;

/** 清理注释行与剪刀线后的提交信息行 */
export declare function normalizeCommitMessage(raw: string): string[];

/** 校验结果：exempt 表示合并 / 回滚 / autosquash 等免检提交 */
export declare function validateCommitMessage(raw: string): {
  ok: boolean;
  exempt: boolean;
  errors: string[];
};
