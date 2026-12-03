// M0 & M1a 安全信任边界、Canonical 画布正交契约与社区沙箱域名隔离单元测试
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  consumeStartupAccessToken,
  verifyIncomingRequestAuth,
  type DaemonAuthPolicy,
} from "../src/daemon/access.js";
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
