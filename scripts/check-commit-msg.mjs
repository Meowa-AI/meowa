// 提交信息规范检查 CLI
// 用法：
//   node scripts/check-commit-msg.mjs <提交信息文件>      # git commit-msg 钩子调用
//   node scripts/check-commit-msg.mjs --range <a>..<b>    # CI / 推送前批量检查一段提交区间
//   node scripts/check-commit-msg.mjs --unpushed          # 检查尚未推送的提交（无上游时仅检查最新一条）
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { COMMIT_SCOPES, COMMIT_TYPES, MAX_HEADER_LENGTH, validateCommitMessage } from "./commit-msg-rules.mjs";

// 打印规范速查，帮助提交者立即修正
function printCheatSheet() {
  console.error("\n提交信息规范：<type>(<scope>): <subject>");
  console.error(`  type : ${Object.keys(COMMIT_TYPES).join(" | ")}`);
  console.error(`  scope: ${COMMIT_SCOPES.join(" | ")}`);
  console.error(`  subject: 英文、小写动词原形开头、不加句号，整行不超过 ${MAX_HEADER_LENGTH} 字符`);
  console.error("  示例 : fix(godot): forward window activation to the embedded child");
  console.error("  详见 CONTRIBUTING.md\n");
}

// 读取区间内每条提交的完整信息（%x00 分隔哈希与正文，%x1e 分隔提交）
function readRange(range) {
  const output = execFileSync("git", ["log", "--format=%H%x00%B%x1e", range], { encoding: "utf8" });
  return output
    .split("\x1e")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [hash, message = ""] = chunk.split("\x00");
      return { label: hash.slice(0, 7), message };
    });
}

// 计算"尚未推送"的提交区间：有上游分支时取 upstream..HEAD，否则退化为仅检查最新一条提交
function resolveUnpushedRange() {
  const git = (...gitArgs) => execFileSync("git", gitArgs, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    git("rev-parse", "--verify", "@{upstream}");
    return "@{upstream}..HEAD";
  } catch {
    // 无上游：若存在父提交则检查 HEAD~1..HEAD，否则（仓库仅一条提交）检查 HEAD 本身
    try {
      git("rev-parse", "--verify", "HEAD~1");
      return "HEAD~1..HEAD";
    } catch {
      return "-1";
    }
  }
}

const args = process.argv.slice(2);
let entries;
if (args[0] === "--unpushed") {
  entries = readRange(resolveUnpushedRange());
} else if (args[0] === "--range") {
  if (!args[1]) {
    console.error("用法：node scripts/check-commit-msg.mjs --range <from>..<to>");
    process.exit(2);
  }
  entries = readRange(args[1]);
} else if (args[0]) {
  entries = [{ label: args[0], message: readFileSync(args[0], "utf8") }];
} else {
  console.error("用法：node scripts/check-commit-msg.mjs <提交信息文件> | --range <from>..<to> | --unpushed");
  process.exit(2);
}

let failed = 0;
for (const entry of entries) {
  const result = validateCommitMessage(entry.message);
  if (!result.ok) {
    failed += 1;
    const header = entry.message.split(/\r?\n/u)[0] ?? "";
    console.error(`✖ ${entry.label}: ${header}`);
    for (const error of result.errors) {
      console.error(`    - ${error}`);
    }
  }
}

if (failed > 0) {
  printCheatSheet();
  process.exit(1);
}
