// 提示词面与工具目录字节稳定 CI 快照门禁（test/prompt-surface.test.ts）
// 机器级强制检验：
// 1. 已信任工程在切换 Plan <-> Default 模式、或修改磁盘 GDD 文档前后，系统提示词与 tools[] 100% 字节恒定（零 KV Cache 击穿）；
// 2. 未信任工程在会话构造期物理剔除一切写/命令工具（结构性防御 + 只读表面恒定）。

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";

let activeApp: MeowaDaemonApp | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("Prompt Cache 字节稳定表面 CI 门禁", () => {
  it("已信任工程（godot / web / hybrid）切换 Plan 与 Default 或修改 GDD 时，系统提示词与 tools[] 严格逐字节相等", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-ps-data-"));
    tempDirs.push(dataDir);
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "prompt-surface-gate-high-entropy-token-12345",
    });

    for (const engineKind of ["godot", "web", "hybrid"] as const) {
      const wsDir = await mkdtemp(path.join(tmpdir(), `meowa-ps-${engineKind}-`));
      tempDirs.push(wsDir);
      await mkdir(path.join(wsDir, "design"), { recursive: true });
      await writeFile(path.join(wsDir, "design", "gdd.md"), "# Revision 1\n", "utf8");

      const opened = await activeApp.projects.createOrOpenProject({
        name: `Surface_${engineKind}`,
        workspacePath: wsDir,
        engineKind,
      });
      const trustedProj = await activeApp.projects.grantWorkspaceTrust(opened.id);

      const defaultSurfaceBefore = await activeApp.conversations.inspectPromptSurface(
        trustedProj,
        "default",
      );
      const planSurface = await activeApp.conversations.inspectPromptSurface(trustedProj, "plan");

      expect(JSON.stringify(planSurface.systemAppendPrompts)).toBe(
        JSON.stringify(defaultSurfaceBefore.systemAppendPrompts),
      );
      expect(JSON.stringify(planSurface.allowedToolNames)).toBe(
        JSON.stringify(defaultSurfaceBefore.allowedToolNames),
      );

      // 修改磁盘 GDD 内容与版本后，系统提示词依然保持 100% 字节不变（GDD 索引仅走用户消息层）
      await writeFile(
        path.join(wsDir, "design", "gdd.md"),
        "# Revision 2 — Updated Hero Jump Curve\n",
        "utf8",
      );
      const defaultSurfaceAfterGddEdit = await activeApp.conversations.inspectPromptSurface(
        trustedProj,
        "default",
      );
      expect(JSON.stringify(defaultSurfaceAfterGddEdit.systemAppendPrompts)).toBe(
        JSON.stringify(defaultSurfaceBefore.systemAppendPrompts),
      );
    }
  });

  it("未信任工程物理剔除 write / edit / bash 及一切非只读工具", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-ps-untrusted-"));
    const wsDir = await mkdtemp(path.join(tmpdir(), "meowa-ps-ext-ws-"));
    tempDirs.push(dataDir, wsDir);
    await writeFile(path.join(wsDir, "README.md"), "# External Untrusted Repo\n", "utf8");

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "prompt-surface-untrusted-token-1234567890",
    });

    const untrustedProj = await activeApp.projects.createOrOpenProject({
      name: "UntrustedImported",
      workspacePath: wsDir,
      engineKind: "godot",
    });

    const surface = await activeApp.conversations.inspectPromptSurface(untrustedProj, "plan");
    expect(surface.trusted).toBe(false);
    expect(surface.allowedToolNames).not.toContain("write");
    expect(surface.allowedToolNames).not.toContain("edit");
    expect(surface.allowedToolNames).not.toContain("bash");
    expect(surface.allowedToolNames).not.toContain("godot_scene_txn");
    expect(surface.allowedToolNames).toContain("read");
    expect(surface.allowedToolNames).toContain("canvas_read_board");
  });
});
