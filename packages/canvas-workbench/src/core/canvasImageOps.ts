// 无限画布纯前端零依赖图像处理与导出引擎（TGA 编码 / 纯 JS 无压缩 ZIP 打包 / Godot 4 资源包 / 翻转 / 旋转 / 裁切 / 背景填色 / Alpha 杂边修复 / 精灵表拼合 / 图层合并）
// 严格遵守纯净 JS/TS 运行时红线：零 C++ 原生依赖，可在浏览器、Electron 与 Node 测试中无缝运行

export interface PixelTransformResult {
  readonly base64Png: string;
  readonly width: number;
  readonly height: number;
}

export interface NormalizedCropRect {
  /** 左边界比例 [0..1) */
  readonly x: number;
  /** 上边界比例 [0..1) */
  readonly y: number;
  /** 宽度比例 (0..1] */
  readonly width: number;
  /** 高度比例 (0..1] */
  readonly height: number;
}

export interface ZipFileEntry {
  readonly name: string;
  readonly bytes: Uint8Array;
}

// ============================================================================
// 1. 纯 JS 二进制编码器（TGA 32-bit BGRA + 标准无压缩 ZIP Archive + Godot 4 导出包）
// ============================================================================

/** 将 RGBA 像素数组编码为游戏引擎通用 32-bit 未压缩 BGRA TGA 文件字节（左下角原点标准格式） */
export function encodeRgbaToTgaBytes(
  rgba: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const header = new Uint8Array(18);
  header[2] = 2; // 未压缩真彩色图像 (Uncompressed True-Color)
  header[12] = safeW & 0xff;
  header[13] = (safeW >> 8) & 0xff;
  header[14] = safeH & 0xff;
  header[15] = (safeH >> 8) & 0xff;
  header[16] = 32; // 每像素 32 bit (BGRA)
  header[17] = 0x08; // 8 bit Alpha 通道，左下角原点

  const pixelBytes = new Uint8Array(safeW * safeH * 4);
  for (let y = 0; y < safeH; y += 1) {
    const srcRow = safeH - 1 - y;
    for (let x = 0; x < safeW; x += 1) {
      const si = (srcRow * safeW + x) * 4;
      const di = (y * safeW + x) * 4;
      pixelBytes[di] = rgba[si + 2] ?? 0; // B
      pixelBytes[di + 1] = rgba[si + 1] ?? 0; // G
      pixelBytes[di + 2] = rgba[si] ?? 0; // R
      pixelBytes[di + 3] = rgba[si + 3] ?? 255; // A
    }
  }

  const out = new Uint8Array(18 + pixelBytes.length);
  out.set(header, 0);
  out.set(pixelBytes, 18);
  return out;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 纯 JS 构造标准无压缩 ZIP（Store Method 0，兼容 Windows/macOS/Linux 解压及 Godot 导入） */
export function buildStoreZipBytes(entries: readonly ZipFileEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/u, "").replace(/\\/gu, "/");
    const nameBytes = encoder.encode(cleanName);
    const data = entry.bytes;
    const crc = computeCrc32(data);

    // Local file header (30 bytes + filename)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression: store
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, data);
    centralParts.push(cdh);
    offset += lfh.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const result = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    result.set(part, cursor);
    cursor += part.length;
  }
  return result;
}

/** 构造原版 Godot 4.6 零插件兼容的精灵导入资源包（含 PNG + .import + SpriteFrames .tres + README） */
export function buildGodotSpriteBundleZip(params: {
  readonly baseName: string;
  readonly pngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly sampling: "nearest" | "linear";
  readonly frameGrid?: {
    readonly rows: number;
    readonly columns: number;
    readonly frameCount: number;
    readonly fps?: number;
  };
}): Uint8Array {
  const safeName =
    params.baseName.replace(/[^a-zA-Z0-9_\-]/gu, "_").replace(/^_+|_+$/gu, "") || "sprite";
  const encoder = new TextEncoder();
  const entries: ZipFileEntry[] = [
    { name: `${safeName}/${safeName}.png`, bytes: params.pngBytes },
  ];

  // Godot 4 .import 推荐配置（像素图默认禁用 mipmap 并保留锐利采样）
  const importText = [
    "[remap]",
    'importer="texture"',
    'type="CompressedTexture2D"',
    "",
    "[params]",
    "compress/mode=0",
    "mipmaps/generate=false",
    `process/fix_alpha_border=${params.sampling === "nearest" ? "false" : "true"}`,
    "",
  ].join("\n");
  entries.push({
    name: `${safeName}/${safeName}.png.import`,
    bytes: encoder.encode(importText),
  });

  if (params.frameGrid && params.frameGrid.frameCount > 1) {
    const cols = Math.max(1, params.frameGrid.columns);
    const rows = Math.max(1, params.frameGrid.rows);
    const cellW = Math.max(1, Math.floor(params.width / cols));
    const cellH = Math.max(1, Math.floor(params.height / rows));
    const fps = Math.max(1, params.frameGrid.fps ?? 10);
    const subResources: string[] = [];
    const frameRefs: string[] = [];
    for (let i = 0; i < params.frameGrid.frameCount; i += 1) {
      const cx = (i % cols) * cellW;
      const cy = Math.floor(i / cols) * cellH;
      const subId = `AtlasTexture_${i}`;
      subResources.push(
        `[sub_resource type="AtlasTexture" id="${subId}"]\natlas = ExtResource("1_sheet")\nregion = Rect2(${cx}, ${cy}, ${cellW}, ${cellH})\n`,
      );
      frameRefs.push(`{\n"duration": 1.0,\n"texture": SubResource("${subId}")\n}`);
    }
    const tresText = [
      `[gd_resource type="SpriteFrames" load_steps=${params.frameGrid.frameCount + 2} format=3]`,
      "",
      `[ext_resource type="Texture2D" path="res://assets/sprites/${safeName}/${safeName}.png" id="1_sheet"]`,
      "",
      ...subResources,
      "[resource]",
      `animations = [{\n"frames": [${frameRefs.join(", ")}],\n"loop": true,\n"name": &"default",\n"speed": ${fps.toFixed(1)}\n}]`,
      "",
    ].join("\n");
    entries.push({
      name: `${safeName}/${safeName}_frames.tres`,
      bytes: encoder.encode(tresText),
    });
  }

  const readme = [
    `# ${safeName} — Godot 4.6 Asset Bundle`,
    "",
    `- Resolution: ${params.width}x${params.height}`,
    `- Texture Filter: ${params.sampling === "nearest" ? "Nearest (Pixel Art)" : "Linear (HD)"}`,
    params.frameGrid && params.frameGrid.frameCount > 1
      ? `- Animation: ${params.frameGrid.frameCount} frames (${params.frameGrid.columns}x${params.frameGrid.rows} @ ${params.frameGrid.fps ?? 10} FPS)`
      : "- Type: Static Sprite",
    "",
    "Drop this folder into your Godot project `res://assets/sprites/` directory.",
  ].join("\n");
  entries.push({
    name: `${safeName}/README.md`,
    bytes: encoder.encode(readme),
  });

  return buildStoreZipBytes(entries);
}

/** 触发浏览器下载字节流为指定文件名 */
export function triggerBytesDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType = "application/octet-stream",
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 2. 纯浏览器 Canvas2D 本地图像变形与合成操作
// ============================================================================

async function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image for local canvas transform"));
    img.src = url;
  });
}

async function canvasToBase64Png(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Failed to encode PNG from canvas");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 读取图片 URL 的原始 RGBA 与 PNG 字节（供 TGA 导出、序列帧拆包和 Godot 导出共用） */
export async function fetchImagePixelsAndPngBytes(url: string): Promise<{
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly pngBytes: Uint8Array;
}> {
  const img = await loadImageElement(url);
  const w = Math.max(1, img.naturalWidth);
  const h = Math.max(1, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Failed to encode PNG");
  return {
    width: w,
    height: h,
    rgba: new Uint8Array(imgData.data.buffer),
    pngBytes: new Uint8Array(await blob.arrayBuffer()),
  };
}

/** 将带 frameGrid 的精灵表切分为独立 PNG 帧打包成 ZIP 字节 */
export async function sliceSpriteSheetFramesToZip(params: {
  readonly url: string;
  readonly baseName: string;
  readonly rows: number;
  readonly columns: number;
  readonly frameCount: number;
}): Promise<Uint8Array> {
  const img = await loadImageElement(params.url);
  const cols = Math.max(1, params.columns);
  const rows = Math.max(1, params.rows);
  const cellW = Math.max(1, Math.floor(img.naturalWidth / cols));
  const cellH = Math.max(1, Math.floor(img.naturalHeight / rows));
  const safeBase =
    params.baseName.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/gu, "_") || "frame";

  const entries: ZipFileEntry[] = [];
  const canvas = document.createElement("canvas");
  canvas.width = cellW;
  canvas.height = cellH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  for (let i = 0; i < params.frameCount; i += 1) {
    const sx = (i % cols) * cellW;
    const sy = Math.floor(i / cols) * cellH;
    ctx.clearRect(0, 0, cellW, cellH);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, sx, sy, cellW, cellH, 0, 0, cellW, cellH);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) continue;
    entries.push({
      name: `${safeBase}_${String(i + 1).padStart(3, "0")}.png`,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    });
  }
  return buildStoreZipBytes(entries);
}

/** 水平或垂直翻转图像 */
export async function flipImageLocal(
  url: string,
  direction: "horizontal" | "vertical",
  sampling: "nearest" | "linear" = "nearest",
): Promise<PixelTransformResult> {
  const img = await loadImageElement(url);
  const w = Math.max(1, img.naturalWidth);
  const h = Math.max(1, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = sampling !== "nearest";
  ctx.save();
  if (direction === "horizontal") {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  } else {
    ctx.translate(0, h);
    ctx.scale(1, -1);
  }
  ctx.drawImage(img, 0, 0);
  ctx.restore();
  return { base64Png: await canvasToBase64Png(canvas), width: w, height: h };
}

/** 按任意角度（含 90°/180°/270° 无损像素旋转）旋转图像并自动计算外接包络画布 */
export async function rotateImageLocal(
  url: string,
  degrees: number,
  sampling: "nearest" | "linear" = "nearest",
): Promise<PixelTransformResult> {
  const img = await loadImageElement(url);
  const sw = Math.max(1, img.naturalWidth);
  const sh = Math.max(1, img.naturalHeight);
  const normDeg = ((degrees % 360) + 360) % 360;
  const rad = (normDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = Math.max(1, Math.round(sw * cos + sh * sin));
  const h = Math.max(1, Math.round(sw * sin + sh * cos));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = sampling !== "nearest";
  ctx.translate(w / 2, h / 2);
  ctx.rotate(rad);
  ctx.drawImage(img, -sw / 2, -sh / 2);
  return { base64Png: await canvasToBase64Png(canvas), width: w, height: h };
}

/** 按归一化裁切框 [0..1] 裁切图像 */
export async function cropImageLocal(
  url: string,
  rect: NormalizedCropRect,
): Promise<PixelTransformResult> {
  const img = await loadImageElement(url);
  const sw = Math.max(1, img.naturalWidth);
  const sh = Math.max(1, img.naturalHeight);
  const sx = Math.max(0, Math.min(sw - 1, Math.round(rect.x * sw)));
  const sy = Math.max(0, Math.min(sh - 1, Math.round(rect.y * sh)));
  const cw = Math.max(1, Math.min(sw - sx, Math.round(rect.width * sw)));
  const ch = Math.max(1, Math.min(sh - sy, Math.round(rect.height * sh)));

  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
  return { base64Png: await canvasToBase64Png(canvas), width: cw, height: ch };
}

/** 为透明背景图像填充纯色背景（对齐网页版 canvas.fillBackground） */
export async function fillImageBackgroundLocal(
  url: string,
  hexColor: string,
): Promise<PixelTransformResult> {
  const img = await loadImageElement(url);
  const w = Math.max(1, img.naturalWidth);
  const h = Math.max(1, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0);
  return { base64Png: await canvasToBase64Png(canvas), width: w, height: h };
}

/** Alpha 通道二值化杂边修复（消除像素图半透明毛边，对齐网页版 alphaBinarization） */
export async function repairImageAlphaLocal(
  url: string,
  threshold: number,
): Promise<PixelTransformResult> {
  const img = await loadImageElement(url);
  const w = Math.max(1, img.naturalWidth);
  const h = Math.max(1, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;
  const cut = Math.max(1, Math.min(254, Math.round(threshold)));
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]!;
    if (a < cut) {
      px[i] = 0;
      px[i + 1] = 0;
      px[i + 2] = 0;
      px[i + 3] = 0;
    } else {
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  return { base64Png: await canvasToBase64Png(canvas), width: w, height: h };
}

/** 将多张画布图像按单元格等尺寸拼合为标准精灵表（Pack Spritesheet） */
export async function packImagesToSpritesheetLocal(params: {
  readonly urls: readonly string[];
  readonly columns?: number;
  readonly padding?: number;
  readonly sampling?: "nearest" | "linear";
}): Promise<
  PixelTransformResult & { readonly columns: number; readonly rows: number; readonly frameCount: number }
> {
  const imgs = await Promise.all(params.urls.map(loadImageElement));
  if (imgs.length === 0) throw new Error("No images to pack");
  const cols = Math.max(
    1,
    Math.round(params.columns ?? Math.ceil(Math.sqrt(imgs.length))),
  );
  const rows = Math.ceil(imgs.length / cols);
  const pad = Math.max(0, Math.round(params.padding ?? 0));
  const cellW = Math.max(...imgs.map((i) => i.naturalWidth)) + pad * 2;
  const cellH = Math.max(...imgs.map((i) => i.naturalHeight)) + pad * 2;

  const canvas = document.createElement("canvas");
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = params.sampling !== "nearest";

  imgs.forEach((img, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = col * cellW + Math.floor((cellW - img.naturalWidth) / 2);
    const oy = row * cellH + Math.floor((cellH - img.naturalHeight) / 2);
    ctx.drawImage(img, ox, oy);
  });

  return {
    base64Png: await canvasToBase64Png(canvas),
    width: canvas.width,
    height: canvas.height,
    columns: cols,
    rows,
    frameCount: imgs.length,
  };
}

/** 按当前世界坐标与图层顺序将多张选中图像合并烘焙为一张复合 PNG */
export async function mergeCanvasImagesLocal(
  items: ReadonlyArray<{
    readonly url: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly sampling: "nearest" | "linear";
  }>,
): Promise<PixelTransformResult & { readonly originX: number; readonly originY: number }> {
  if (items.length === 0) throw new Error("No images to merge");
  const imgs = await Promise.all(items.map((it) => loadImageElement(it.url)));
  const minX = Math.min(...items.map((i) => i.x));
  const minY = Math.min(...items.map((i) => i.y));
  const maxX = Math.max(...items.map((i) => i.x + i.width));
  const maxY = Math.max(...items.map((i) => i.y + i.height));

  // 控制最大画幅在 4096px 以内防止内存溢出
  const rawW = Math.max(1, maxX - minX);
  const rawH = Math.max(1, maxY - minY);
  const scale = Math.min(1, 4096 / Math.max(rawW, rawH));
  const outW = Math.max(1, Math.round(rawW * scale));
  const outH = Math.max(1, Math.round(rawH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  items.forEach((item, idx) => {
    const img = imgs[idx]!;
    ctx.imageSmoothingEnabled = item.sampling !== "nearest";
    ctx.drawImage(
      img,
      Math.round((item.x - minX) * scale),
      Math.round((item.y - minY) * scale),
      Math.max(1, Math.round(item.width * scale)),
      Math.max(1, Math.round(item.height * scale)),
    );
  });

  return {
    base64Png: await canvasToBase64Png(canvas),
    width: outW,
    height: outH,
    originX: minX,
    originY: minY,
  };
}
