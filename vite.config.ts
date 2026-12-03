/// <reference types="vitest/config" />
// Vite 构建与测试配置：集成 React 19、Tailwind CSS v4 以及本地守护进程开发代理
import { readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions, defineConfig } from "vite";

const packageJson = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { name: string; version: string };

export default defineConfig({
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  // 开发与测试阶段直接解析子包 TypeScript 源码，避免频繁手动预编译
  resolve: { conditions: ["meowa-source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["meowa-source", ...defaultServerConditions] } },
  plugins: [tailwindcss(), react()],
  build: {
    outDir: "dist/renderer",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
      },
    },
  },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    maxWorkers: 4,
    testTimeout: 25_000,
  },
  server: {
    strictPort: true,
    watch: {
      ignored: ["**/.data/**", "**/dist/**", "**/.runtime/**", "**/release/**"],
    },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:43210",
        changeOrigin: false,
        // 开启 WebSocket 升级代理，供开发模式下 Godot 帧流与事件流使用
        ws: true,
        rewrite: (reqPath) => reqPath.replace(/^\/api/u, ""),
      },
    },
  },
});
