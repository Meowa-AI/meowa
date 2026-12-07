// 注册桌面端 Meowa Cloud PKCE 授权、积分查询、云画布读取、V2 异步资产管线与本地媒体代理 REST 路由
import type { FastifyInstance } from "fastify";
import type {
  BaseImageSourceKind,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import { DEFAULT_GAME_SANDBOX_DOMAIN } from "../../shared/publish-contract.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { AssetMaterializer } from "./asset-materializer.js";
import type { MultiSourceImageRouter } from "./image-router.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";
import type { MeowaCloudV2Client } from "./v2-client.js";

export interface RegisterMeowaCloudRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly cloudAuth: MeowaCloudAuthManager;
  readonly cloudClient: MeowaCloudV2Client;
  readonly materializer: AssetMaterializer;
  readonly imageRouter: MultiSourceImageRouter;
}

export function registerMeowaCloudRoutes(
  app: FastifyInstance,
  options: RegisterMeowaCloudRoutesOptions,
): void {
  const { projects, cloudAuth, cloudClient, materializer, imageRouter } = options;

  app.get<{ Querystring: { refresh?: string } }>("/cloud/account", async (request) =>
    cloudAuth.getStatus(request.query.refresh === "1"),
  );

  app.put<{ Body?: { cloudBaseUrl?: string } }>("/cloud/base-url", async (request, reply) => {
    try {
      if (!request.body?.cloudBaseUrl) {
        return reply.code(400).send({ error: "Missing cloudBaseUrl" });
      }
      return await cloudAuth.setCloudBaseUrl(request.body.cloudBaseUrl);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Body?: { deviceName?: string } }>("/cloud/auth/pkce/start", async (request, reply) => {
    try {
      return await cloudAuth.startPkceSignInFlow(request.body?.deviceName);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Body?: { apiKey?: string; cloudBaseUrl?: string; accountEmail?: string } }>(
    "/cloud/auth/api-key",
    async (request, reply) => {
      try {
        // accountEmail 仅用于展示账号名，类型不符时忽略
        const accountEmail =
          typeof request.body?.accountEmail === "string" ? request.body.accountEmail : undefined;
        const status = await cloudAuth.connectManualApiKey(
          request.body?.apiKey ?? "",
          request.body?.cloudBaseUrl,
          accountEmail,
        );
        materializer.recoverPendingJobsInBackground();
        return status;
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post("/cloud/auth/logout", async () => cloudAuth.disconnect());

  // P2：云端 V2 网关协议安全与独立无凭证沙箱域（*.meowaplay.com）同源隔离预检
  app.post<{
    Body?: { sandboxDomain?: string; probeNetwork?: boolean };
  }>("/cloud/preflight", async (request) => {
    const status = await cloudAuth.getStatus(false);
    const sandboxDomain = (request.body?.sandboxDomain ?? DEFAULT_GAME_SANDBOX_DOMAIN)
      .trim()
      .toLowerCase();
    const isolation = verifySandboxOriginDisjointFromCloud(status.cloudBaseUrl, sandboxDomain);

    let networkReachable = false;
    let httpStatus: number | undefined;
    if (request.body?.probeNetwork !== false) {
      try {
        const probeUrl = `${status.cloudBaseUrl.replace(/\/+$/u, "")}/health`;
        const res = await fetch(probeUrl, {
          method: "GET",
          signal: AbortSignal.timeout(2_500),
        });
        httpStatus = res.status;
        networkReachable = res.status < 500;
      } catch {
        networkReachable = false;
      }
    }

    return {
      ok: isolation.isolated && isolation.httpsEnforced,
      cloudBaseUrl: status.cloudBaseUrl,
      sandboxDomain,
      sampleBuildOrigin: isolation.sampleBuildOrigin,
      sandboxIsolated: isolation.isolated,
      httpsEnforced: isolation.httpsEnforced,
      networkReachable,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(isolation.reason ? { reason: isolation.reason } : {}),
    };
  });

  app.get("/cloud/projects", async (_request, reply) => {
    try {
      return { projects: await cloudClient.listCloudCanvasProjects() };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { cloudProjectId: string } }>(
    "/cloud/projects/:cloudProjectId",
    async (request, reply) => {
      try {
        return await cloudClient.getCloudCanvasProjectDetail(request.params.cloudProjectId);
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.get<{ Querystring: { projectId?: string } }>("/cloud/jobs", async (request) => ({
    jobs: materializer.listJobs(request.query.projectId),
  }));

  // 本地免 Header 媒体展示代理路由（供 <img>/<audio>/<video> 通过 ?token=<daemonToken> 安全读取）
  app.get<{ Params: { assetId: string } }>(
    "/cloud-media/:assetId",
    async (request, reply) => {
      try {
        const media = await materializer.readCachedOrRemoteCloudMedia(request.params.assetId);
        return reply
          .type(media.mimeType)
          .header("cache-control", "private, max-age=3600")
          .send(media.bytes);
      } catch (err) {
        return reply
          .code(404)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: {
      prompt?: string;
      source?: BaseImageSourceKind;
      targetRelativePath?: string;
    };
  }>("/projects/:projectId/cloud/generate-image", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const prompt = request.body?.prompt?.trim() ?? "";
      if (!prompt) return reply.code(400).send({ error: "Prompt is required" });
      return await imageRouter.generateBaseImage({
        projectId: project.id,
        workspacePath: project.workspacePath,
        prompt,
        source: request.body?.source ?? "auto",
        ...(request.body?.targetRelativePath
          ? { targetRelativePath: request.body.targetRelativePath }
          : {}),
      });
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body?: {
      workflow?: MeowaV2WorkflowKind;
      localInputPath?: string;
      payload?: Record<string, unknown>;
      targetSubdir?: string;
      baseFilename?: string;
    };
  }>("/projects/:projectId/cloud/v2-workflow", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const body = request.body ?? {};
      if (!body.workflow) {
        return reply.code(400).send({ error: "Missing V2 workflow kind" });
      }
      const files = await materializer.runAndMaterializeV2Workflow({
        projectId: project.id,
        workspacePath: project.workspacePath,
        workflow: body.workflow,
        ...(body.localInputPath ? { localInputPath: body.localInputPath } : {}),
        ...(body.payload ? { payload: body.payload } : {}),
        ...(body.targetSubdir ? { targetSubdir: body.targetSubdir } : {}),
        ...(body.baseFilename ? { baseFilename: body.baseFilename } : {}),
      });
      return { ok: true, files };
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function extractRegistrableDomainTail(hostname: string): string {
  const parts = hostname.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

/**
 * 强校验社区发布沙箱根域与主站/云 API 根域 100% 物理隔离（绝不共享同一可注册后缀如 meowa.ai），且非回环云网关强制开启 HTTPS
 */
export function verifySandboxOriginDisjointFromCloud(
  cloudBaseUrl: string,
  sandboxDomain: string,
): {
  readonly isolated: boolean;
  readonly httpsEnforced: boolean;
  readonly sampleBuildOrigin: string;
  readonly reason?: string;
} {
  const cleanSandbox = sandboxDomain.trim().toLowerCase().replace(/^\.+|\.+$/gu, "");
  const sampleHash32 = "0123456789abcdef0123456789abcdef";
  const sampleBuildOrigin = `https://${sampleHash32}.${cleanSandbox}`;

  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(cleanSandbox)) {
    return {
      isolated: false,
      httpsEnforced: false,
      sampleBuildOrigin,
      reason: `INVALID_SANDBOX_DOMAIN: "${sandboxDomain}" is not a valid registrable domain.`,
    };
  }

  let parsedCloud: URL;
  try {
    parsedCloud = new URL(cloudBaseUrl);
  } catch {
    return {
      isolated: false,
      httpsEnforced: false,
      sampleBuildOrigin,
      reason: `INVALID_CLOUD_BASE_URL: "${cloudBaseUrl}".`,
    };
  }

  const cloudHost = parsedCloud.hostname.toLowerCase();
  const isLoopback =
    cloudHost === "127.0.0.1" || cloudHost === "localhost" || cloudHost === "::1";
  const httpsEnforced = isLoopback || parsedCloud.protocol === "https:";
  if (!httpsEnforced) {
    return {
      isolated: true,
      httpsEnforced: false,
      sampleBuildOrigin,
      reason: "INSECURE_CLOUD_PROTOCOL: Non-loopback cloudBaseUrl must use https://.",
    };
  }

  if (!isLoopback) {
    const cloudTail = extractRegistrableDomainTail(cloudHost);
    const sandboxTail = extractRegistrableDomainTail(cleanSandbox);
    if (
      cleanSandbox === cloudHost ||
      cleanSandbox.endsWith(`.${cloudHost}`) ||
      cloudTail === sandboxTail
    ) {
      return {
        isolated: false,
        httpsEnforced,
        sampleBuildOrigin,
        reason: `SANDBOX_SHARES_MAIN_DOMAIN: Sandbox "${cleanSandbox}" must not share registrable domain "${cloudTail}" with cloud host "${cloudHost}".`,
      };
    }
  } else if (cleanSandbox.endsWith("meowa.ai") || cleanSandbox === "meowa.ai") {
    return {
      isolated: false,
      httpsEnforced,
      sampleBuildOrigin,
      reason: `SANDBOX_SHARES_MAIN_DOMAIN: Sandbox "${cleanSandbox}" must not use main meowa.ai domain.`,
    };
  }

  return {
    isolated: true,
    httpsEnforced: true,
    sampleBuildOrigin,
  };
}
