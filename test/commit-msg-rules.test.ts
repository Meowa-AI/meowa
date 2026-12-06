// 提交信息规范校验规则的单元测试：保证 commit-msg 钩子的放行 / 拦截行为稳定
import { describe, expect, it } from "vitest";
import { normalizeCommitMessage, validateCommitMessage } from "../scripts/commit-msg-rules.mjs";

describe("validateCommitMessage", () => {
  it("放行标准格式的提交（含多 scope、破坏性标记与正文）", () => {
    expect(validateCommitMessage("fix(godot): forward window activation to the embedded child").ok).toBe(true);
    expect(validateCommitMessage("feat(daemon,security)!: require origin check on sse").ok).toBe(true);
    expect(
      validateCommitMessage("feat(chat): add message queue\n\n正文可以写中文，解释为什么这样改。\n\nCo-Authored-By: someone <a@b.c>").ok,
    ).toBe(true);
  });

  it("免检 git 自动生成的合并、回滚与 autosquash 提交", () => {
    for (const message of ['Merge branch "dev"', 'Revert "feat(ui): add x"', "fixup! fix(godot): y"]) {
      const result = validateCommitMessage(message);
      expect(result.ok).toBe(true);
      expect(result.exempt).toBe(true);
    }
  });

  it("忽略注释行与 --verbose 剪刀线之后的内容", () => {
    const raw = "fix(ui): align toolbar\n# 请输入提交说明\n# ------------------------ >8 ------------------------\ndiff --git a b\n";
    expect(normalizeCommitMessage(raw)).toEqual(["fix(ui): align toolbar"]);
    expect(validateCommitMessage(raw).ok).toBe(true);
  });

  it.each([
    ["缺少 type/scope 格式", "update stuff"],
    ["未知 type", "feature(ui): add button"],
    ["缺少 scope", "fix: add button"],
    ["未知 scope", "fix(foo): add button"],
    ["大写开头", "fix(ui): Add button"],
    ["句号结尾", "fix(ui): add button."],
    ["中文标题", "fix(ui): 修复按钮"],
    ["标题过长", `feat(ui): ${"a".repeat(200)}`],
    ["标题与正文未空行", "fix(ui): add button\nbody text"],
    ["空信息", "# only comments\n"],
  ])("拦截：%s", (_label, message) => {
    const result = validateCommitMessage(message);
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
