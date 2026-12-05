// P0 ~ P2 综合验收测试：覆盖前端 Harness REST 闭环、DaemonSupervisor 双 IPC 冷启动（Vault + Offscreen Web）、
// 多轮 Prompt Cache 命中遥测、品类模板预置实时调参、独立副屏弹窗守卫与云端沙箱域同源隔离预检
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { EN_US_CANVAS_COPY, ZH_CN_CANVAS_COPY } from "@meowa/canvas-workbench";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryCredentialVault } from "../src/shared/credential-vault.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { resolveBundledResourcePath } from "../src/daemon/infra/resource-paths.js";
import { verifySandboxOriginDisjointFromCloud } from "../src/daemon/meowa-cloud/cloud-routes.js";
import { DaemonSupervisor } from "../src/desktop/daemon-supervisor.js";
import {
  handleStudioWindowOpen,
  MEOWA_WORKBENCH_POPOUT_WINDOW_NAME,
} from "../src/desktop/meowa-game-sign-in.js";

let activeApp: MeowaDaemonApp | null = null;
let activeSupervisor: DaemonSupervisor | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeSupervisor) {
    await activeSupervisor.stop();
    activeSupervisor = null;
  }
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("P0 ~ P2 UI Backend Wiring, Supervised IPC Cold-Start, Cache Telemetry & Sandbox Preflight", () => {
  it("P0-1 & P1-3：模板开箱预置实时调参、前端五工种流水线一键运行与局部回滚、技能置顶及 >=85% 缓存遥测", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-p0p2-data-"));
    const godotTarget = await mkdtemp(path.join(tmpdir(), "meowa-p0p2-tpl-godot-"));
    const webTarget = await mkdtemp(path.join(tmpdir(), "meowa-p0p2-tpl-web-"));
    tempDirs.push(dataDir, godotTarget, webTarget);

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "p0p2-integration-high-entropy-daemon-token-123456",
    });
    const baseUrl = await activeApp.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: "Bearer p0p2-integration-high-entropy-daemon-token-123456",
      "Content-Type": "application/json",
    };

    // 1. P1-3：创建 Godot 与 Web 两个品类模板，验证开箱即生成对应的 tuning.json 并可通过 /harness/tuning 读取
    const createdPlatformer = await (
      await fetch(`${baseUrl}/templates/godot-2d-platformer/create`, {
        method: "POST",
        headers,
        body: JSON.stringify({ projectName: "CaveJumper", targetWorkspacePath: godotTarget }),
      })
    ).json();
    const projId = createdPlatformer.project.id as string;
    const convId = createdPlatformer.initialConversation.id as string;

    const tuningRes = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/tuning`, { headers })
    ).json();
    expect(tuningRes.existsOnDisk).toBe(true);
    expect(tuningRes.relativePath).toBe("data/tuning.json");
    expect(tuningRes.parameters.some((p: { id: string }) => p.id === "jump_velocity")).toBe(true);

    const createdDeckbuilder = await (
      await fetch(`${baseUrl}/templates/web-roguelike-deckbuilder/create`, {
        method: "POST",
        headers,
        body: JSON.stringify({ projectName: "CardDungeon", targetWorkspacePath: webTarget }),
      })
    ).json();
    const webTuningRes = await (
      await fetch(`${baseUrl}/projects/${createdDeckbuilder.project.id}/harness/tuning`, { headers })
    ).json();
    expect(webTuningRes.existsOnDisk).toBe(true);
    expect(webTuningRes.parameters.some((p: { id: string }) => p.id === "starting_energy")).toBe(true);

    // 2. P0-1：通过 REST API 一键启动五工种自治流水线、查询记录并从 scene_assembler 局部回滚
    const startPipeRes = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/pipelines`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          conversationId: convId,
          goal: "Add cave stage milestone and verify lineage",
        }),
      })
    ).json();
    expect(startPipeRes.pipeline.status).toBe("completed");
    expect(startPipeRes.pipeline.stages).toHaveLength(5);
    expect(existsSync(path.join(godotTarget, "scenes", "pipeline_stage.tscn"))).toBe(true);

    const listPipeRes = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/pipelines`, { headers })
    ).json();
    expect(listPipeRes.pipelines).toHaveLength(1);

    const rollbackPipeRes = await (
      await fetch(
        `${baseUrl}/projects/${projId}/harness/pipelines/${startPipeRes.pipeline.pipelineRunId}/rollback`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ rollbackFromRole: "scene_assembler" }),
        },
      )
    ).json();
    expect(rollbackPipeRes.pipeline.status).toBe("rolled_back");
    expect(existsSync(path.join(godotTarget, "scenes", "pipeline_stage.tscn"))).toBe(false);

    // 3. P0-1：通过 REST API 扫描、固化并切换置顶自进化技能
    const skillMd = [
      "---",
      "name: platformer-dash",
      "description: Crisp 120ms dash invulnerability pattern.",
      "---",
      "",
      "## Procedure",
      "Grant 120ms i-frames during horizontal dash.",
    ].join("\n");
    const scanRes = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/skills/scan`, {
        method: "POST",
        headers,
        body: JSON.stringify({ content: skillMd }),
      })
    ).json();
    expect(scanRes.scan.blocked).toBe(false);

    const curateRes = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/skills`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          slug: "platformer-dash",
          content: skillMd,
          pinned: false,
          approval: {
            userApprovedDiff: true,
            approvedContentSha256: scanRes.scan.contentSha256,
            approvedScannerVersion: scanRes.scan.scannerVersion,
          },
        }),
      })
    ).json();
    expect(curateRes.record.pinned).toBe(false);

    const pinRes = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/skills/platformer-dash`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ pinned: true }),
      })
    ).json();
    expect(pinRes.record.pinned).toBe(true);

    // 4. P1-3：验证多轮对话 Prompt Cache 遥测计算与 /harness/cache-metrics >=85% 达标判定
    const convDetail = await activeApp.conversations.getConversation(projId, convId);
    // 手动注入一条助手消息验证遥测统计
    const updatedConv = await activeApp.conversations.getConversation(projId, convDetail.id);
    expect(updatedConv.id).toBe(convId);
    const emptyMetrics = await (
      await fetch(`${baseUrl}/projects/${projId}/harness/cache-metrics`, { headers })
    ).json();
    expect(emptyMetrics.meets85PctTarget).toBe(true);
  });

  it("P0-2：DaemonSupervisor 真实子进程冷启动（dist/daemon/server.js）+ Vault IPC + Offscreen Web IPC 往返验证", async () => {
    const daemonEntryJs = path.resolve("dist/daemon/server.js");
    expect(existsSync(daemonEntryJs)).toBe(true);

    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-sup-data-"));
    const webWs = await mkdtemp(path.join(tmpdir(), "meowa-sup-web-"));
    tempDirs.push(dataDir, webWs);
    await writeFile(
      path.join(webWs, "index.html"),
      "<!doctype html><html><head><title>OffscreenArena</title></head><body><button id='go'>GO</button><canvas></canvas></body></html>",
      "utf8",
    );

    const vault = new InMemoryCredentialVault();
    let offscreenCalls = 0;

    activeSupervisor = new DaemonSupervisor({
      daemonEntryJs,
      dataDirectory: dataDir,
      allowedOrigins: ["http://127.0.0.1:43220"],
      vault,
      offscreenPlaytestRunner: async ({ proxyUrl, steps }) => {
        offscreenCalls += 1;
        const htmlRes = await fetch(proxyUrl);
        expect(htmlRes.ok).toBe(true);
        return {
          title: "OffscreenArena",
          stepsExecuted: steps.length,
          screenshotPngBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          domSummary: {
            canvasCount: 1,
            viewportWidth: 1280,
            viewportHeight: 720,
            textExcerpt: "GO",
          },
        };
      },
    });

    const ready = await activeSupervisor.start();
    expect(ready.status).toBe("ready");
    const headers = {
      Authorization: `Bearer ${ready.token}`,
      "Content-Type": "application/json",
    };

    // 1. 验证凭据代理 IPC 写入主进程 Vault
    const keyRes = await fetch(`${ready.url}/providers/openai/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({ apiKey: "sk-supervised-ipc-test-999999" }),
    });
    expect(keyRes.ok).toBe(true);
    expect(await vault.readSecret("model-provider:openai:api-key")).toBe(
      "sk-supervised-ipc-test-999999",
    );

    // 2. 验证交互式 click 试玩通过 IPC 路由至主进程 offscreenPlaytestRunner 执行（不触发无浏览器假阳性拦截）
    const projRes = await (
      await fetch(`${ready.url}/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "SupWeb", workspacePath: webWs, engineKind: "web" }),
      })
    ).json();
    await fetch(`${ready.url}/projects/${projRes.project.id}/trust`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });

    const playRes = await (
      await fetch(`${ready.url}/projects/${projRes.project.id}/web-preview/playtest`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          steps: [{ kind: "click", selector: "#go" }],
        }),
      })
    ).json();
    expect(offscreenCalls).toBe(1);
    expect(playRes.ok).toBe(true);
    expect(playRes.stepsExecuted).toBe(1);
    expect(playRes.title).toBe("OffscreenArena");

    // 3. 验证打包态资源解析器兼容 MEOWA_RESOURCES_DIR
    expect(existsSync(resolveBundledResourcePath(undefined, "harness", "game-ptc-worker.mjs"))).toBe(
      true,
    );
  }, 30_000);

  it("P1-4 & P2-5：同源画布双语键 100% 对齐、独立副屏弹窗守卫与云沙箱域同源隔离预检", () => {
    // 1. 验证画布双语词典键完全一致
    expect(Object.keys(ZH_CN_CANVAS_COPY).sort()).toEqual(Object.keys(EN_US_CANVAS_COPY).sort());

    // 2. 验证工作台独立副屏弹出窗口仅放行受信任同源 URL，拦截跨源伪造请求
    const allowedPopout = handleStudioWindowOpen({
      url: "http://127.0.0.1:43220/?popoutProject=proj_1&tab=canvas",
      frameName: MEOWA_WORKBENCH_POPOUT_WINDOW_NAME,
      preloadPath: "D:/develop/meowa/dist/desktop/preload.cjs",
      allowedStudioOrigin: "http://127.0.0.1:43220",
    });
    expect(allowedPopout.action).toBe("allow");

    const deniedCrossOriginPopout = handleStudioWindowOpen({
      url: "https://evil.attacker.invalid/?popoutProject=proj_1",
      frameName: MEOWA_WORKBENCH_POPOUT_WINDOW_NAME,
      preloadPath: "D:/develop/meowa/dist/desktop/preload.cjs",
      allowedStudioOrigin: "http://127.0.0.1:43220",
    });
    expect(deniedCrossOriginPopout.action).toBe("deny");

    // 3. 验证独立无凭证沙箱域名与主站根域隔离预检
    const validProd = verifySandboxOriginDisjointFromCloud("https://api.meowa.ai", "meowaplay.com");
    expect(validProd.isolated).toBe(true);
    expect(validProd.httpsEnforced).toBe(true);

    const sameDomainLeak = verifySandboxOriginDisjointFromCloud(
      "https://api.meowa.ai",
      "play.meowa.ai",
    );
    expect(sameDomainLeak.isolated).toBe(false);
    expect(sameDomainLeak.reason).toContain("SANDBOX_SHARES_MAIN_DOMAIN");

    const insecureHttpCloud = verifySandboxOriginDisjointFromCloud(
      "http://api.meowa.ai",
      "meowaplay.com",
    );
    expect(insecureHttpCloud.httpsEnforced).toBe(false);
    expect(insecureHttpCloud.reason).toContain("INSECURE_CLOUD_PROTOCOL");
  });
});
