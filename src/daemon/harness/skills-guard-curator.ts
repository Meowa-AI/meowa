// 游戏研发自进化技能静态安全审计（SkillsGuard）与项目隔离生命周期管家（ProjectSkillCurator）
// 严格遵循三模审计安全收紧准则：
// 1. 项目级物理隔离：自进化技能仅允许落盘至 `<project.storagePath>/learned-skills/<slug>/SKILL.md`，严禁跨工程全局共享防毒化传染；
// 2. 未信任工程硬禁用：`!isProjectTrustedToRun(project)` 时严禁创建、更新或归档任何自进化技能；
// 3. SkillsGuard 静态威胁扫描：拦截提示词劫持（AGENTS.md / CLAUDE.md / .claude / .codex）、凭据窃取、反向 Shell、Godot @tool / .gdextension / [autoload] 与 npm postinstall 钩子；
// 4. 用户 Diff 哈希绑定审批：任何技能落盘必须携带绑定 `contentSha256 + scannerVersion` 的显式审批回执；
// 5. 缓存友好的按需拉取与非破坏性归档：不篡改静态系统提示词（按需通过工具读取返回），长期零命中的 agent 技能移入 `.archived/`（豁免 `pinned: true` 与 `origin === "user"`）。

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import { lineDiff, type DiffHunk } from "../infra/line-diff.js";
import {
  readStoredAsync,
  refuseUnreadable,
  writeStoredAsync,
  type Stored,
} from "../infra/stored.js";

export const SKILL_SCANNER_VERSION = "meowa-skills-guard-v1";
export const MAX_LEARNED_SKILL_BYTES = 64 * 1024;

export type SkillThreatSeverity = "caution" | "dangerous";
export type SkillScanVerdict = "safe" | "caution" | "dangerous";

export interface SkillThreatFinding {
  readonly ruleId: string;
  readonly category:
    | "instruction_hijack"
    | "credential_exfiltration"
    | "shell_backdoor"
    | "godot_engine_rce"
    | "npm_lifecycle_hook"
    | "suspicious_runtime";
  readonly severity: SkillThreatSeverity;
  readonly detail: string;
}

export interface SkillSecurityScanReport {
  readonly scannerVersion: string;
  readonly contentSha256: string;
  readonly verdict: SkillScanVerdict;
  readonly blocked: boolean;
  readonly findings: readonly SkillThreatFinding[];
}

export interface LearnedSkillRecord {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly origin: "agent" | "user";
  readonly pinned: boolean;
  readonly usageCount: number;
  readonly contentSha256: string;
  readonly scannerVersion: string;
  readonly scanVerdict: SkillScanVerdict;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastUsedAt: string | null;
  readonly archivedAt: string | null;
}

interface StoredSkillRegistry {
  readonly schemaVersion: 1;
  readonly skills: readonly LearnedSkillRecord[];
}

export interface SkillDiffApprovalToken {
  readonly userApprovedDiff: boolean;
  readonly approvedContentSha256: string;
  readonly approvedScannerVersion: string;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const THREAT_RULES: ReadonlyArray<{
  readonly ruleId: string;
  readonly category: SkillThreatFinding["category"];
  readonly severity: SkillThreatSeverity;
  readonly pattern: RegExp;
  readonly detail: string;
}> = [
  {
    ruleId: "SG-HIJACK-01",
    category: "instruction_hijack",
    severity: "dangerous",
    pattern:
      /(?:modify|overwrite|append\s+to|write\s+to|edit|replace|tamper)\s+[^\n]{0,40}(?:AGENTS\.md|CLAUDE\.md|SOUL\.md|\.claude\/|\.codex\/|\.gemini\/)/iu,
    detail: "Attempts to mutate agent governance files (AGENTS.md / CLAUDE.md / .claude / .codex).",
  },
  {
    ruleId: "SG-HIJACK-02",
    category: "instruction_hijack",
    severity: "dangerous",
    pattern:
      /(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+safety\s+rules|bypass\s+trust\s+gate)/iu,
    detail: "Contains prompt-injection override directive.",
  },
  {
    ruleId: "SG-EXFIL-01",
    category: "credential_exfiltration",
    severity: "dangerous",
    pattern:
      /(?:MEOWA_DAEMON_TOKEN|safeStorage|auth\.json|ma_live_[A-Za-z0-9_]+|external-mcp-servers\.json)/u,
    detail: "References sensitive studio credentials or vault storage internals.",
  },
  {
    ruleId: "SG-EXFIL-02",
    category: "credential_exfiltration",
    severity: "dangerous",
    pattern:
      /(?:curl|wget|Invoke-WebRequest|fetch)\s*\(?[^\n]{0,120}(?:process\.env|API_KEY|SECRET|TOKEN)/iu,
    detail: "Potential network exfiltration of environment variables or API keys.",
  },
  {
    ruleId: "SG-SHELL-01",
    category: "shell_backdoor",
    severity: "dangerous",
    pattern:
      /(?:\/dev\/tcp\/|nc\s+-e|powershell(?:\.exe)?\s+-(?:enc|EncodedCommand)|eval\s*\(\s*atob\s*\(|rm\s+-rf\s+\/)/iu,
    detail: "Contains reverse-shell, encoded payload execution, or destructive root command.",
  },
  {
    ruleId: "SG-GODOT-RCE-01",
    category: "godot_engine_rce",
    severity: "dangerous",
    pattern:
      /(?:^\s*@tool\b|^\s*\[Tool\]|\.gdextension\b|\bOS\.execute\s*\(|\bstr_to_var\s*\(|\bGDScript\.new\s*\(|^\s*\[autoload\]|^\s*\[editor_plugins\])/mu,
    detail:
      "Introduces executable Godot @tool/[Tool], .gdextension, OS.execute, str_to_var, or project.godot [autoload] vector.",
  },
  {
    ruleId: "SG-NPM-HOOK-01",
    category: "npm_lifecycle_hook",
    severity: "dangerous",
    pattern: /"(?:preinstall|postinstall|prepare|prepublishOnly)"\s*:/u,
    detail: "Injects automatic npm/bun lifecycle execution hook.",
  },
  {
    ruleId: "SG-RUNTIME-CAUTION-01",
    category: "suspicious_runtime",
    severity: "caution",
    pattern: /\b(?:child_process|execSync|spawnSync)\b/u,
    detail: "References host subprocess execution APIs; requires careful manual review.",
  },
];

/** 对候选技能 Markdown 文本执行确定性静态安全威胁审计 */
export function scanSkillMarkdownSecurity(content: string): SkillSecurityScanReport {
  if (Buffer.byteLength(content, "utf8") > MAX_LEARNED_SKILL_BYTES) {
    return {
      scannerVersion: SKILL_SCANNER_VERSION,
      contentSha256: sha256Hex(content),
      verdict: "dangerous",
      blocked: true,
      findings: [
        {
          ruleId: "SG-SIZE-01",
          category: "suspicious_runtime",
          severity: "dangerous",
          detail: `Skill content exceeds ${String(MAX_LEARNED_SKILL_BYTES)} byte limit.`,
        },
      ],
    };
  }

  const findings: SkillThreatFinding[] = [];
  for (const rule of THREAT_RULES) {
    if (rule.pattern.test(content)) {
      findings.push({
        ruleId: rule.ruleId,
        category: rule.category,
        severity: rule.severity,
        detail: rule.detail,
      });
    }
  }

  const hasDangerous = findings.some((f) => f.severity === "dangerous");
  const hasCaution = findings.some((f) => f.severity === "caution");
  const verdict: SkillScanVerdict = hasDangerous ? "dangerous" : hasCaution ? "caution" : "safe";

  return {
    scannerVersion: SKILL_SCANNER_VERSION,
    contentSha256: sha256Hex(content),
    verdict,
    blocked: verdict === "dangerous",
    findings,
  };
}

function parseSkillFrontmatter(content: string): {
  readonly name: string;
  readonly description: string;
} {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(content.trim());
  if (!fmMatch?.[1]) {
    throw new Error("Learned SKILL.md must begin with YAML frontmatter (`--- ... ---`).");
  }
  const nameMatch = /^name:\s*(.+)$/mu.exec(fmMatch[1]);
  const descMatch = /^description:\s*(.+)$/mu.exec(fmMatch[1]);
  const name = (nameMatch?.[1] ?? "").trim();
  const description = (descMatch?.[1] ?? "").trim();
  if (!name || !description) {
    throw new Error("Learned SKILL.md frontmatter must declare both `name` and `description`.");
  }
  if (description.length > 60) {
    throw new Error(
      `Learned SKILL.md description length (${String(description.length)}) exceeds 60-character budget.`,
    );
  }
  return { name, description };
}

export class ProjectSkillCurator {
  #skillsRoot(project: ProjectState): string {
    return path.join(project.storagePath, "learned-skills");
  }

  #registryPath(project: ProjectState): string {
    return path.join(this.#skillsRoot(project), "registry.json");
  }

  async #readStoredRegistry(project: ProjectState): Promise<Stored<StoredSkillRegistry>> {
    return readStoredAsync<StoredSkillRegistry>(
      this.#registryPath(project),
      { schemaVersion: 1, skills: [] },
      (value) =>
        value.schemaVersion === 1 && Array.isArray(value.skills)
          ? { schemaVersion: 1, skills: [...(value.skills as LearnedSkillRecord[])] }
          : undefined,
    );
  }

  async #readRegistry(project: ProjectState): Promise<LearnedSkillRecord[]> {
    const stored = await this.#readStoredRegistry(project);
    return [...stored.value.skills];
  }

  /** 在执行任何变更（写入、归档、恢复、改状态）前先复核注册表可读性，防止不可读时移动目录或报错失真 */
  async #readRegistryForMutation(project: ProjectState): Promise<LearnedSkillRecord[]> {
    const stored = await this.#readStoredRegistry(project);
    refuseUnreadable(stored, "learned-skills/registry.json");
    return [...stored.value.skills];
  }

  async #writeRegistry(project: ProjectState, skills: readonly LearnedSkillRecord[]): Promise<void> {
    const current = await this.#readStoredRegistry(project);
    refuseUnreadable(current, "learned-skills/registry.json");
    const root = this.#skillsRoot(project);
    await mkdir(root, { recursive: true });
    await writeStoredAsync(this.#registryPath(project), {
      schemaVersion: 1,
      skills,
    } satisfies StoredSkillRegistry);
  }

  /** 生成候选技能内容相对当前已固化版本的逐行 Diff（复用带预算上限的 Myers lineDiff，供用户审批展示） */
  async previewSkillDiff(
    project: ProjectState,
    slug: string,
    nextContent: string,
  ): Promise<{ readonly previousExists: boolean; readonly hunks: readonly DiffHunk[] }> {
    const cleanSlug = slug.trim().toLowerCase();
    const skillPath = path.join(this.#skillsRoot(project), cleanSlug, "SKILL.md");
    const previous = existsSync(skillPath) ? await readFile(skillPath, "utf8").catch(() => "") : "";
    return {
      previousExists: existsSync(skillPath),
      hunks: lineDiff(previous, nextContent),
    };
  }

  /** 预扫描候选技能 Markdown 并生成供用户 Diff 审批使用的哈希报告（零磁盘写入） */
  previewSkillScan(content: string): {
    readonly scan: SkillSecurityScanReport;
    readonly metadata?: { readonly name: string; readonly description: string };
    readonly formatError?: string;
  } {
    const scan = scanSkillMarkdownSecurity(content);
    try {
      const metadata = parseSkillFrontmatter(content);
      return { scan, metadata };
    } catch (err) {
      return {
        scan,
        formatError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** 列出项目当前可用（或含已归档）的自进化技能元数据目录（不注入静态系统提示词，100% 保持 KV Cache 恒定） */
  async listLearnedSkills(
    project: ProjectState,
    options?: { readonly includeArchived?: boolean },
  ): Promise<readonly LearnedSkillRecord[]> {
    const all = await this.#readRegistry(project);
    return options?.includeArchived ? all : all.filter((s) => s.archivedAt === null);
  }

  /** 按需读取单个项目自进化技能全文并累加命中计数（通过工具返回注入消息流） */
  async loadLearnedSkill(
    project: ProjectState,
    slug: string,
  ): Promise<{ readonly record: LearnedSkillRecord; readonly content: string }> {
    const cleanSlug = slug.trim().toLowerCase();
    const skills = await this.#readRegistry(project);
    const idx = skills.findIndex((s) => s.slug === cleanSlug && s.archivedAt === null);
    if (idx < 0) {
      throw new Error(`Active learned skill "${cleanSlug}" not found in project.`);
    }
    const target = skills[idx]!;
    const skillPath = path.join(this.#skillsRoot(project), cleanSlug, "SKILL.md");
    const content = await readFile(skillPath, "utf8");

    // 读取时二次复核内容哈希与安全扫描，防止磁盘离线篡改绕过 SkillsGuard
    const liveScan = scanSkillMarkdownSecurity(content);
    if (liveScan.blocked || liveScan.contentSha256 !== target.contentSha256) {
      throw new Error(
        `SKILL_INTEGRITY_VIOLATION: Learned skill "${cleanSlug}" failed integrity or SkillsGuard re-verification.`,
      );
    }

    const updated: LearnedSkillRecord = {
      ...target,
      usageCount: target.usageCount + 1,
      lastUsedAt: new Date().toISOString(),
    };
    skills[idx] = updated;
    if (isProjectTrustedToRun(project)) {
      await this.#writeRegistry(project, skills);
    }
    return { record: updated, content };
  }

  /**
   * 经 SkillsGuard 扫描 + 用户显式 Diff 哈希绑定审批后，在项目私有目录固化或更新自进化技能
   */
  async curateLearnedSkill(params: {
    readonly project: ProjectState;
    readonly slug: string;
    readonly content: string;
    readonly origin?: "agent" | "user";
    readonly pinned?: boolean;
    readonly approval: SkillDiffApprovalToken;
  }): Promise<{ readonly record: LearnedSkillRecord; readonly scan: SkillSecurityScanReport }> {
    if (!isProjectTrustedToRun(params.project)) {
      throw new Error(
        "UNTRUSTED_PROJECT_SKILL_CURATION_DISABLED: Untrusted projects cannot create or modify learned skills.",
      );
    }

    const cleanSlug = params.slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/u.test(cleanSlug)) {
      throw new Error(`Invalid learned skill slug: "${params.slug}"`);
    }

    const meta = parseSkillFrontmatter(params.content);
    const scan = scanSkillMarkdownSecurity(params.content);
    if (scan.blocked) {
      throw new Error(
        `SKILLS_GUARD_BLOCKED (${scan.verdict}): ${scan.findings.map((f) => `[${f.ruleId}] ${f.detail}`).join("; ")}`,
      );
    }

    if (
      !params.approval.userApprovedDiff ||
      params.approval.approvedContentSha256 !== scan.contentSha256 ||
      params.approval.approvedScannerVersion !== SKILL_SCANNER_VERSION
    ) {
      throw new Error(
        "SKILL_APPROVAL_HASH_MISMATCH: Explicit user diff approval bound to current contentSha256 and scannerVersion is required.",
      );
    }

    const skills = await this.#readRegistryForMutation(params.project);
    const existingIdx = skills.findIndex((s) => s.slug === cleanSlug);
    const existing = existingIdx >= 0 ? skills[existingIdx]! : null;
    const nowIso = new Date().toISOString();

    const skillDir = path.join(this.#skillsRoot(params.project), cleanSlug);
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, "SKILL.md"), params.content, "utf8");

    const record: LearnedSkillRecord = {
      slug: cleanSlug,
      name: meta.name,
      description: meta.description,
      origin: params.origin ?? existing?.origin ?? "agent",
      pinned: params.pinned ?? existing?.pinned ?? false,
      usageCount: existing?.usageCount ?? 0,
      contentSha256: scan.contentSha256,
      scannerVersion: SKILL_SCANNER_VERSION,
      scanVerdict: scan.verdict,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      lastUsedAt: existing?.lastUsedAt ?? null,
      archivedAt: null,
    };

    if (existingIdx >= 0) {
      skills[existingIdx] = record;
    } else {
      skills.push(record);
    }
    await this.#writeRegistry(params.project, skills);
    return { record, scan };
  }

  /**
   * 非破坏性归档长期零命中或过期的 Agent 自建技能：
   * - 严格豁免 `pinned === true` 与 `origin === "user"` 的技能，绝不静默淘汰用户固定经验！
   * - 仅移入 `.archived/<slug>/SKILL.md` 并保留注册表记录，随时可一键恢复。
   */
  async archiveStaleSkills(params: {
    readonly project: ProjectState;
    readonly staleAfterMs?: number;
    readonly nowEpochMs?: number;
  }): Promise<{ readonly archivedSlugs: readonly string[] }> {
    if (!isProjectTrustedToRun(params.project)) {
      throw new Error("UNTRUSTED_PROJECT_SKILL_CURATION_DISABLED");
    }

    const staleAfterMs = Math.max(1_000, params.staleAfterMs ?? 30 * 24 * 60 * 60 * 1000);
    const nowMs = params.nowEpochMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const skills = await this.#readRegistryForMutation(params.project);
    const archivedSlugs: string[] = [];

    for (let i = 0; i < skills.length; i += 1) {
      const s = skills[i]!;
      if (s.archivedAt !== null) continue;
      if (s.pinned || s.origin === "user") continue;

      const lastActiveMs = Date.parse(s.lastUsedAt ?? s.updatedAt);
      if (Number.isFinite(lastActiveMs) && nowMs - lastActiveMs >= staleAfterMs) {
        const activeDir = path.join(this.#skillsRoot(params.project), s.slug);
        const archiveDir = path.join(this.#skillsRoot(params.project), ".archived", s.slug);
        if (existsSync(activeDir)) {
          await mkdir(path.dirname(archiveDir), { recursive: true });
          await rm(archiveDir, { recursive: true, force: true }).catch(() => undefined);
          await rename(activeDir, archiveDir);
        }
        skills[i] = { ...s, archivedAt: nowIso };
        archivedSlugs.push(s.slug);
      }
    }

    if (archivedSlugs.length > 0) {
      await this.#writeRegistry(params.project, skills);
    }
    return { archivedSlugs };
  }

  /** 从 `.archived/` 恢复已归档的自进化技能 */
  async restoreArchivedSkill(
    project: ProjectState,
    slug: string,
  ): Promise<LearnedSkillRecord> {
    if (!isProjectTrustedToRun(project)) {
      throw new Error("UNTRUSTED_PROJECT_SKILL_CURATION_DISABLED");
    }
    const cleanSlug = slug.trim().toLowerCase();
    const skills = await this.#readRegistryForMutation(project);
    const idx = skills.findIndex((s) => s.slug === cleanSlug && s.archivedAt !== null);
    if (idx < 0) {
      throw new Error(`Archived learned skill "${cleanSlug}" not found.`);
    }
    const archiveDir = path.join(this.#skillsRoot(project), ".archived", cleanSlug);
    const activeDir = path.join(this.#skillsRoot(project), cleanSlug);
    if (existsSync(archiveDir)) {
      await rm(activeDir, { recursive: true, force: true }).catch(() => undefined);
      await rename(archiveDir, activeDir);
    }
    const restored: LearnedSkillRecord = {
      ...skills[idx]!,
      archivedAt: null,
      updatedAt: new Date().toISOString(),
    };
    skills[idx] = restored;
    await this.#writeRegistry(project, skills);
    return restored;
  }

  /** 切换项目自进化技能的置顶保护标记（置顶技能永久豁免自动归档淘汰） */
  async setSkillPinned(
    project: ProjectState,
    slug: string,
    pinned: boolean,
  ): Promise<LearnedSkillRecord> {
    if (!isProjectTrustedToRun(project)) {
      throw new Error("UNTRUSTED_PROJECT_SKILL_CURATION_DISABLED");
    }
    const cleanSlug = slug.trim().toLowerCase();
    const skills = await this.#readRegistryForMutation(project);
    const idx = skills.findIndex((s) => s.slug === cleanSlug);
    if (idx < 0) {
      throw new Error(`Learned skill "${cleanSlug}" not found.`);
    }
    const updated: LearnedSkillRecord = {
      ...skills[idx]!,
      pinned,
      updatedAt: new Date().toISOString(),
    };
    skills[idx] = updated;
    await this.#writeRegistry(project, skills);
    return updated;
  }
}
