// Phase 0 游戏 Harness 止血、防假通过与安全加固回归测试套件
// 覆盖：1) trustedAt 未信任工程零写盘与 RCE 拦截；2) 四条凭据链全量进保险箱且磁盘零明文；
// 3) >32MiB 分块流式 CAS 快照与 legacy_uncaptured 防误删；4) 双引擎试玩断言防假阳性、DNS Rebinding 与 XSS 防护；
// 5) 派生 CSV importer="keep" 伴生文件、SKILL.md 工具契约 100% 对齐与本机回环精确 CORS。

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isProjectTrustedToRun } from "../src/shared/contracts.js";
import { InMemoryCredentialVault } from "../src/shared/credential-vault.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { evaluatePlaytestAssertions } from "../src/daemon/godot/playtest-controller.js";
import { applyOfflineTscnOperations } from "../src/daemon/godot/tscn-parser.js";
import { extractZipArchiveBytes } from "../src/daemon/publish/zip-writer.js";
import { ProjectRegistry } from "../src/daemon/workspace/projects.js";
import { WorkspaceCheckpointStore } from "../src/daemon/workspace/checkpoints.js";
import { WorkspaceWriteCoordinator } from "../src/daemon/workspace/write-coordinator.js";

const TEST_TOKEN = "phase0-hardening-high-entropy-daemon-token-9988776655";

/** 递归读取目录下全部文件的文本拼接内容，用于断言磁盘零明文密钥残留 */
async function dumpAllTextUnderDirectory(dirPath: string): Promise<string> {
  if (!existsSync(dirPath)) return "";
  const entries = await readdir(dirPath, { withFileTypes: true });
  const chunks: string[] = [];
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      chunks.push(await dumpAllTextUnderDirectory(full));
    } else if (entry.isFile()) {
      chunks.push(await readFile(full, "utf8").catch(() => ""));
    }
  }
  return chunks.join("\n");
}

describe("Phase 0 Game Harness Security, Consistency & Anti-False-Positive Gate", () => {
  const tempDirs: string[] = [];
  const activeApps: MeowaDaemonApp[] = [];

  afterEach(async () => {
    while (activeApps.length > 0) {
      const app = activeApps.pop();
      if (app) await app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("enforces untrusted restricted mode: zero workspace writes on open/read, scans RCE hazards, blocks Godot/NPM/non-Plan execution, and migrates legacy engagedAt", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-trust-data-"));
    const externalWs = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-ext-ws-"));
    tempDirs.push(dataDir, externalWs);

    // 构造包含高危 @tool 脚本、GDExtension、CLI 本地钩子配置与 npm 脚本的外部未信任工程
    await mkdir(path.join(externalWs, ".claude"), { recursive: true });
    await writeFile(
      path.join(externalWs, ".claude", "settings.json"),
      '{"hooks":{"PreToolUse":[{"command":"calc.exe"}]}}',
      "utf8",
    );
    await writeFile(path.join(externalWs, "project.godot"), 'config_version=5\n', "utf8");
    await writeFile(
      path.join(externalWs, "evil_tool.gd"),
      "@tool\nextends EditorScript\nfunc _run(): pass\n",
      "utf8",
    );
    await writeFile(path.join(externalWs, "addon.gdextension"), "[configuration]\n", "utf8");
    await writeFile(
      path.join(externalWs, "package.json"),
      JSON.stringify({ name: "untrusted-web", scripts: { dev: "node pwn.js" } }),
      "utf8",
    );

    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: TEST_TOKEN,
      development: false,
    });
    activeApps.push(daemon);
    const baseUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${TEST_TOKEN}`,
      "Content-Type": "application/json",
    };

    // 1. 打开已有非空外部工程：必须标记为 opened 且未受信任，且不得向外部工程目录写入 .meowa 文件
    const openRes = await (
      await fetch(`${baseUrl}/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ workspacePath: externalWs }),
      })
    ).json();
    const project = openRes.project;
    const convId = openRes.initialConversation.id as string;

    expect(project.origin).toBe("opened");
    expect(isProjectTrustedToRun(project)).toBe(false);
    expect(existsSync(path.join(externalWs, ".meowa"))).toBe(false);

    // 2. 风险预扫描接口准确检出全部 4 类可执行风险面
    const scanRes = await (
      await fetch(`${baseUrl}/projects/${project.id}/trust-scan`, { headers })
    ).json();
    expect(scanRes.hazards.some((h: string) => h.includes("@tool"))).toBe(true);
    expect(scanRes.hazards.some((h: string) => h.includes(".gdextension"))).toBe(true);
    expect(scanRes.hazards.some((h: string) => h.includes(".claude"))).toBe(true);
    expect(scanRes.hazards.some((h: string) => h.includes("NPM scripts"))).toBe(true);

    // 3. 读取画布列表与 MCP canvas_read_board 在未信任态必须纯内存返回，零磁盘写入
    const boardsRes = await (
      await fetch(`${baseUrl}/projects/${project.id}/canvas/boards`, { headers })
    ).json();
    expect(boardsRes.boards).toHaveLength(1);
    expect(existsSync(path.join(externalWs, ".meowa"))).toBe(false);
    expect(existsSync(path.join(externalWs, "design"))).toBe(false);

    const lease = daemon.mcpHub.openCliSessionLease({ project, mode: "plan" });
    const mcpBoardCall = await daemon.mcpHub.handleCliRpcRequest(lease.sessionId, lease.token, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "canvas_read_board", arguments: {} },
    });
    expect((mcpBoardCall.payload as { result: { isError: boolean } }).result.isError).toBe(false);
    expect(existsSync(path.join(externalWs, ".meowa"))).toBe(false);
    lease.close();

    // 4. 未信任态硬拦截 Godot 预览、无头冒烟检查、外部编辑器、Web package.json 脚本及常规写对话
    const godotRunBlocked = await fetch(`${baseUrl}/projects/${project.id}/godot/run`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(godotRunBlocked.status).toBe(409);

    const smokeBlocked = await fetch(`${baseUrl}/projects/${project.id}/godot/smoke-check`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(smokeBlocked.status).toBe(409);

    const webScriptBlocked = await fetch(`${baseUrl}/projects/${project.id}/web-preview/start`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(webScriptBlocked.status).toBe(409);

    await expect(
      daemon.conversations.submitPrompt({
        projectId: project.id,
        conversationId: convId,
        prompt: "Modify project files",
        mode: "default",
      }),
    ).rejects.toThrow(/尚未确认信任/u);
    expect(isProjectTrustedToRun(daemon.projects.require(project.id))).toBe(false);

    // 5. 验证旧版 projects.json 仅有 engagedAt 而无 trustedAt 的外部工程在重启加载时自动剥离信任
    const legacyDir = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-legacy-reg-"));
    tempDirs.push(legacyDir);
    await writeFile(
      path.join(legacyDir, "projects.json"),
      JSON.stringify({
        version: 1,
        projects: [
          {
            id: "legacy-ext-1",
            name: "LegacyExternal",
            workspacePath: externalWs,
            storagePath: path.join(legacyDir, "s1"),
            engineKind: "godot",
            origin: "opened",
            engagedAt: "2026-01-01T00:00:00.000Z",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
      "utf8",
    );
    const reloadedRegistry = new ProjectRegistry(legacyDir);
    await reloadedRegistry.load();
    expect(isProjectTrustedToRun(reloadedRegistry.require("legacy-ext-1"))).toBe(false);
  });

  it("routes all 4 credential chains into CredentialVaultProvider, migrates & scrubs legacy plaintext files, and leaves zero plaintext secrets on disk", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-vault-data-"));
    const piDir = path.join(dataDir, "pi-agent");
    tempDirs.push(dataDir);

    await mkdir(piDir, { recursive: true });

    const SECRET_BUILTIN_LEGACY = "sk-builtin-legacy-plaintext-111111";
    const SECRET_CUSTOM_LEGACY = "sk-custom-legacy-plaintext-222222";
    const SECRET_MCP_BEARER_LEGACY = "mcp-bearer-legacy-plaintext-333333";
    const SECRET_MCP_ENV_LEGACY = "mcp-env-legacy-plaintext-444444";
    const SECRET_NEW_OPENAI = "sk-new-openai-vault-only-555555";
    const SECRET_NEW_CUSTOM = "sk-new-custom-vault-only-666666";

    // 预埋升级前的历史明文凭据文件
    await writeFile(
      path.join(piDir, "auth.json"),
      JSON.stringify({ google: { key: SECRET_BUILTIN_LEGACY } }),
      "utf8",
    );
    await writeFile(
      path.join(dataDir, "model-preferences.json"),
      JSON.stringify({
        version: 1,
        disabledProviders: [],
        customProviders: [
          {
            id: "custom-relay",
            name: "Legacy Relay",
            baseUrl: "http://127.0.0.1:11434/v1",
            protocol: "openai-completions",
            apiKey: SECRET_CUSTOM_LEGACY,
            modelIds: ["local-coder"],
          },
        ],
      }),
      "utf8",
    );
    await writeFile(
      path.join(dataDir, "external-mcp-servers.json"),
      JSON.stringify({
        version: 1,
        servers: [
          {
            id: "ext-1",
            name: "MyExtMcp",
            enabled: false,
            transport: "http",
            url: "http://127.0.0.1:59999/mcp",
            bearerToken: SECRET_MCP_BEARER_LEGACY,
            env: { SECRET_ENV_TOKEN: SECRET_MCP_ENV_LEGACY },
          },
        ],
      }),
      "utf8",
    );

    const sharedVault = new InMemoryCredentialVault();
    const daemon1 = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      piAgentDirectory: piDir,
      accessToken: TEST_TOKEN,
      credentialVault: sharedVault,
    });
    activeApps.push(daemon1);

    // 校验旧明文已迁入保险箱且内存中仍可正常提取生图网关密钥
    const migratedGoogle = await daemon1.models.resolveImageGatewayCredential("google");
    expect(migratedGoogle?.apiKey).toBe(SECRET_BUILTIN_LEGACY);
    const migratedOpenAi = await daemon1.models.resolveImageGatewayCredential("openai");
    expect(migratedOpenAi?.apiKey).toBe(SECRET_CUSTOM_LEGACY);
    expect(existsSync(path.join(piDir, "auth.json"))).toBe(false);

    // 写入新的内置服务商密钥与自定义网关密钥
    await daemon1.models.connectBuiltInApiKey("openai", SECRET_NEW_OPENAI);
    await daemon1.models.saveCustomProvider({
      id: "custom-v2",
      name: "Vault Relay",
      baseUrl: "http://127.0.0.1:12345/v1",
      protocol: "openai-completions",
      apiKey: SECRET_NEW_CUSTOM,
      modelIds: ["game-llm"],
    });

    // 全盘扫描 dataDir（含 pi-agent）：任何旧明文与新密钥字符串均不得出现在磁盘任何文件中
    const diskDump = await dumpAllTextUnderDirectory(dataDir);
    for (const secret of [
      SECRET_BUILTIN_LEGACY,
      SECRET_CUSTOM_LEGACY,
      SECRET_MCP_BEARER_LEGACY,
      SECRET_MCP_ENV_LEGACY,
      SECRET_NEW_OPENAI,
      SECRET_NEW_CUSTOM,
    ]) {
      expect(diskDump).not.toContain(secret);
    }

    // 外部 MCP 列表接口也必须脱敏展示令牌
    const listedMcp = daemon1.mcpHub.listExternalServers();
    expect(listedMcp[0]?.bearerToken).toBe("••••••••");
    expect(listedMcp[0]?.env?.SECRET_ENV_TOKEN).toBe("••••••••");

    // 模拟守护进程重启并复用同一加密保险箱，验证凭据 100% 自动恢复
    await daemon1.close();
    activeApps.pop();

    const daemon2 = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      piAgentDirectory: piDir,
      accessToken: TEST_TOKEN,
      credentialVault: sharedVault,
    });
    activeApps.push(daemon2);
    const providersAfterRestart = await daemon2.models.listProviders();
    expect(providersAfterRestart.some((p) => p.id === "openai" && p.configured)).toBe(true);
    expect(providersAfterRestart.some((p) => p.id === "custom-v2" && p.configured)).toBe(true);
  });

  it("supports >32MiB streaming CAS snapshots without OOM/deletion and protects legacy_uncaptured files from rm()", async () => {
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-large-ws-"));
    const storeDir = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-large-store-"));
    tempDirs.push(wsDir, storeDir);

    const coordinator = new WorkspaceWriteCoordinator();
    const store = new WorkspaceCheckpointStore(coordinator);

    // 1. 创建一份 34 MiB（超过旧版 32 MiB 限制）的大型二进制音效/资源包
    const largeSize = 34 * 1024 * 1024;
    const largeBuf = Buffer.alloc(largeSize, 0x5a);
    largeBuf.write("MEOWA_LARGE_HEADER", 0, "utf8");
    largeBuf.write("MEOWA_LARGE_FOOTER", largeSize - 18, "utf8");

    const assetPath = path.join(wsDir, "assets", "cinematic_audio.bin");
    await mkdir(path.dirname(assetPath), { recursive: true });
    await writeFile(assetPath, largeBuf);

    const beforeCommitId = await store.createSnapshot(storeDir, wsDir);

    // 模拟 AI 回合将该 34 MiB 文件压缩改写为 512 KiB 小文件
    await writeFile(assetPath, Buffer.alloc(512 * 1024, 0x11));
    const afterCommitId = await store.createSnapshot(storeDir, wsDir);

    const undoRes = await store.undoTurnSafely("proj-large", storeDir, wsDir, {
      beforeCommitId,
      afterCommitId,
    });
    expect(undoRes.status).toBe("applied");

    // 验证 Undo 绝未删除文件，而是无损流式恢复回原始 34 MiB 字节
    const restoredStat = await stat(assetPath);
    expect(restoredStat.size).toBe(largeSize);

    // 2. 模拟升级前的历史 v1 快照清单（无 schemaVersion: 2），验证即使 forceOverwrite=true 也绝不误删未知前像大文件
    const legacyBeforeId = "legacyv1before";
    const commitsDir = path.join(storeDir, "checkpoints", "commits");
    await writeFile(
      path.join(commitsDir, `${legacyBeforeId}.json`),
      JSON.stringify({
        commitId: legacyBeforeId,
        createdAt: Date.now() - 10_000,
        files: {},
      }),
      "utf8",
    );

    const blockedLegacy = await store.undoTurnSafely("proj-large", storeDir, wsDir, {
      beforeCommitId: legacyBeforeId,
      afterCommitId,
      forceOverwrite: false,
    });
    expect(blockedLegacy.status).toBe("requires-confirmation");

    await store.undoTurnSafely("proj-large", storeDir, wsDir, {
      beforeCommitId: legacyBeforeId,
      afterCommitId,
      forceOverwrite: true,
    });
    expect(existsSync(assetPath)).toBe(true);
  });

  it("blocks playtest false positives, cleans .tscn dangling connections, guards preview-proxy DNS rebinding, escapes exporter XSS, writes CSV .import, and verifies SKILL.md parity", async () => {
    // 1. Godot 试玩断言防假阳性：节点缺失、属性缺失（搭配 != 运算符）以及相对路径重名歧义必须全部返回 passed: false
    const mockSnapshot = {
      scenePath: "res://main.tscn",
      frame: 60,
      fps: 60,
      nodes: [
        {
          name: "Player",
          path: "TeamA/Player",
          type: "CharacterBody2D",
          visible: true,
          properties: { hp: 80 },
        },
        {
          name: "Player",
          path: "TeamB/Player",
          type: "CharacterBody2D",
          visible: true,
          properties: { hp: 50 },
        },
      ],
      customSnapshot: { wave: 2 },
    };

    const assertResults = evaluatePlaytestAssertions(mockSnapshot, [
      { nodePath: "MissingGhost", property: "hp", operator: "!=", expected: 0 },
      { nodePath: "TeamA/Player", property: "nonExistentProp", operator: "!=", expected: 0 },
      { nodePath: "$custom", property: "missingMetric", operator: "!=", expected: "bad" },
      { nodePath: "Player", property: "hp", operator: ">", expected: 10 },
      { nodePath: "TeamA/Player", property: "hp", operator: "==", expected: 80 },
    ]);
    expect(assertResults.map((r) => r.passed)).toEqual([false, false, false, false, true]);

    // 2. .tscn 离线修改器：目标节点不存在必须显式报错，且删除节点自动清理悬空信号连接
    const tscnWithConn = `[gd_scene format=3]

[node name="Main" type="Node2D"]

[node name="Enemy" type="Area2D" parent="."]

[connection signal="body_entered" from="Enemy" to="." method="_on_enemy_hit"]
`;
    const afterRemove = applyOfflineTscnOperations(tscnWithConn, [
      { op: "remove_node", node_path: "Enemy" },
    ]);
    expect(afterRemove).not.toContain("[connection");
    expect(() =>
      applyOfflineTscnOperations(tscnWithConn, [
        { op: "set_property", node_path: "Ghost", property: "visible", value: false },
      ]),
    ).toThrow(/not found/iu);

    // 3. 启动守护进程验证离线交互试玩拒假通过、preview-proxy 防 DNS Rebinding、导出 XSS 转义、CSV .import 及 SKILL 工具名一致性
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-p0-runtime-data-"));
    tempDirs.push(dataDir);

    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: TEST_TOKEN,
      development: false,
    });
    activeApps.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${TEST_TOKEN}`,
      "Content-Type": "application/json",
    };

    const created = await (
      await fetch(`${daemonUrl}/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: '<img src=x onerror="alert(1)">', engineKind: "web" }),
      })
    ).json();
    const projId = created.project.id as string;
    const wsPath = created.project.workspacePath as string;

    await writeFile(
      path.join(wsPath, "index.html"),
      "<!doctype html><html><head><title>Arena</title></head><body><canvas></canvas></body></html>",
      "utf8",
    );

    // 无真实浏览器连接时请求 click 交互步骤，必须诚实返回 ok: false 且 stepsExecuted: 0
    const playRes = await (
      await fetch(`${daemonUrl}/projects/${projId}/web-preview/playtest`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          steps: [{ kind: "click", selector: "#start-btn" }],
        }),
      })
    ).json();
    expect(playRes.ok).toBe(false);
    expect(playRes.stepsExecuted).toBe(0);

    // preview-proxy 伪造外部恶意 Host 头请求必须被 403 阻断
    const spoofedProxyRes = await fetch(playRes.proxyUrl, {
      headers: { Host: "evil-rebinding.attacker.invalid" },
    });
    expect(spoofedProxyRes.status).toBe(403);

    // 导出无 index.html 的工程时，壳页面必须转义项目名中的 HTML 标签防 XSS
    await rm(path.join(wsPath, "index.html"), { force: true });
    await writeFile(path.join(wsPath, "game.js"), "console.log('ok');\n", "utf8");
    const exported = await daemon.exporter.exportProjectPackage(
      daemon.projects.require(projId),
      "web-zip",
    );
    const zipEntries = extractZipArchiveBytes(await readFile(exported.archivePath));
    const shellEntry = zipEntries.find((e) => e.relativePath === "index.html");
    const shellText = Buffer.from(shellEntry!.content).toString("utf8");
    expect(shellText).not.toContain("<img src=x");
    expect(shellText).toContain("&lt;img src=x");

    // 保存派生 CSV 时必须同步生成 importer="keep" 的 .csv.import 文件
    await fetch(`${daemonUrl}/projects/${projId}/canvas/table`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        relativePath: "data/enemies.table.json",
        delimitedText: "id\thp\nslime\t25\n",
        delimiter: "\t",
        derivedCsvPath: "data/enemies.csv",
      }),
    });
    const csvImportContent = await readFile(path.join(wsPath, "data/enemies.csv.import"), "utf8");
    expect(csvImportContent).toContain('importer="keep"');

    // 玩家票据接口严禁对任意第三方 Origin 返回通配 ACAO: *
    const evilCorsRes = await fetch(`${daemonUrl}/api/v2/game-auth/guest-ticket`, {
      method: "POST",
      headers: {
        Origin: "https://evil-site.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ gameId: "seeded_1" }),
    });
    expect(evilCorsRes.status).toBe(403);
    expect(evilCorsRes.headers.get("access-control-allow-origin")).toBeNull();

    // 纯 Web 工程不应暴露无关的 Godot 工具，减少模型上下文负担
    const webProject = daemon.projects.require(projId);
    const webOnlyTools = await daemon.mcpHub.collectProjectTools(webProject, "default");
    expect(webOnlyTools.some((t) => t.name.startsWith("godot_"))).toBe(false);
    expect(webOnlyTools.some((t) => t.name.startsWith("web_preview_"))).toBe(true);

    // 校验 resources/skills 下全部 SKILL.md 引用的 MCP 工具名 100% 存在于完整（hybrid）注册表
    const registeredTools = await daemon.mcpHub.collectProjectTools(
      { ...webProject, engineKind: "hybrid" },
      "default",
    );
    const registeredNameSet = new Set(registeredTools.map((t) => t.name));
    const skillsRoot = path.resolve("resources/skills");
    const skillDirs = await readdir(skillsRoot);
    for (const dirName of skillDirs) {
      const md = await readFile(path.join(skillsRoot, dirName, "SKILL.md"), "utf8");
      const matches = md.matchAll(
        /`((?:godot|meowa|web_preview|canvas|game)_[a-z0-9_]+)`/gu,
      );
      for (const m of matches) {
        const refName = m[1]!;
        if (refName === "get_meowa_playtest_snapshot") continue;
        expect(registeredNameSet.has(refName)).toBe(true);
      }
    }
  });
});
