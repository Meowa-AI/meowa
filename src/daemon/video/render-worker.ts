// 隔离视频渲染子进程 Worker（严禁接触 Daemon 主凭证或用户工程根目录）
// 职责：
// 1. 仅读取参数传入的不可变冻结输入包目录（.meowa/local/video/<slug>/render-inputs/<hash>/）；
// 2. 启动绑定 127.0.0.1:0 的一次性随机路径令牌静态媒体服务（严格 realpath 越界拦截）；
// 3. 调用 @remotion/renderer 消费预编译 resources/video-compositions/ 包渲染 MP4，并通过 stdout JSON 行上报进度。

import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, realpathSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { RenderManifest } from "@meowa/video-core";

const MIME_MAP: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".json": "application/json; charset=utf-8",
};

interface WorkerInputPayload {
  readonly inputBundleDir: string;
  readonly compositionsBundleDir: string;
  readonly outputVideoPath: string;
  readonly browserExecutable?: string | null;
  readonly binariesDirectory?: string | null;
  readonly rendererPackageDir?: string | null;
  readonly concurrency?: number;
  readonly crf?: number;
}

function emitMessage(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function startReadonlyBundleMediaServer(inputBundleDir: string): Promise<{
  readonly baseUrl: string;
  close(): Promise<void>;
}> {
  const realRoot = realpathSync(inputBundleDir);
  const tokenSegment = randomBytes(18).toString("hex");

  const server = createHttpServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url ?? "/", "http://127.0.0.1");
      const prefix = `/s/${tokenSegment}/`;
      if (!urlObj.pathname.startsWith(prefix)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const rel = decodeURIComponent(urlObj.pathname.slice(prefix.length));
      if (!rel || rel.includes("..") || rel.includes("\0")) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const candidate = path.resolve(realRoot, rel);
      if (!existsSync(candidate)) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const realTarget = realpathSync(candidate);
      if (!realTarget.startsWith(realRoot + path.sep) && realTarget !== realRoot) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const info = await stat(realTarget);
      if (!info.isFile()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(realTarget).toLowerCase();
      const contentType = MIME_MAP[ext] ?? "application/octet-stream";
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/u.exec(rangeHeader.trim());
        if (match) {
          const start = Number.parseInt(match[1]!, 10);
          const end = match[2] ? Math.min(info.size - 1, Number.parseInt(match[2], 10)) : info.size - 1;
          if (start <= end && start < info.size) {
            res.writeHead(206, {
              "Content-Type": contentType,
              "Content-Range": `bytes ${start}-${end}/${info.size}`,
              "Accept-Ranges": "bytes",
              "Content-Length": String(end - start + 1),
              "Cache-Control": "no-store",
            });
            createReadStream(realTarget, { start, end }).pipe(res);
            return;
          }
        }
      }

      res.writeHead(200, {
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Content-Length": String(info.size),
        "Cache-Control": "no-store",
      });
      createReadStream(realTarget).pipe(res);
    } catch (err) {
      res.writeHead(500);
      res.end(err instanceof Error ? err.message : String(err));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}/s/${tokenSegment}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function loadRemotionRenderer(rendererPackageDir?: string | null): {
  selectComposition: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
  renderMedia: (opts: Record<string, unknown>) => Promise<void>;
} {
  const candidates: string[] = [];
  if (rendererPackageDir) {
    candidates.push(path.join(rendererPackageDir, "package.json"));
  }
  candidates.push(
    path.resolve(process.cwd(), "packages", "video-compositions", "package.json"),
    path.resolve(process.cwd(), "package.json"),
  );
  for (const pkgJson of candidates) {
    if (!existsSync(pkgJson)) continue;
    try {
      const req = createRequire(pkgJson);
      return req("@remotion/renderer");
    } catch {
      // 继续尝试下一个候选解析根目录
    }
  }
  throw new Error(
    "无法加载 @remotion/renderer 模块：请先通过设置页按需安装「Meowa 视频渲染运行时」模块。",
  );
}

async function runWorker(): Promise<void> {
  const configPath = process.argv[2];
  if (!configPath || !existsSync(configPath)) {
    throw new Error("缺少渲染任务配置文件路径参数");
  }
  const payload = JSON.parse(await readFile(configPath, "utf8")) as WorkerInputPayload;
  const manifestPath = path.join(payload.inputBundleDir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as RenderManifest;

  if (!existsSync(path.join(payload.compositionsBundleDir, "index.html"))) {
    throw new Error(`找不到预编译视频模板包：${payload.compositionsBundleDir}`);
  }

  await mkdir(path.dirname(payload.outputVideoPath), { recursive: true });
  const mediaServer = await startReadonlyBundleMediaServer(payload.inputBundleDir);

  try {
    emitMessage({ type: "progress", progress: 5, phase: "loading-renderer" });
    const { selectComposition, renderMedia } = loadRemotionRenderer(payload.rendererPackageDir);

    const inputProps = {
      manifest,
      assetBaseUrl: mediaServer.baseUrl,
    };

    const isHeadlessShell =
      typeof payload.browserExecutable === "string" &&
      /headless-shell/iu.test(path.basename(payload.browserExecutable));
    const commonOpts: Record<string, unknown> = {
      ...(payload.browserExecutable ? { browserExecutable: payload.browserExecutable } : {}),
      // 复用本机完整 Chrome/Edge 时必须指定 chromeMode: "chrome-for-testing"（--headless=new），
      // 仅 chrome-headless-shell 使用默认 "headless-shell" 模式，防止完整版 Chrome 挂起。
      ...(payload.browserExecutable && !isHeadlessShell
        ? { chromeMode: "chrome-for-testing" }
        : {}),
      ...(payload.binariesDirectory ? { binariesDirectory: payload.binariesDirectory } : {}),
    };

    emitMessage({ type: "progress", progress: 12, phase: "selecting-composition" });
    const composition = await selectComposition({
      serveUrl: payload.compositionsBundleDir,
      id: "MeowaVideo",
      inputProps,
      ...commonOpts,
    });

    const isDraft = manifest.quality === "720p";
    const crf = payload.crf ?? (isDraft ? 21 : manifest.quality === "1440p" ? 17 : 18);
    const concurrency = Math.max(1, Math.min(4, payload.concurrency ?? 2));

    emitMessage({ type: "progress", progress: 18, phase: "rendering-frames" });
    await renderMedia({
      composition,
      serveUrl: payload.compositionsBundleDir,
      codec: "h264",
      pixelFormat: "yuv420p",
      crf,
      imageFormat: isDraft ? "jpeg" : "png",
      ...(isDraft ? { jpegQuality: 92 } : {}),
      outputLocation: payload.outputVideoPath,
      inputProps,
      concurrency,
      ...commonOpts,
      onProgress: ({ progress }: { progress: number }) => {
        const pct = Math.min(95, Math.max(18, Math.round(18 + progress * 77)));
        emitMessage({ type: "progress", progress: pct, phase: "rendering-frames" });
      },
    });

    emitMessage({
      type: "done",
      outputVideoPath: payload.outputVideoPath,
      manifestSha256: manifest.manifestSha256,
    });
  } finally {
    await mediaServer.close();
  }
}

runWorker().catch((err) => {
  emitMessage({
    type: "error",
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
