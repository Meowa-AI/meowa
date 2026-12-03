// Web 游戏与 Godot 4 WebGL 静态资源回环服务器（支持 .pck/.wasm MIME、HTTP 206 字节范围请求、符号链接逃逸拦截与按需 COOP/COEP 隔离头）
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

export const WEB_PREVIEW_MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".pck": "application/octet-stream",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
};

export interface StaticPreviewServerOptions {
  readonly port?: number;
  readonly indexFile?: string;
  /** 是否附加 COOP/COEP 跨源隔离响应头（用于需要 SharedArrayBuffer 的多线程构建，默认 false） */
  readonly coopCoep?: boolean;
}

export interface StaticPreviewServerHandle {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

/** 启动受保护的本机回环静态资源预览服务 */
export async function startStaticPreviewServer(
  directory: string,
  options: StaticPreviewServerOptions = {},
): Promise<StaticPreviewServerHandle> {
  const root = await realpath(directory);
  const index = options.indexFile ?? "index.html";
  const coopCoep = options.coopCoep === true;

  const isolationHeaders: Record<string, string> = coopCoep
    ? {
        "cross-origin-opener-policy": "same-origin",
        "cross-origin-embedder-policy": "credentialless",
        "cross-origin-resource-policy": "same-origin",
      }
    : {};

  const server = createServer((incoming, outgoing) => {
    void (async () => {
      if (incoming.method !== "GET" && incoming.method !== "HEAD") {
        outgoing.writeHead(405, isolationHeaders).end();
        return;
      }
      const requestUrl = new URL(incoming.url ?? "/", "http://127.0.0.1");
      const pathname = decodeURIComponent(requestUrl.pathname);
      const parts = pathname.split("/");
      // 严禁读取隐藏目录（如 .meowa / .git / .env）或 node_modules
      if (parts.some((part) => part.startsWith(".") || part === "node_modules")) {
        outgoing.writeHead(403, isolationHeaders).end("Forbidden");
        return;
      }

      let filename = path.join(root, pathname);
      let redirectDirectory = false;
      try {
        const st = await stat(filename);
        if (st.isDirectory()) {
          redirectDirectory = !requestUrl.pathname.endsWith("/");
          filename = path.join(filename, index);
        }
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
        if (!path.extname(pathname) && incoming.headers.accept?.includes("text/html")) {
          filename = path.join(root, index);
        }
      }

      const resolvedFile = await realpath(filename);
      const relative = path.relative(root, resolvedFile);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        outgoing.writeHead(403, isolationHeaders).end("Forbidden");
        return;
      }

      if (redirectDirectory) {
        outgoing
          .writeHead(301, {
            location: `${requestUrl.pathname}/${requestUrl.search}`,
            "cache-control": "no-store",
            ...isolationHeaders,
          })
          .end();
        return;
      }

      const { size } = await stat(resolvedFile);
      const range =
        incoming.method === "GET" ? parseByteRange(incoming.headers.range, size) : undefined;
      if (range === "unsatisfiable") {
        outgoing
          .writeHead(416, {
            "content-range": `bytes */${size}`,
            ...isolationHeaders,
          })
          .end();
        return;
      }

      const ext = path.extname(resolvedFile).toLowerCase();
      outgoing.writeHead(range ? 206 : 200, {
        "content-type": WEB_PREVIEW_MIME[ext] ?? "application/octet-stream",
        "cache-control": "no-store",
        "accept-ranges": "bytes",
        "content-length": String(range ? range.end - range.start + 1 : size),
        ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}),
        ...isolationHeaders,
      });

      if (incoming.method === "HEAD") {
        outgoing.end();
        return;
      }

      const stream = createReadStream(resolvedFile, range ?? {});
      stream.on("error", () => outgoing.destroy());
      outgoing.once("close", () => stream.destroy());
      stream.pipe(outgoing);
    })().catch((cause) => {
      if (!outgoing.headersSent) {
        outgoing.writeHead(cause instanceof URIError ? 400 : 404, isolationHeaders);
      }
      outgoing.end("Preview file not found.");
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });
  server.on("error", () => {});

  const boundPort = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${boundPort}`,
    port: boundPort,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function parseByteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | undefined {
  const match = header && /^bytes=(\d*)-(\d*)$/u.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}
