// 注册桌面端 Meowa Cloud PKCE 授权、积分查询、云画布读取、V2 异步资产管线与本地媒体代理 REST 路由
import type { FastifyInstance } from "fastify";
import type {
  BaseImageSourceKind,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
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

  app.post<{ Body?: { apiKey?: string; cloudBaseUrl?: string } }>(
    "/cloud/auth/api-key",
    async (request, reply) => {
      try {
        const status = await cloudAuth.connectManualApiKey(
          request.body?.apiKey ?? "",
          request.body?.cloudBaseUrl,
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
