// 可选模块管理 HTTP 路由族（列出状态、发起按需下载、取消任务、卸载释放磁盘）
import type { FastifyInstance } from "fastify";
import { UnreadableStoreError } from "../infra/stored.js";
import type { ModuleManager } from "./module-manager.js";

export function registerModuleRoutes(
  fastify: FastifyInstance,
  deps: { readonly modules: ModuleManager },
): void {
  fastify.get("/modules", async () => {
    const items = await deps.modules.listModules();
    return { modules: items };
  });

  fastify.get<{ Params: { id: string } }>("/modules/:id", async (request, reply) => {
    const status = await deps.modules.getModuleStatus(request.params.id);
    if (!status) {
      return reply.code(404).send({ error: `未找到模块: ${request.params.id}` });
    }
    return { module: status };
  });

  fastify.post<{ Params: { id: string } }>("/modules/:id/install", async (request, reply) => {
    try {
      const result = await deps.modules.startInstall(request.params.id);
      return reply.code(202).send(result);
    } catch (err) {
      if (err instanceof UnreadableStoreError) {
        return reply.code(409).send({ error: err.message });
      }
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  fastify.post<{ Params: { id: string } }>("/modules/:id/cancel", async (request) => {
    const cancelled = deps.modules.cancelInstall(request.params.id);
    return { cancelled };
  });

  fastify.delete<{ Params: { id: string } }>("/modules/:id", async (request, reply) => {
    try {
      const status = await deps.modules.uninstallModule(request.params.id);
      return { module: status };
    } catch (err) {
      if (err instanceof UnreadableStoreError) {
        return reply.code(409).send({ error: err.message });
      }
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
