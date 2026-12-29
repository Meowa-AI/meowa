// 项目预览自动分析器（Web / Godot / WebGL 导出 / 空外部目录）与右侧动态多标签工作台状态机测试
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { analyzeProjectPreviewCapabilities } from "../src/daemon/web-preview/project-preview-analyzer.js";
import type { ProjectState } from "../src/shared/contracts.js";
import type { ProjectPreviewAnalysis } from "../src/shared/preview-analysis.js";
import {
  closeOtherWorkbenchTabs,
  closeWorkbenchTab,
  closeWorkbenchTabsToRight,
  createEmptyNewTabState,
  nextWorkbenchTabId,
  normalizePreviewUrl,
  openNewLauncherTab,
  openOrFocusWorkbenchTab,
  patchWorkbenchTab,
  reconcileCanvasTabsWithDiskBoards,
  reorderWorkbenchTabs,
} from "../src/renderer/components/workbench-tabs.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];

afterEach(async () => {
  for (const d of activeDaemons.splice(0, activeDaemons.length)) {
    await d.close();
  }
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function makeProjectStub(overrides: Partial<ProjectState> & { workspacePath: string }): ProjectState {
  const now = new Date().toISOString();
  return {
    id: overrides.id ?? "proj_test",
    name: overrides.name ?? "Test Project",
    storagePath: overrides.storagePath ?? overrides.workspacePath,
    engineKind: overrides.engineKind ?? "godot",
    origin: overrides.origin ?? "opened",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Project Preview Analyzer: 按真实工作区文件结构自动识别预览类型", () => {
  it("纯 Vite / Phaser Web 工程即便历史 engineKind 标记为 godot 也自动推荐 web 且不暴露 Godot", async () => {
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-preview-vite-"));
    tempDirs.push(wsDir);
    await writeFile(
      path.join(wsDir, "package.json"),
      JSON.stringify({
        name: "paw-fishing",
        scripts: { dev: "vite" },
        dependencies: { phaser: "^3.80.0" },
        devDependencies: { vite: "^6.0.0" },
      }),
      "utf8",
    );
    await writeFile(path.join(wsDir, "bun.lock"), "", "utf8");

    const analysis = await analyzeProjectPreviewCapabilities(
      makeProjectStub({ workspacePath: wsDir, engineKind: "godot", origin: "opened" }),
    );
    expect(analysis.recommendedType).toBe("web");
    expect(analysis.detectedTypes).toEqual(["web"]);
    expect(analysis.godot.detected).toBe(false);
    expect(analysis.web.detected).toBe(true);
    expect(analysis.web.frameworkLabel).toBe("Vite · Phaser");
    expect(analysis.web.packageRunner).toBe("bun");
    expect(analysis.web.missingNodeModules).toBe(true);
  });

  it("纯静态 HTML5 工程自动识别为 web 并记录候选静态目录", async () => {
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-preview-html-"));
    tempDirs.push(wsDir);
    await writeFile(
      path.join(wsDir, "index.html"),
      "<!doctype html><html><body><canvas></canvas></body></html>",
      "utf8",
    );

    const analysis = await analyzeProjectPreviewCapabilities(
      makeProjectStub({ workspacePath: wsDir, engineKind: "godot", origin: "opened" }),
    );
    expect(analysis.recommendedType).toBe("web");
    expect(analysis.detectedTypes).toEqual(["web"]);
    expect(analysis.web.staticDirectories).toContain(".");
    expect(analysis.godot.detected).toBe(false);
  });

  it("子目录含 project.godot 的工程自动识别为 godot，带 build/web WebGL 导出时双候选但优先 godot", async () => {
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-preview-godot-"));
    tempDirs.push(wsDir);
    await mkdir(path.join(wsDir, "game"), { recursive: true });
    await writeFile(
      path.join(wsDir, "game", "project.godot"),
      'config_version=5\n[application]\nconfig/name="CaveRunner"\n',
      "utf8",
    );
    await mkdir(path.join(wsDir, "build", "web"), { recursive: true });
    await writeFile(path.join(wsDir, "build", "web", "index.html"), "<html></html>", "utf8");
    await writeFile(path.join(wsDir, "build", "web", "game.pck"), Buffer.from("GDPC"));

    const analysis = await analyzeProjectPreviewCapabilities(
      makeProjectStub({ workspacePath: wsDir, engineKind: "hybrid", origin: "opened" }),
    );
    expect(analysis.recommendedType).toBe("godot");
    expect(analysis.detectedTypes).toEqual(["godot", "web"]);
    expect(analysis.godot.detected).toBe(true);
    expect(analysis.godot.projects[0]?.relativePath).toBe("game");
    expect(analysis.web.hasGodotWebGlExport).toBe(true);
  });

  it("外部打开的非标空目录返回 none（绝不硬编码默认 Godot），并通过 REST 路由稳定暴露", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-preview-api-data-"));
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-preview-empty-"));
    tempDirs.push(dataDir, wsDir);
    await writeFile(path.join(wsDir, "README.md"), "# Notes\n", "utf8");

    const token = "meowa-preview-analysis-token-1234567890";
    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    activeDaemons.push(daemon);
    const baseUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const createRes = await fetch(`${baseUrl}/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspacePath: wsDir, mustExist: true }),
    });
    expect(createRes.status).toBe(200);
    const { project } = (await createRes.json()) as { project: { id: string } };

    const analysisRes = await fetch(`${baseUrl}/projects/${project.id}/preview-analysis`, {
      headers,
    });
    expect(analysisRes.status).toBe(200);
    const body = (await analysisRes.json()) as ProjectPreviewAnalysis;
    expect(body.recommendedType).toBe("none");
    expect(body.detectedTypes).toEqual([]);
    expect(body.godot.detected).toBe(false);
    expect(body.web.detected).toBe(false);
  });
});

describe("Workbench Multi-Tab State Machine: Codex 风格新建标签页与多画布/多文档管理", () => {
  it("支持多画布、多策划文档、策划立项与自定义 URL 预览标签并存，关闭最后一个自动回落新标签页", () => {
    let state = createEmptyNewTabState();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]?.kind).toBe("new-tab");

    // 从新标签页打开主画布：原地替换空新标签页
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("canvas"),
      kind: "canvas",
      boardId: "main",
      title: "主画布",
    });
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]?.kind).toBe("canvas");

    // 点击 + 新建标签页，并再打开第二个本地子画布
    state = openNewLauncherTab(state);
    expect(state.tabs).toHaveLength(2);
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("canvas"),
      kind: "canvas",
      boardId: "board_2",
      title: "画布 2",
    });
    expect(state.tabs).toHaveLength(2);
    expect(state.tabs.filter((t) => t.kind === "canvas")).toHaveLength(2);

    // 连续打开两篇不同策划文档与一个策划立项标签
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("document"),
      kind: "document",
      relativePath: "design/gdd.md",
      title: "gdd.md",
    });
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("document"),
      kind: "document",
      relativePath: "design/combat.md",
      title: "combat.md",
    });
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("planner"),
      kind: "planner",
      title: "策划与立项",
    });
    expect(state.tabs).toHaveLength(5);

    // 重复打开已存在的文档时聚焦原标签不重复创建
    const beforeLen = state.tabs.length;
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("document"),
      kind: "document",
      relativePath: "design/gdd.md",
      title: "gdd.md",
    });
    expect(state.tabs).toHaveLength(beforeLen);
    expect(state.tabs.find((t) => t.id === state.activeTabId)?.kind).toBe("document");

    // 同时打开自动游戏预览与自定义 URL 预览
    state = openOrFocusWorkbenchTab(state, {
      id: nextWorkbenchTabId("preview"),
      kind: "preview",
      title: "游戏预览",
      modePreference: "auto",
    });
    const urlTabId = nextWorkbenchTabId("preview");
    state = openOrFocusWorkbenchTab(
      state,
      {
        id: urlTabId,
        kind: "preview",
        title: "localhost:5173",
        modePreference: "url",
        customUrl: "http://localhost:5173/",
      },
      { allowDuplicate: true },
    );
    expect(state.tabs.filter((t) => t.kind === "preview")).toHaveLength(2);

    // 更新标签标题
    state = patchWorkbenchTab(state, urlTabId, (t) =>
      t.kind === "preview" ? { ...t, title: "127.0.0.1:3000" } : t,
    );
    const patchedUrlTab = state.tabs.find((t) => t.id === urlTabId);
    expect(patchedUrlTab?.kind === "preview" ? patchedUrlTab.title : null).toBe("127.0.0.1:3000");

    // 逐个关闭全部标签后，自动保留一个干净的新标签页
    while (state.tabs.length > 1) {
      state = closeWorkbenchTab(state, state.activeTabId);
    }
    state = closeWorkbenchTab(state, state.activeTabId);
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]?.kind).toBe("new-tab");
  });

  it("支持 LibTV 风格标签拖拽重排、关闭其他标签与关闭右侧标签", () => {
    let state = createEmptyNewTabState();
    const id1 = nextWorkbenchTabId("canvas");
    const id2 = nextWorkbenchTabId("canvas");
    const id3 = nextWorkbenchTabId("canvas");
    state = openOrFocusWorkbenchTab(state, { id: id1, kind: "canvas", boardId: "main", title: "画布 1" });
    state = openOrFocusWorkbenchTab(state, { id: id2, kind: "canvas", boardId: "b2", title: "画布 2" });
    state = openOrFocusWorkbenchTab(state, { id: id3, kind: "canvas", boardId: "b3", title: "画布 3" });
    expect(state.tabs.map((t) => t.id)).toEqual([id1, id2, id3]);

    // 将画布 3 拖到画布 1 之前
    state = reorderWorkbenchTabs(state, id3, id1, "before");
    expect(state.tabs.map((t) => t.id)).toEqual([id3, id1, id2]);

    // 将画布 3 拖到画布 1 之后
    state = reorderWorkbenchTabs(state, id3, id1, "after");
    expect(state.tabs.map((t) => t.id)).toEqual([id1, id3, id2]);

    // 关闭画布 1 右侧全部标签
    const rightClosed = closeWorkbenchTabsToRight(state, id1);
    expect(rightClosed.tabs.map((t) => t.id)).toEqual([id1]);
    expect(rightClosed.activeTabId).toBe(id1);

    // 关闭除画布 3 外的其他标签
    const othersClosed = closeOtherWorkbenchTabs(state, id3);
    expect(othersClosed.tabs.map((t) => t.id)).toEqual([id3]);
    expect(othersClosed.activeTabId).toBe(id3);
  });

  it("reconcileCanvasTabsWithDiskBoards 自动清理磁盘已不存在的幽灵画布标签并平滑回切有效画布", () => {
    const mainTabId = nextWorkbenchTabId("canvas");
    const ghostTabId = nextWorkbenchTabId("canvas");
    const plannerTabId = nextWorkbenchTabId("planner");

    // 场景 1：激活标签「画布 2」指向磁盘已删除的 boardId，对账后应移除幽灵标签并平滑切回已打开的 main 主画布
    const withGhost = {
      tabs: [
        { id: mainTabId, kind: "canvas" as const, boardId: "main", title: "旧主画布标题" },
        { id: ghostTabId, kind: "canvas" as const, boardId: "board_deleted_2", title: "画布 2" },
        { id: plannerTabId, kind: "planner" as const, title: "策划与立项" },
      ],
      activeTabId: ghostTabId,
    };

    const reconciled = reconcileCanvasTabsWithDiskBoards(withGhost, [
      { id: "main", title: "lumina_pawfishing Main Canvas" },
      { id: "board_3", title: "画布 3" },
    ]);
    expect(reconciled.tabs.map((t) => t.id)).toEqual([mainTabId, plannerTabId]);
    expect(reconciled.activeTabId).toBe(mainTabId);
    expect(reconciled.tabs[0]?.kind === "canvas" ? reconciled.tabs[0].title : null).toBe(
      "lumina_pawfishing Main Canvas",
    );

    // 再次对账无变化时保持原对象引用不触发多余渲染
    const unchanged = reconcileCanvasTabsWithDiskBoards(reconciled, [
      { id: "main", title: "lumina_pawfishing Main Canvas" },
      { id: "board_3", title: "画布 3" },
    ]);
    expect(unchanged).toBe(reconciled);

    // 场景 2：所有已打开标签均为已失效画布时，自动回落打开磁盘上的主画布
    const onlyGhost = {
      tabs: [{ id: ghostTabId, kind: "canvas" as const, boardId: "board_gone", title: "画布 2" }],
      activeTabId: ghostTabId,
    };
    const recovered = reconcileCanvasTabsWithDiskBoards(onlyGhost, [
      { id: "main", title: "Main Canvas" },
    ]);
    expect(recovered.tabs).toHaveLength(1);
    expect(recovered.tabs[0]?.kind).toBe("canvas");
    expect(recovered.tabs[0]?.kind === "canvas" ? recovered.tabs[0].boardId : null).toBe("main");
    expect(recovered.activeTabId).toBe(recovered.tabs[0]?.id);
  });

  it("normalizePreviewUrl 规范化本地开发地址并严格拦截危险协议", () => {
    expect(normalizePreviewUrl("localhost:5173")).toBe("http://localhost:5173/");
    expect(normalizePreviewUrl("127.0.0.1:8080/game")).toBe("http://127.0.0.1:8080/game");
    expect(normalizePreviewUrl("https://example.com/demo")).toBe("https://example.com/demo");
    expect(normalizePreviewUrl("javascript:alert(1)")).toBeNull();
    expect(normalizePreviewUrl("file:///C:/Windows/win.ini")).toBeNull();
    expect(normalizePreviewUrl("data:text/html,<h1>hi</h1>")).toBeNull();
    expect(normalizePreviewUrl("player.gd")).toBeNull();
  });
});
