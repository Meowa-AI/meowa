# 贡献指南

## 提交信息规范

本仓库采用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/) 的定制版本，所有提交由 `.githooks/commit-msg` 钩子自动校验，不合规的提交会被直接拒绝。

### 格式

```
<type>(<scope>): <subject>

[可选正文：解释为什么改、取舍与影响，可用中文]

[可选脚注：BREAKING CHANGE: ... / Co-Authored-By: ...]
```

示例：

```
fix(godot): forward window activation to the embedded child
feat(agent): run project conversations concurrently
chore(dev): add kill:dev script to clean up leftover dev processes
feat(cloud)!: drop legacy sync upload endpoint
```

### type

| type | 用途 |
|---|---|
| `feat` | 新功能 |
| `fix` | 缺陷修复 |
| `refactor` | 重构（不改变外部行为） |
| `perf` | 性能优化 |
| `test` | 新增或调整测试 |
| `docs` | 文档 |
| `build` | 构建、打包与依赖（bun / vite / electron-builder） |
| `ci` | CI 流水线 |
| `chore` | 杂项维护（脚本、配置等） |
| `style` | 纯格式调整（不影响逻辑） |
| `revert` | 回滚先前提交 |

### scope（必填，白名单）

| 分组 | scope |
|---|---|
| 运行时与进程 | `core` `daemon` `desktop` `security` `network` |
| 前端与交互 | `ui` `chat` `i18n` `studio` |
| 业务域 | `agent` `harness` `mcp` `canvas` `workspace` `godot` `preview` `cloud` `publish` `sdk` `exporters` `templates` `assets` |
| 工程 | `build` `deps` `dev` `ci` `test` `docs` `repo` `release` |

- 一次改动跨多个模块时可用逗号列出：`feat(daemon,security): ...`。
- 需要新 scope 时，先在 `scripts/commit-msg-rules.mjs` 的 `COMMIT_SCOPES` 中追加，并同步更新本表。

### 规则

1. **标题行**：英文、小写动词原形开头（add / fix / remove / use / handle …）、结尾不加句号，整行不超过 **200** 个字符。
2. **一次提交只做一件事**：一个大功能拆成多次小提交，不要用一条 `complete Phase X ...` 打包所有改动。
3. **正文**：与标题之间空一行，说明"为什么"而不是复述"改了什么"；正文可以使用中文。
4. **破坏性变更**：在 type/scope 后加 `!`，或在脚注写 `BREAKING CHANGE: <说明>`。
5. **免检**：git 自动生成的 `Merge ...`、`Revert "..."` 以及 `fixup!` / `squash!` / `amend!` 提交不做校验。

### 工具

- 钩子会在 `bun install` 时由 `prepare` 脚本自动启用（设置 `core.hooksPath = .githooks`）；如需手动启用：`node scripts/install-git-hooks.mjs`。
- 检查尚未推送的提交：`bun run check:commit`。
- 检查任意区间：`node scripts/check-commit-msg.mjs --range <from>..<to>`。
- 规则实现见 `scripts/commit-msg-rules.mjs`，单元测试见 `test/commit-msg-rules.test.ts`。
- 禁止使用 `git commit --no-verify` 绕过校验。
