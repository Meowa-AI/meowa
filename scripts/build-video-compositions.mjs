// 构建期预编译内置 Remotion 模板包至 resources/video-compositions/
// 兼容 Electron app.asar 分发：运行期彻底免除 Webpack 动态打包，实现 0 秒冷启动渲染。

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PKG_DIR = path.join(ROOT, "packages", "video-compositions");
const ENTRY = path.join(PKG_DIR, "src", "Root.tsx");
const OUT_DIR = path.join(ROOT, "resources", "video-compositions");

async function main() {
  if (!existsSync(ENTRY)) {
    throw new Error(`找不到视频模板入口文件：${ENTRY}`);
  }
  const pkgRequire = createRequire(path.join(PKG_DIR, "package.json"));
  const { bundle } = pkgRequire("@remotion/bundler");
  await rm(OUT_DIR, { recursive: true, force: true });
  const bundledDir = await bundle({
    entryPoint: ENTRY,
    outDir: OUT_DIR,
    webpackOverride: (cfg) => ({
      ...cfg,
      resolve: {
        ...cfg.resolve,
        extensionAlias: {
          ".js": [".ts", ".tsx", ".js"],
          ".mjs": [".mts", ".mjs"],
        },
        conditionNames: ["meowa-source", ...(cfg.resolve?.conditionNames ?? ["import", "default"])],
      },
    }),
  });
  await writeFile(
    path.join(OUT_DIR, "bundle-meta.json"),
    `${JSON.stringify({ version: "0.1.0", builtAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
  console.log(`[video-compositions] 预编译完成：${bundledDir}`);
}

main().catch((err) => {
  console.error("[video-compositions] 预编译失败：", err);
  process.exit(1);
});
