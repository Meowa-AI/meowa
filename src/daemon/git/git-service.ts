// 原生 Git 工作区状态、Unified Diff 审阅、暂存/取消暂存/丢弃与提交服务
// 全程使用 execFile("git", [...], { shell: false }) 防命令注入，路径参数严格做工作区越界校验。

import { execFile, spawn } from "node:child_process";
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitChangeKind,
  GitCommitResult,
  GitFileDiffResponse,
  GitFileEntry,
  GitStatusSnapshot,
} from "../../shared/git.js";

const execFileAsync = promisify(execFile);

/** 单次 git diff 输出最大读取字节数（8 MiB） */
const GIT_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
/** 返回给前端渲染的 Diff 文本截断阈值（512 KiB） */
const MAX_DIFF_CHARS = 512 * 1024;
/** 未跟踪文件合成预览读取上限（256 KiB） */
const MAX_UNTRACKED_PREVIEW_BYTES = 256 * 1024;

/** 校验工作区相对路径，拒绝 .. 越界、绝对路径与 .git 内部路径 */
function normalizeAndAssertRepoRelPath(workspaceRoot: string, rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/gu, "/").replace(/^\/+/u, "");
  if (!cleaned) {
    throw Object.assign(new Error("文件路径不能为空"), { statusCode: 400 });
  }
  const absRoot = path.resolve(workspaceRoot);
  const absTarget = path.resolve(absRoot, cleaned);
  const rel = path.relative(absRoot, absTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw Object.assign(new Error("安全拒绝：Git 操作路径必须位于当前工程目录内"), {
      statusCode: 400,
    });
  }
  const normalized = rel.replace(/\\/gu, "/");
  if (normalized === ".git" || normalized.startsWith(".git/")) {
    throw Object.assign(new Error("安全拒绝：禁止直接操作 .git 内部目录"), { statusCode: 400 });
  }
  return normalized;
}

/** 根据 git status 状态字母映射统一语义分类 */
function mapStatusCharToKind(code: string): GitChangeKind {
  switch (code) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "copied";
    case "?":
      return "untracked";
    case "U":
      return "conflicted";
    default:
      return "modified";
  }
}

/** 统计 unified diff 正文中的新增与删除行数 */
function countDiffLines(diffText: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diffText.split(/\r?\n/u)) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      additions += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      deletions += 1;
    }
  }
  return { additions, deletions };
}

/** 轻量判断缓冲区是否含二进制 NUL 字节 */
function looksLikeBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export class GitWorkspaceService {
  /** 执行单条只读或写类 git 子命令（强制禁 shell、禁用中文路径八进制转义） */
  async #runGit(
    workspaceRoot: string,
    args: readonly string[],
    options?: { readonly allowExitCodes?: readonly number[] },
  ): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
    try {
      const { stdout, stderr } = await execFileAsync(
        "git",
        ["-c", "core.quotepath=false", ...args],
        {
          cwd: workspaceRoot,
          windowsHide: true,
          maxBuffer: GIT_MAX_BUFFER_BYTES,
          encoding: "utf8",
        },
      );
      return { stdout, stderr, exitCode: 0 };
    } catch (err) {
      const execErr = err as NodeJS.ErrnoException & {
        code?: string | number;
        stdout?: string;
        stderr?: string;
      };
      if (execErr.code === "ENOENT") {
        throw Object.assign(new Error("本机未检测到 git 可执行文件"), {
          statusCode: 503,
          gitMissing: true,
        });
      }
      const exitCode = typeof execErr.code === "number" ? execErr.code : 1;
      if (options?.allowExitCodes?.includes(exitCode)) {
        return {
          stdout: execErr.stdout ?? "",
          stderr: execErr.stderr ?? "",
          exitCode,
        };
      }
      const detail = (execErr.stderr || execErr.stdout || execErr.message || "git command failed")
        .trim()
        .slice(0, 600);
      throw Object.assign(new Error(detail), { statusCode: 400 });
    }
  }

  /** 读取当前工程的 Git 状态快照（分支、领先/落后数、已暂存/未暂存/未跟踪/冲突文件列表） */
  async getStatus(workspaceRoot: string): Promise<GitStatusSnapshot> {
    try {
      const probe = await this.#runGit(workspaceRoot, ["rev-parse", "--is-inside-work-tree"], {
        allowExitCodes: [128],
      });
      if (probe.exitCode !== 0 || probe.stdout.trim() !== "true") {
        return {
          gitAvailable: true,
          isGitRepo: false,
          branch: null,
          upstream: null,
          ahead: 0,
          behind: 0,
          staged: [],
          unstaged: [],
          untracked: [],
          conflicted: [],
          totalChanges: 0,
        };
      }
    } catch (err) {
      if ((err as { gitMissing?: boolean }).gitMissing) {
        return {
          gitAvailable: false,
          isGitRepo: false,
          branch: null,
          upstream: null,
          ahead: 0,
          behind: 0,
          staged: [],
          unstaged: [],
          untracked: [],
          conflicted: [],
          totalChanges: 0,
        };
      }
      throw err;
    }

    const { stdout } = await this.#runGit(workspaceRoot, [
      "status",
      "--porcelain=v1",
      "-b",
      "-z",
      "--untracked-files=all",
    ]);

    const tokens = stdout.split("\0");
    let branch: string | null = null;
    let upstream: string | null = null;
    let ahead = 0;
    let behind = 0;
    const staged: GitFileEntry[] = [];
    const unstaged: GitFileEntry[] = [];
    const untracked: GitFileEntry[] = [];
    const conflicted: GitFileEntry[] = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const entry = tokens[i];
      if (!entry) continue;

      if (entry.startsWith("## ")) {
        const header = entry.slice(3).trim();
        const noCommitsMatch = /^No commits yet on (.+)$/u.exec(header);
        if (noCommitsMatch?.[1]) {
          branch = noCommitsMatch[1].trim();
          continue;
        }
        const detachedMatch = /^HEAD \(no branch\)/u.exec(header);
        if (detachedMatch) {
          branch = "HEAD (detached)";
          continue;
        }
        const [branchPart, trackPart] = header.split("...");
        branch = (branchPart ?? "").trim() || null;
        if (trackPart) {
          const bracketIdx = trackPart.indexOf(" [");
          upstream = (bracketIdx >= 0 ? trackPart.slice(0, bracketIdx) : trackPart).trim() || null;
          if (bracketIdx >= 0) {
            const bracket = trackPart.slice(bracketIdx + 2, trackPart.endsWith("]") ? -1 : undefined);
            const aheadM = /ahead (\d+)/u.exec(bracket);
            const behindM = /behind (\d+)/u.exec(bracket);
            if (aheadM?.[1]) ahead = Number(aheadM[1]) || 0;
            if (behindM?.[1]) behind = Number(behindM[1]) || 0;
          }
        }
        continue;
      }

      if (entry.length < 4) continue;
      const x = entry[0]!;
      const y = entry[1]!;
      const rawFilePath = entry.slice(3);
      let filePath = rawFilePath;
      let previousPath: string | undefined;

      // 在 -z 模式下，R/C 记录后紧跟一个 NUL 分隔的旧路径（porcelain v1 格式为: X Y <new>\0<old>\0）
      if (x === "R" || x === "C" || y === "R" || y === "C") {
        const nextTok = tokens[i + 1];
        if (nextTok !== undefined) {
          previousPath = nextTok;
          i += 1;
        }
      }

      if (x === "?" && y === "?") {
        untracked.push({
          path: filePath,
          kind: "untracked",
          indexCode: "?",
          worktreeCode: "?",
        });
        continue;
      }

      const isConflict =
        x === "U" ||
        y === "U" ||
        (x === "A" && y === "A") ||
        (x === "D" && y === "D");
      if (isConflict) {
        conflicted.push({
          path: filePath,
          ...(previousPath ? { previousPath } : {}),
          kind: "conflicted",
          indexCode: x,
          worktreeCode: y,
        });
        continue;
      }

      if (x !== " ") {
        staged.push({
          path: filePath,
          ...(previousPath ? { previousPath } : {}),
          kind: mapStatusCharToKind(x),
          indexCode: x,
          worktreeCode: y,
        });
      }
      if (y !== " ") {
        unstaged.push({
          path: filePath,
          ...(previousPath ? { previousPath } : {}),
          kind: mapStatusCharToKind(y),
          indexCode: x,
          worktreeCode: y,
        });
      }
    }

    const uniquePaths = new Set([
      ...staged.map((f) => f.path),
      ...unstaged.map((f) => f.path),
      ...untracked.map((f) => f.path),
      ...conflicted.map((f) => f.path),
    ]);

    return {
      gitAvailable: true,
      isGitRepo: true,
      branch,
      upstream,
      ahead,
      behind,
      staged,
      unstaged,
      untracked,
      conflicted,
      totalChanges: uniquePaths.size,
    };
  }

  /** 读取单个文件的 Unified Diff（同时支持已暂存、工作区未暂存与未跟踪新文件预览） */
  async getFileDiff(
    workspaceRoot: string,
    rawRelPath: string,
    staged: boolean,
  ): Promise<GitFileDiffResponse> {
    const relPath = normalizeAndAssertRepoRelPath(workspaceRoot, rawRelPath);

    // 先检查目标是否为未跟踪文件（未暂存视图下为未跟踪文件合成 + 行预览）
    if (!staged) {
      const untrackedProbe = await this.#runGit(
        workspaceRoot,
        ["ls-files", "--others", "--exclude-standard", "--", relPath],
        { allowExitCodes: [128] },
      );
      if (untrackedProbe.stdout.trim().length > 0) {
        return this.#buildUntrackedSyntheticDiff(workspaceRoot, relPath);
      }
    }

    const diffArgs = staged
      ? ["diff", "--no-ext-diff", "--no-color", "--cached", "--", relPath]
      : ["diff", "--no-ext-diff", "--no-color", "--", relPath];
    const { stdout } = await this.#runGit(workspaceRoot, diffArgs);

    const isBinary = /^Binary files .+ differ$/mu.test(stdout) || /^GIT binary patch$/mu.test(stdout);
    const truncated = stdout.length > MAX_DIFF_CHARS;
    const diff = truncated ? `${stdout.slice(0, MAX_DIFF_CHARS)}\n... (diff truncated)` : stdout;
    const { additions, deletions } = isBinary ? { additions: 0, deletions: 0 } : countDiffLines(diff);

    return {
      path: relPath,
      staged,
      isUntracked: false,
      isBinary,
      truncated,
      additions,
      deletions,
      diff,
    };
  }

  /** 为未跟踪的新文件生成标准 Unified Diff 预览，便于与已跟踪变更在同一审阅器中查看 */
  async #buildUntrackedSyntheticDiff(
    workspaceRoot: string,
    relPath: string,
  ): Promise<GitFileDiffResponse> {
    const absPath = path.resolve(workspaceRoot, relPath);
    const info = await stat(absPath);
    if (!info.isFile()) {
      return {
        path: relPath,
        staged: false,
        isUntracked: true,
        isBinary: false,
        truncated: false,
        additions: 0,
        deletions: 0,
        diff: "",
      };
    }

    const truncated = info.size > MAX_UNTRACKED_PREVIEW_BYTES;
    const rawBuf = await readFile(absPath);
    const slice = truncated ? rawBuf.subarray(0, MAX_UNTRACKED_PREVIEW_BYTES) : rawBuf;
    if (looksLikeBinary(slice)) {
      return {
        path: relPath,
        staged: false,
        isUntracked: true,
        isBinary: true,
        truncated: false,
        additions: 0,
        deletions: 0,
        diff: `diff --git a/${relPath} b/${relPath}\nnew file\nBinary file (${String(info.size)} bytes)`,
      };
    }

    const lines = slice.toString("utf8").replace(/\r\n/gu, "\n").split("\n");
    const body = lines.map((line) => `+${line}`).join("\n");
    const header = [
      `diff --git a/${relPath} b/${relPath}`,
      "new file mode 100644",
      "--- /dev/null",
      `+++ b/${relPath}`,
      `@@ -0,0 +1,${String(lines.length)} @@`,
    ].join("\n");
    const diff = `${header}\n${body}${truncated ? "\n... (file preview truncated)" : ""}`;
    return {
      path: relPath,
      staged: false,
      isUntracked: true,
      isBinary: false,
      truncated,
      additions: lines.length,
      deletions: 0,
      diff,
    };
  }

  /** 暂存指定文件或全部变更 */
  async stageFiles(workspaceRoot: string, paths: readonly string[] | "all"): Promise<GitStatusSnapshot> {
    if (paths === "all") {
      await this.#runGit(workspaceRoot, ["add", "-A"]);
    } else {
      if (paths.length === 0) return this.getStatus(workspaceRoot);
      const safePaths = paths.map((p) => normalizeAndAssertRepoRelPath(workspaceRoot, p));
      await this.#runGit(workspaceRoot, ["add", "--", ...safePaths]);
    }
    return this.getStatus(workspaceRoot);
  }

  /** 取消暂存指定文件或全部暂存区变更（兼容尚未产生首个提交的空仓库） */
  async unstageFiles(
    workspaceRoot: string,
    paths: readonly string[] | "all",
  ): Promise<GitStatusSnapshot> {
    const hasHead =
      (await this.#runGit(workspaceRoot, ["rev-parse", "--verify", "HEAD"], {
        allowExitCodes: [1, 128],
      })).exitCode === 0;

    if (paths === "all") {
      if (hasHead) {
        await this.#runGit(workspaceRoot, ["reset", "HEAD"]);
      } else {
        await this.#runGit(workspaceRoot, ["rm", "-r", "--cached", "--ignore-unmatch", "."]);
      }
      return this.getStatus(workspaceRoot);
    }

    if (paths.length === 0) return this.getStatus(workspaceRoot);
    const safePaths = paths.map((p) => normalizeAndAssertRepoRelPath(workspaceRoot, p));
    if (hasHead) {
      await this.#runGit(workspaceRoot, ["reset", "HEAD", "--", ...safePaths]);
    } else {
      await this.#runGit(workspaceRoot, ["rm", "--cached", "--ignore-unmatch", "--", ...safePaths]);
    }
    return this.getStatus(workspaceRoot);
  }

  /** 丢弃单个工作区文件的未暂存改动（或删除未跟踪新文件） */
  async discardFile(
    workspaceRoot: string,
    rawRelPath: string,
    untracked: boolean,
  ): Promise<GitStatusSnapshot> {
    const relPath = normalizeAndAssertRepoRelPath(workspaceRoot, rawRelPath);
    if (untracked) {
      // 再次向 git 核实确实为未跟踪文件，防止误删已跟踪文件
      const probe = await this.#runGit(workspaceRoot, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "--",
        relPath,
      ]);
      if (probe.stdout.trim().length > 0) {
        const absTarget = path.resolve(workspaceRoot, relPath);
        await rm(absTarget, { force: true });
      }
      return this.getStatus(workspaceRoot);
    }

    await this.#runGit(workspaceRoot, ["checkout", "--", relPath]);
    return this.getStatus(workspaceRoot);
  }

  /** 使用标准输入安全提交暂存区改动（免命令注入、支持多行中文正文） */
  async commitChanges(workspaceRoot: string, message: string): Promise<GitCommitResult> {
    const trimmed = message.trim();
    if (!trimmed) {
      throw Object.assign(new Error("提交信息不能为空"), { statusCode: 400 });
    }

    const result = await new Promise<{
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }>((resolve, reject) => {
      const child = spawn("git", ["-c", "core.quotepath=false", "commit", "-F", "-"], {
        cwd: workspaceRoot,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (d: string) => {
        stdout += d;
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (d: string) => {
        stderr += d;
      });
      child.once("error", reject);
      child.once("close", (code) => {
        resolve({ exitCode: code ?? 1, stdout, stderr });
      });
      child.stdin?.write(`${trimmed}\n`, "utf8");
      child.stdin?.end();
    });

    if (result.exitCode !== 0) {
      const detail = (result.stderr || result.stdout || "git commit failed").trim().slice(0, 600);
      throw Object.assign(new Error(detail), { statusCode: 400 });
    }

    const rev = await this.#runGit(workspaceRoot, ["rev-parse", "--short", "HEAD"], {
      allowExitCodes: [128],
    });
    const firstLine = result.stdout.trim().split(/\r?\n/u)[0] ?? trimmed.split(/\r?\n/u)[0] ?? "";
    return {
      ok: true,
      commitHash: rev.stdout.trim(),
      summary: firstLine,
    };
  }

  /** 为尚未版本化的普通本地工程一键初始化 Git 仓库 */
  async initRepository(workspaceRoot: string): Promise<GitStatusSnapshot> {
    await this.#runGit(workspaceRoot, ["init"]);
    return this.getStatus(workspaceRoot);
  }
}
