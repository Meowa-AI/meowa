// M0 & M1a 安全信任边界、Canonical 画布正交契约与社区沙箱域名隔离单元测试
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  consumeStartupAccessToken,
  verifyIncomingRequestAuth,
  type DaemonAuthPolicy,
} from "../src/daemon/access.js";
import { createMeowaDaemonApp } from "../src/daemon/app.js";
import { ENV_KEYS } from "../src/shared/brand.js";
import { isRegisteredCanvasNodeType } from "../src/shared/canvas-contract.js";
import { assertIsolatedGameSandboxOrigin } from "../src/shared/cloud-v2-contract.js";

describe("Daemon 安全鉴权与防 DNS Rebinding / 跨源探测守卫", () => {
  const prodPolicy: DaemonAuthPolicy = {
    accessToken: "prod-secret-token-with-high-entropy-123456",
    development: false,
    allowedOrigins: new Set(["file://"]),
  };

  it("生产模式下缺失启动令牌时必须拒绝启动", async () => {
    const env: NodeJS.ProcessEnv = {};
    await expect(
      consumeStartupAccessToken(env, Readable.from([]), false),
    ).rejects.toThrow(/缺少强制访问令牌/u);
  });

  it("通过一次性 stdin 注入令牌后立即清除环境变量痕迹", async () => {
    const env: NodeJS.ProcessEnv = {
      [ENV_KEYS.daemonTokenStdin]: "1",
      [ENV_KEYS.daemonToken]: "leftover",
    };
    const token = await consumeStartupAccessToken(
      env,
      Readable.from(["secure-random-token-abcdef1234567890"]),
      false,
    );
    expect(token).toBe("secure-random-token-abcdef1234567890");
    expect(env[ENV_KEYS.daemonToken]).toBeUndefined();
    expect(env[ENV_KEYS.daemonTokenStdin]).toBeUndefined();
  });

  it("拦截外部域名 Host 头（防御 DNS Rebinding）", () => {
    const res = verifyIncomingRequestAuth(
      {
        url: "/projects",
        headers: {
          host: "attacker-rebind.com:43210",
          authorization: `Bearer ${prodPolicy.accessToken}`,
        },
      },
      prodPolicy,
    );
    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(403);
  });

  it("拦截未授权网页或社区沙箱域的跨源 Origin 请求", () => {
    const res = verifyIncomingRequestAuth(
      {
        url: "/projects",
        headers: {
          host: "127.0.0.1:43210",
          origin: "https://abcd1234.meowaplay.com",
          authorization: `Bearer ${prodPolicy.accessToken}`,
        },
      },
      prodPolicy,
    );
    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(403);
  });

  it("放行携带正确高熵令牌的本机回环请求，拦截错误令牌", () => {
    const bad = verifyIncomingRequestAuth(
      {
        url: "/projects",
        headers: {
          host: "127.0.0.1:43210",
          authorization: "Bearer wrong-token",
        },
      },
      prodPolicy,
    );
    expect(bad.ok).toBe(false);
    expect(bad.statusCode).toBe(401);

    const good = verifyIncomingRequestAuth(
      {
        url: "/projects",
        headers: {
          host: "127.0.0.1:43210",
          authorization: `Bearer ${prodPolicy.accessToken}`,
        },
      },
      prodPolicy,
    );
    expect(good.ok).toBe(true);
    expect(good.statusCode).toBe(200);
  });

  it("跨源 CORS 预检（OPTIONS）放行白名单 Origin 且拦截未授权来源与非法 Host", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "meowa-cors-test-"));
    const existingWorkspace = path.join(tempDir, "local-game");
    const dataDir = path.join(tempDir, "daemon-data");
    await mkdir(existingWorkspace, { recursive: true });

    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: prodPolicy.accessToken,
      development: false,
      allowedOrigins: ["http://127.0.0.1:43220", "file://", "null"],
    });

    try {
      // 1. 桌面端渲染进程发送不带 Authorization 头的 CORS 预检请求必须返回 204 与 CORS 头
      for (const allowedOrigin of ["http://127.0.0.1:43220", "file://", "null"]) {
        const preflight = await daemon.fastify.inject({
          method: "OPTIONS",
          url: "/projects",
          headers: {
            host: "127.0.0.1:54321",
            origin: allowedOrigin,
            "access-control-request-method": "POST",
            "access-control-request-headers": "authorization, content-type",
          },
        });
        expect(preflight.statusCode).toBe(204);
        expect(preflight.headers["access-control-allow-origin"]).toBe(allowedOrigin);
        expect(preflight.headers["access-control-allow-headers"]).toContain("Authorization");
        expect(preflight.headers["access-control-allow-methods"]).toContain("POST");
      }

      // 2. 未授权外部 Origin 发送 OPTIONS 预检仍必须返回 403 且禁止下发 ACAO 头
      const evilOriginPreflight = await daemon.fastify.inject({
        method: "OPTIONS",
        url: "/projects",
        headers: {
          host: "127.0.0.1:54321",
          origin: "https://abcd1234.meowaplay.com",
          "access-control-request-method": "POST",
        },
      });
      expect(evilOriginPreflight.statusCode).toBe(403);
      expect(evilOriginPreflight.headers["access-control-allow-origin"]).toBeUndefined();

      // 3. 非法 Host（DNS Rebinding）发送 OPTIONS 预检仍必须返回 403
      const evilHostPreflight = await daemon.fastify.inject({
        method: "OPTIONS",
        url: "/projects",
        headers: {
          host: "attacker-rebind.com:54321",
          origin: "http://127.0.0.1:43220",
          "access-control-request-method": "POST",
        },
      });
      expect(evilHostPreflight.statusCode).toBe(403);
      expect(evilHostPreflight.headers["access-control-allow-origin"]).toBeUndefined();

      // 4. 预检通过后，携带 Bearer 令牌打开本地项目目录（POST /projects）成功并返回 CORS 头
      const openProjectRes = await daemon.fastify.inject({
        method: "POST",
        url: "/projects",
        headers: {
          host: "127.0.0.1:54321",
          origin: "http://127.0.0.1:43220",
          authorization: `Bearer ${prodPolicy.accessToken}`,
          "content-type": "application/json",
        },
        payload: {
          workspacePath: existingWorkspace,
          mustExist: true,
        },
      });
      expect(openProjectRes.statusCode).toBe(200);
      expect(openProjectRes.headers["access-control-allow-origin"]).toBe("http://127.0.0.1:43220");
      const body = openProjectRes.json() as { project?: { workspacePath?: string } };
      expect(body.project?.workspacePath).toBe(existingWorkspace);
    } finally {
      await daemon.close();
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Canonical 画布节点正交注册表与社区独立沙箱域名铁律", () => {
  it("认可网页端 13 种标准类型及正式登记的 document/table/scene-entry，对未知类型执行 fail-closed", () => {
    expect(isRegisteredCanvasNodeType("image")).toBe(true);
    expect(isRegisteredCanvasNodeType("spine")).toBe(true);
    expect(isRegisteredCanvasNodeType("ui")).toBe(true);
    expect(isRegisteredCanvasNodeType("workflow-node")).toBe(true);
    expect(isRegisteredCanvasNodeType("document")).toBe(true);
    expect(isRegisteredCanvasNodeType("table")).toBe(true);
    expect(isRegisteredCanvasNodeType("scene-entry")).toBe(true);

    // 严禁旧玩具画板私有枚举或违规伪类型混入
    expect(isRegisteredCanvasNodeType("gdd")).toBe(false);
    expect(isRegisteredCanvasNodeType("component-sheet")).toBe(false);
    expect(isRegisteredCanvasNodeType("frame-sheet")).toBe(false);
  });

  it("阻断与 meowa.ai 或 meowart.ai 共享可注册根域名的游戏托管地址，放行独立沙箱根域名", () => {
    const protectedOrigins = ["https://meowa.ai", "https://api.meowart.ai"];

    expect(() =>
      assertIsolatedGameSandboxOrigin("https://meowa.ai/play/123", protectedOrigins),
    ).toThrow(/安全阻断/u);

    expect(() =>
      assertIsolatedGameSandboxOrigin("https://game123.meowa.ai", protectedOrigins),
    ).toThrow(/安全阻断/u);

    const safe = assertIsolatedGameSandboxOrigin(
      "https://9f86d081884c7d659a2feaa0c55ad015.meowaplay.com",
      protectedOrigins,
    );
    expect(safe.hostname).toBe("9f86d081884c7d659a2feaa0c55ad015.meowaplay.com");
  });
});
