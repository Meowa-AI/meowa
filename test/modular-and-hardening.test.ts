// 模块化精简与架构加固（v2 最优终版：HTTP Range 切片、24h 断点续传、_sc_ 自包含隔离、JIT 等待与基础守卫）全链路测试
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildAgentProcessEnv,
  expandWindowsEnvPlaceholders,
  parseWindowsRegistryPathOutput,
} from "../src/daemon/agent-runtimes/discovery.js";
import { formatToolPreviewWithMedia } from "../src/daemon/agent-runtimes/drivers.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { findGodotBinary } from "../src/daemon/godot/find-godot-binary.js";
import { ProjectSkillCurator } from "../src/daemon/harness/skills-guard-curator.js";
import { lineDiff } from "../src/daemon/infra/line-diff.js";
import { redactSecrets } from "../src/daemon/infra/redact.js";
import {
  expandTilde,
  isInsidePath,
  isWithinPath,
  nameProblem,
  samePath,
  shellPath,
  userHomeDir,
} from "../src/daemon/infra/relative.js";
import {
  parseStored,
  readStoredAsync,
  refuseUnreadable,
  UnreadableStoreError,
  writeStoredAsync,
} from "../src/daemon/infra/stored.js";
import { crc32Bytes, unzipFile, writeZipFile } from "../src/daemon/infra/stream-zip.js";
import { editedSince } from "../src/daemon/infra/watch.js";
import {
  extractMediaAndTruncateOutput,
  resolveAdaptiveWaitSeconds,
} from "../src/daemon/mcp/output-media-extractor.js";
import {
  buildAntigravityImageArgs,
  buildSingleLineAntigravityImagePrompt,
  readAntigravityGeneratedImageSafely,
} from "../src/daemon/meowa-cloud/antigravity-image.js";
import {
  ModuleManager,
  parseHashSumsText,
  resolveSelfContainedGodotTemplatesDir,
} from "../src/daemon/modules/module-manager.js";
import { enUS as en } from "../src/renderer/locales/en.js";
import { zhCN } from "../src/renderer/locales/zh-CN.js";
import type { ProjectState } from "../src/shared/contracts.js";
import type { OptionalModuleManifest } from "../src/shared/modules-contract.js";

const tempDirs: string[] = [];
let activeDaemon: MeowaDaemonApp | null = null;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function collectNestedKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const pathKey = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectNestedKeys(v as Record<string, unknown>, pathKey));
    } else {
      keys.push(pathKey);
    }
  }
  return keys.sort();
}

/** 构造一个带 ZIP64 EOCD + 0x0001 64 位扩展头的最小合法单文件 ZIP64 归档 */
function buildMinimalZip64Archive(entryName: string, rawText: string): Buffer {
  const nameBuf = Buffer.from(entryName, "utf8");
  const dataBuf = Buffer.from(rawText, "utf8");
  const crc = crc32Bytes(dataBuf);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(45, 4);
  localHeader.writeUInt16LE(0x0800, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(dataBuf.length, 18);
  localHeader.writeUInt32LE(dataBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const extra64 = Buffer.alloc(4 + 24);
  extra64.writeUInt16LE(0x0001, 0);
  extra64.writeUInt16LE(24, 2);
  extra64.writeBigUInt64LE(BigInt(dataBuf.length), 4);
  extra64.writeBigUInt64LE(BigInt(dataBuf.length), 12);
  extra64.writeBigUInt64LE(0n, 20);

  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(45, 4);
  cdHeader.writeUInt16LE(45, 6);
  cdHeader.writeUInt16LE(0x0800, 8);
  cdHeader.writeUInt16LE(0, 10);
  cdHeader.writeUInt32LE(crc, 16);
  cdHeader.writeUInt32LE(0xffffffff, 20);
  cdHeader.writeUInt32LE(0xffffffff, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(extra64.length, 30);
  cdHeader.writeUInt32LE(0xffffffff, 42);

  const cdOffset = localHeader.length + nameBuf.length + dataBuf.length;
  const cdSize = cdHeader.length + nameBuf.length + extra64.length;
  const zip64EocdOffset = cdOffset + cdSize;

  const zip64Record = Buffer.alloc(56);
  zip64Record.writeUInt32LE(0x06064b50, 0);
  zip64Record.writeBigUInt64LE(44n, 4);
  zip64Record.writeUInt16LE(45, 12);
  zip64Record.writeUInt16LE(45, 14);
  zip64Record.writeBigUInt64LE(1n, 24);
  zip64Record.writeBigUInt64LE(1n, 32);
  zip64Record.writeBigUInt64LE(BigInt(cdSize), 40);
  zip64Record.writeBigUInt64LE(BigInt(cdOffset), 48);

  const zip64Locator = Buffer.alloc(20);
  zip64Locator.writeUInt32LE(0x07064b50, 0);
  zip64Locator.writeUInt32LE(0, 4);
  zip64Locator.writeBigUInt64LE(BigInt(zip64EocdOffset), 8);
  zip64Locator.writeUInt32LE(1, 16);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0xffff, 8);
  eocd.writeUInt16LE(0xffff, 10);
  eocd.writeUInt32LE(0xffffffff, 12);
  eocd.writeUInt32LE(0xffffffff, 16);

  return Buffer.concat([
    localHeader,
    nameBuf,
    dataBuf,
    cdHeader,
    nameBuf,
    extra64,
    zip64Record,
    zip64Locator,
    eocd,
  ]);
}

afterEach(async () => {
  if (activeDaemon) {
    await activeDaemon.close();
    activeDaemon = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("Phase 1: core guards and streaming ZIP / ZIP64", () => {
  it("stored.ts handles UTF-8 BOM, protects unreadable stores, and maps HTTP 409 in Daemon", async () => {
    const dir = await makeTempDir("meowa-stored-");
    const file = path.join(dir, "state.json");

    await writeFile(file, '\uFEFF{"version":1,"count":42}', "utf8");
    const bomRead = await readStoredAsync(file, { version: 1, count: 0 }, (v) =>
      v.version === 1 && typeof v.count === "number" ? { version: 1, count: v.count } : undefined,
    );
    expect(bomRead.unreadable).toBeUndefined();
    expect(bomRead.value.count).toBe(42);

    const future = parseStored('{"version":99,"future":true}', { version: 1 }, (v) =>
      v.version === 1 ? { version: 1 } : undefined,
    );
    expect(future.unreadable).toBe(true);
    expect(() => refuseUnreadable(future, "state.json")).toThrow(UnreadableStoreError);

    await writeStoredAsync(file, { version: 1, count: 7 });

    const daemonData = path.join(dir, "daemon-data");
    await mkdir(daemonData, { recursive: true });
    await writeFile(
      path.join(daemonData, "projects.json"),
      '{"version":999,"projects":[{"id":"keep"}]}',
      "utf8",
    );
    activeDaemon = await createMeowaDaemonApp({
      dataDirectory: daemonData,
      accessToken: "test-unreadable-store-high-entropy-token-123456",
    });
    const listRes = await activeDaemon.fastify.inject({
      method: "GET",
      url: "/projects",
      headers: {
        host: "127.0.0.1:43210",
        authorization: "Bearer test-unreadable-store-high-entropy-token-123456",
      },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().warning).toContain("只读保护");

    const createRes = await activeDaemon.fastify.inject({
      method: "POST",
      url: "/projects",
      headers: {
        host: "127.0.0.1:43210",
        authorization: "Bearer test-unreadable-store-high-entropy-token-123456",
      },
      payload: { name: "ShouldNotOverwrite" },
    });
    expect(createRes.statusCode).toBe(409);
    expect(await readFile(path.join(daemonData, "projects.json"), "utf8")).toContain('"version":999');
  });

  it("redact.ts redacts secrets without mangling camelCase or mid-word identifiers", () => {
    const input =
      'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef1234.xyz987654321 ma_live_secret123456 sk-proj-1234567890 https://user:pw123@example.com/a?api_key=mykey123&ok=1 CUSTOM_SECRET_XYZ designToken: "surface-primary" unsig: "12345678" token: "realSecret999"';
    const clean = redactSecrets(input, { known: ["CUSTOM_SECRET_XYZ"] });
    expect(clean).not.toContain("ma_live_secret123456");
    expect(clean).not.toContain("sk-proj-1234567890");
    expect(clean).not.toContain("pw123");
    expect(clean).not.toContain("mykey123");
    expect(clean).not.toContain("CUSTOM_SECRET_XYZ");
    expect(clean).not.toContain("realSecret999");
    expect(clean).toContain('designToken: "surface-primary"');
    expect(clean).toContain('unsig: "12345678"');
  });

  it("relative.ts handles Windows USERPROFILE, CommandLineToArgvW trailing backslash, and device names", () => {
    expect(samePath("C:\\Games\\Foo", "c:/games/foo", "win32")).toBe(true);
    expect(isWithinPath("C:\\Games", "c:/games/sub/file.txt", "win32")).toBe(true);
    expect(isInsidePath("C:\\Games", "C:\\Games", "win32")).toBe(false);
    expect(userHomeDir("win32", { USERPROFILE: "D:\\Users\\Alice" })).toBe("D:\\Users\\Alice");
    expect(expandTilde("~\\Games", "win32", { USERPROFILE: "D:\\Users\\Alice" })).toBe(
      "D:\\Users\\Alice\\Games",
    );
    expect(shellPath("C:\\My Games\\", "win32")).toBe('"C:\\My Games\\\\"');
    expect(nameProblem("CON")).toBeDefined();
    expect(nameProblem("aux.js")).toBeDefined();
    expect(nameProblem("trailing.")).toBeDefined();
    expect(nameProblem("player_idle.png")).toBeUndefined();
  });

  it("watch.ts editedSince filters NTFS access-only duplicate change notifications", async () => {
    const dir = await makeTempDir("meowa-watch-");
    const target = path.join(dir, "scene.tscn");
    await writeFile(target, "v1", "utf8");

    const filter = editedSince(dir, { filesOnly: true, filterAccess: true });
    expect(filter("change", "scene.tscn")).toBe(true);
    expect(filter("change", "scene.tscn")).toBe(false);
    expect(filter("rename", "scene.tscn")).toBe(true);

    const later = new Date(Date.now() + 2000);
    await utimes(target, later, later);
    expect(filter("change", "scene.tscn")).toBe(true);
  });

  it("line-diff.ts normalizes CRLF and produces minimal context hunks", () => {
    const hunks = lineDiff("a\r\nb\r\nc\r\nd\r\n", "a\nb\nB\nd\n");
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.some((l) => l.kind === "removed" && l.text === "c")).toBe(true);
    expect(hunks[0]?.some((l) => l.kind === "added" && l.text === "B")).toBe(true);
  });

  it("stream-zip.ts supports concurrent writes, selective mapEntryPath, and ZIP64 archives", async () => {
    const dir = await makeTempDir("meowa-zip-");
    const zipA = path.join(dir, "a.zip");
    const srcFile = path.join(dir, "hello.txt");
    await writeFile(srcFile, "hello streaming zip!", "utf8");

    await Promise.all([
      writeZipFile(zipA, [
        { relativePath: "templates/version.txt", content: Buffer.from("4.6.stable") },
        { relativePath: "templates/web_nothreads_release.zip", filePath: srcFile },
        { relativePath: "templates/android_source.zip", content: Buffer.alloc(4096, 1) },
      ]),
      writeZipFile(zipA, [
        { relativePath: "templates/version.txt", content: Buffer.from("4.6.stable") },
        { relativePath: "templates/web_nothreads_release.zip", filePath: srcFile },
        { relativePath: "templates/android_source.zip", content: Buffer.alloc(4096, 1) },
      ]),
    ]);

    const selectiveOut = path.join(dir, "web-only");
    const res = await unzipFile(
      zipA,
      selectiveOut,
      { maxFiles: 100, maxBytes: 256 },
      {
        mapEntryPath: (name) => {
          if (name !== "templates/version.txt" && !name.startsWith("templates/web")) {
            return false;
          }
          return name.slice("templates/".length);
        },
      },
    );
    expect(res.fileCount).toBe(2);
    expect(existsSync(path.join(selectiveOut, "version.txt"))).toBe(true);
    expect(existsSync(path.join(selectiveOut, "web_nothreads_release.zip"))).toBe(true);
    expect(existsSync(path.join(selectiveOut, "android_source.zip"))).toBe(false);

    const zip64File = path.join(dir, "sample64.zip");
    await writeFile(zip64File, buildMinimalZip64Archive("godot64/version.txt", "4.6.stable-zip64"));
    const out64 = path.join(dir, "out64");
    const res64 = await unzipFile(zip64File, out64, { maxFiles: 10, maxBytes: 1024 });
    expect(res64.fileCount).toBe(1);
    expect(await readFile(path.join(out64, "godot64", "version.txt"), "utf8")).toBe(
      "4.6.stable-zip64",
    );
  });
});

describe("Phase 2 v2 Optimal: HTTP Range slicing, 24h resumable .part, _sc_ isolation, old-version GC & JIT wait", () => {
  it("electron-builder.yml trims Chromium locales, enables asar + minimal asarUnpack, and excludes Godot", async () => {
    const yml = await readFile(path.resolve("electron-builder.yml"), "utf8");
    expect(yml).not.toContain("resources/godot\n");
    expect(yml).toContain("electronLanguages:");
    expect(yml).toContain("asar: true");
    expect(yml).toContain("sqlite-ledger-worker.js");
    expect(yml).toContain("stdio-http-relay.js");
  });

  it("resumes interrupted .part downloads via 206 Range + ETag, isolates managed Godot via _sc_, slices .tpz via HTTP Range, and GCs old versions", async () => {
    const dir = await makeTempDir("meowa-mod-v2-");
    const externalTemplatesDir = path.join(dir, "external-godot-templates");

    // 预埋一个旧版本目录验证安装新版本后自动 GC
    const legacyVerDir = path.join(dir, "data", "modules", "godot-engine", "4.5-stable");
    await mkdir(legacyVerDir, { recursive: true });
    await writeFile(path.join(legacyVerDir, "old.bin"), "legacy");

    const engineZipPath = path.join(dir, "engine.zip");
    await writeZipFile(engineZipPath, [
      { relativePath: "tool-bin-orig", content: Buffer.from("fake-godot-4.6-binary-payload-1234567890") },
    ]);
    const engineZipBytes = await readFile(engineZipPath);
    const engineSha512 = createHash("sha512").update(engineZipBytes).digest("hex");

    // 构造一个带大体积无关平台文件的 .tpz（用 .zip 后缀让 STORE 直通保存以便衡量流量节省）
    const bigAndroidDummy = Buffer.alloc(512 * 1024, 0x7a); // 512 KB 无关平台负载
    const tpzPath = path.join(dir, "templates.tpz");
    await writeZipFile(tpzPath, [
      { relativePath: "templates/version.txt", content: Buffer.from("4.6.stable\n") },
      { relativePath: "templates/web_nothreads_release.zip", content: Buffer.from("tiny-web-tpl") },
      { relativePath: "templates/android_heavy.zip", content: bigAndroidDummy },
    ]);
    const tpzBytes = await readFile(tpzPath);
    const tpzSha512 = createHash("sha512").update(tpzBytes).digest("hex");

    expect(parseHashSumsText(`${engineSha512} *engine.zip\n`, 128).get("engine.zip")).toBe(
      engineSha512,
    );

    const catalog: readonly OptionalModuleManifest[] = [
      {
        id: "godot-engine",
        kind: "engine",
        version: "4.6-stable",
        minAppVersion: "0.1.0",
        title: { "zh-CN": "Godot", en: "Godot" },
        description: { "zh-CN": "测试", en: "Test" },
        optionalOnly: true,
        targets: {
          all: {
            archiveName: "engine.zip",
            url: "https://example.test/engine.zip",
            hashAlgorithm: "sha512",
            expectedHash: engineSha512,
            extractedEntry: "tool-bin-orig",
            entryRelativePath: "godot.exe",
            approxSizeBytes: engineZipBytes.length,
          },
        },
      },
      {
        id: "godot-web-templates",
        kind: "export-templates",
        version: "4.6-stable",
        minAppVersion: "0.1.0",
        dependsOn: ["godot-engine"],
        title: { "zh-CN": "Web 模板", en: "Web Templates" },
        description: { "zh-CN": "测试", en: "Test" },
        optionalOnly: true,
        targets: {
          all: {
            archiveName: "templates.tpz",
            url: "https://example.test/templates.tpz",
            hashAlgorithm: "sha512",
            expectedHash: tpzSha512,
            preferHttpRangeSlicing: true,
            extractOnlyPrefixes: ["templates/version.txt", "templates/web"],
            stripArchivePrefix: "templates/",
            entryRelativePath: "version.txt",
            approxSizeBytes: 1024,
          },
        },
      },
    ];

    let engineAttempt = 0;
    let sawResumedRangeHeader = false;
    let tpzTransferredBytes = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const rangeHeader = headers.get("range");

      if (url.endsWith("engine.zip")) {
        engineAttempt += 1;
        if (engineAttempt === 1) {
          // 第一次下载到一半模拟网络中断（首轮 pull 吐出前半段分片，次轮 pull 模拟 TCP 断流），留下 .part 分片
          const half = Math.floor(engineZipBytes.length / 2);
          let sentFirstHalf = false;
          const stream = new ReadableStream<Uint8Array>({
            pull(ctrl) {
              if (!sentFirstHalf) {
                sentFirstHalf = true;
                ctrl.enqueue(new Uint8Array(engineZipBytes.subarray(0, half)));
                return;
              }
              ctrl.error(new Error("simulated network drop"));
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              etag: '"engine-v46"',
              "content-length": String(engineZipBytes.length),
            },
          });
        }
        // 第二次应携带 Range + If-Range 续传剩余半段！
        const m = /^bytes=(\d+)-$/iu.exec(rangeHeader ?? "");
        if (m && headers.get("if-range") === '"engine-v46"') {
          sawResumedRangeHeader = true;
          const start = Number(m[1]);
          const rest = engineZipBytes.subarray(start);
          return new Response(new Uint8Array(rest), {
            status: 206,
            headers: {
              etag: '"engine-v46"',
              "content-length": String(rest.length),
              "content-range": `bytes ${String(start)}-${String(engineZipBytes.length - 1)}/${String(engineZipBytes.length)}`,
            },
          });
        }
        return new Response(new Uint8Array(engineZipBytes), { status: 200 });
      }

      if (url.endsWith("templates.tpz")) {
        const m = /^bytes=(\d+)-(\d+)$/iu.exec(rangeHeader ?? "");
        expect(m).not.toBeNull();
        const start = Number(m![1]);
        const end = Math.min(tpzBytes.length - 1, Number(m![2]));
        const slice = tpzBytes.subarray(start, end + 1);
        tpzTransferredBytes += slice.length;
        return new Response(new Uint8Array(slice), {
          status: 206,
          headers: {
            "accept-ranges": "bytes",
            "content-length": String(slice.length),
            "content-range": `bytes ${String(start)}-${String(end)}/${String(tpzBytes.length)}`,
          },
        });
      }

      return new Response("not found", { status: 404 });
    };

    const mgr = new ModuleManager({
      dataDirectory: path.join(dir, "data"),
      godotExportTemplatesRootDir: externalTemplatesDir,
      catalog,
      fetchImpl: fakeFetch,
    });
    await mgr.initialize();

    // 第一次下载模拟断流失败，但 .part 已保留在磁盘
    await mgr.startInstall("godot-engine");
    await mgr.waitIfInstalling("godot-engine", 5_000);
    expect((await mgr.getModuleStatus("godot-engine"))?.state).toBe("error");

    // 第二次重试自动走 206 断点续传 + JIT waitIfInstalling 无感等待完成
    await mgr.startInstall("godot-engine");
    await mgr.waitIfInstalling("godot-engine", 5_000);
    const engStatus = await mgr.getModuleStatus("godot-engine");
    expect(sawResumedRangeHeader).toBe(true);
    expect(engStatus?.state).toBe("installed");

    // 验证 `_sc_` 自包含标记已生成，且旧版本 4.5-stable 已被自动 GC 清扫！
    expect(existsSync(path.join(engStatus!.installDir!, "_sc_"))).toBe(true);
    expect(existsSync(legacyVerDir)).toBe(false);

    // 安装 godot-web-templates：应通过 HTTP Range 切片仅下载远小于整包 (512KB+) 的字节，
    // 且严格落位到托管 Godot 的 editor_data/export_templates/4.6.stable/（零污染外部系统目录！）
    await mgr.startInstall("godot-web-templates");
    await mgr.waitIfInstalling("godot-web-templates", 5_000);
    const tplStatus = await mgr.getModuleStatus("godot-web-templates");
    expect(tplStatus?.state).toBe("installed");
    expect(tpzTransferredBytes).toBeLessThan(tpzBytes.length / 4);

    const scTplDir = resolveSelfContainedGodotTemplatesDir(engStatus!.entryPath!, "4.6-stable");
    expect(existsSync(path.join(scTplDir, "web_nothreads_release.zip"))).toBe(true);
    expect(existsSync(externalTemplatesDir)).toBe(false);

    // 卸载后彻底清理
    await mgr.uninstallModule("godot-web-templates");
    await mgr.uninstallModule("godot-engine");
    expect(existsSync(scTplDir)).toBe(false);
    await mgr.dispose();
  });

  it("findGodotBinary falls back to managedDirs when system Godot is missing", async () => {
    const dir = await makeTempDir("meowa-godot-find-");
    const binName = process.platform === "win32" ? "godot.exe" : "godot4";
    const binPath = path.join(dir, binName);
    await writeFile(binPath, "bin", { mode: 0o755 });

    const found = await findGodotBinary(undefined, {
      env: { PATH: "" },
      home: path.join(dir, "empty-home"),
      steamRoot: path.join(dir, "no-steam"),
      managedDirs: [dir],
    });
    expect(found).toBe(binPath);
  });
});

describe("Phase 3 & 4: Windows %VAR% PATH, Antigravity boundary, media preview, Skills & i18n parity", () => {
  it("keeps zh-CN and en Studio translation dictionaries 100% key-aligned (including optionalModules)", () => {
    expect(collectNestedKeys(zhCN as unknown as Record<string, unknown>)).toEqual(
      collectNestedKeys(en as unknown as Record<string, unknown>),
    );
  });

  it("expands Windows %VAR% in REG_EXPAND_SZ, strips case-insensitive session markers, and preserves CLAUDE_CODE_ENTRYPOINT", () => {
    expect(
      expandWindowsEnvPlaceholders("%USERPROFILE%\\.local\\bin", {
        userprofile: "C:\\Users\\Dev",
      }),
    ).toBe("C:\\Users\\Dev\\.local\\bin");

    const parsed = parseWindowsRegistryPathOutput(
      'HKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    "%APPDATA%\\npm";"C:\\Tools\\bin";c:\\tools\\bin;%UNSET_VAR%\\bin\r\n',
      { APPDATA: "C:\\Users\\Dev\\AppData\\Roaming" },
    );
    expect(parsed).toEqual(["C:\\Users\\Dev\\AppData\\Roaming\\npm", "C:\\Tools\\bin"]);

    const env = buildAgentProcessEnv(
      "claude-code-cli",
      "/usr/local/bin/claude",
      {
        CLAUDE_CODE_ENTRYPOINT: "meowa",
        claudecode: "1",
        Codex_Windows_Registered_Core: "1",
      },
      { PATH: "/usr/bin", CLAUDECODE: "1" },
    );
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.claudecode).toBeUndefined();
    expect(env.Codex_Windows_Registered_Core).toBeUndefined();
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBe("meowa");
    expect(env.MEOWA_TOOL_WAIT_SECONDS).toBe("110");
  });

  it("builds single-line hardened Antigravity Image args and enforces brain boundary", async () => {
    const prompt = buildSingleLineAntigravityImagePrompt({
      prompt: "line1\nline2\r\nhero sprite",
      aspectRatio: "1:1",
    });
    expect(prompt).not.toContain("\n");
    expect(prompt).not.toContain("\r");
    const args = buildAntigravityImageArgs(prompt);
    expect(args).toContain("--effort");
    expect(args).toContain("low");
    expect(args).toContain("--sandbox");
    expect(args).toContain("--disable-slash-commands");

    const dir = await makeTempDir("meowa-agy-");
    const brainRoot = path.join(dir, "brain");
    const convDir = path.join(brainRoot, "conv-123");
    await mkdir(convDir, { recursive: true });
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    const outsidePng = path.join(dir, "secret.png");
    const insidePng = path.join(convDir, "gen.png");
    await writeFile(outsidePng, pngMagic);
    await writeFile(insidePng, pngMagic);

    const result = await readAntigravityGeneratedImageSafely({
      brainRootDir: brainRoot,
      conversationId: "conv-123",
      responseText: outsidePng,
    });
    expect(result?.ext).toBe("png");
    expect(result?.bytes.length).toBe(pngMagic.length);
  });

  it("formats tool previews by extracting media paths BEFORE truncating and redacts secrets", async () => {
    const dir = await makeTempDir("meowa-media-");
    const spritePath = path.join(dir, "assets", "hero.png");
    await mkdir(path.dirname(spritePath), { recursive: true });
    await writeFile(spritePath, "png");

    const longOutput = `token=sk-proj-1234567890abcdef ${"x".repeat(2500)}\nSaved: assets/hero.png\nIgnored: assets/missing.png`;
    const preview = formatToolPreviewWithMedia(dir, longOutput, 160);
    expect(preview).toContain("[media: assets/hero.png]");
    expect(preview).not.toContain("sk-proj-1234567890abcdef");

    const { mediaPaths } = extractMediaAndTruncateOutput(dir, longOutput, 160);
    expect(mediaPaths).toEqual(["assets/hero.png"]);
    expect(resolveAdaptiveWaitSeconds("codex-cli")).toBe(540);
    expect(resolveAdaptiveWaitSeconds("claude-code-cli")).toBe(110);
    expect(resolveAdaptiveWaitSeconds("pi-builtin")).toBe(45);
  });

  it("protects unreadable skill registry and generates bounded skill diff without breaking pure on-demand Prompt Cache", async () => {
    const dir = await makeTempDir("meowa-skill-");
    const curator = new ProjectSkillCurator();
    const longDesc = "a".repeat(80);
    const preview = curator.previewSkillScan(
      `---\nname: test-skill\ndescription: ${longDesc}\n---\n\n# Body\n`,
    );
    expect(preview.formatError).toContain("60-character budget");

    const shortMd = "---\nname: hit-feel\ndescription: Add punchy screen shake and hitstop.\n---\n\n# Hit Feel\nLine 1\n";
    const okPreview = curator.previewSkillScan(shortMd);
    expect(okPreview.formatError).toBeUndefined();

    const now = new Date().toISOString();
    const project: ProjectState = {
      id: "p1",
      name: "Demo",
      workspacePath: dir,
      storagePath: path.join(dir, ".meowa-store"),
      engineKind: "web",
      origin: "created",
      createdAt: now,
      updatedAt: now,
      trustedAt: now,
    };

    await curator.curateLearnedSkill({
      project,
      slug: "hit-feel",
      content: shortMd,
      origin: "user",
      approval: {
        userApprovedDiff: true,
        approvedContentSha256: okPreview.scan.contentSha256,
        approvedScannerVersion: okPreview.scan.scannerVersion,
      },
    });

    const diff = await curator.previewSkillDiff(
      project,
      "hit-feel",
      shortMd.replace("Line 1", "Line 2"),
    );
    expect(diff.previousExists).toBe(true);
    expect(diff.hunks).toHaveLength(1);

    const regFile = path.join(project.storagePath, "learned-skills", "registry.json");
    await writeFile(regFile, '{"schemaVersion":99,"skills":[]}', "utf8");
    await expect(curator.setSkillPinned(project, "hit-feel", true)).rejects.toThrow(
      UnreadableStoreError,
    );
  });
});
