#!/usr/bin/env node
// 纯 JS 应用图标生成器（零 sharp 原生依赖）：
// 从品牌横版 Logo（src/renderer/assets/meowa-logo.png）左侧精准裁切正方形猫头标志，
// 双线性重采样生成 256x256 resources/icon.png 及含 256/128/64/48/32/16 多分辨率的 Windows resources/icon.ico。
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
} from "../packages/godot-exporters/dist/pngCodec.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const logoPngPath = path.join(repoRoot, "src", "renderer", "assets", "meowa-logo.png");
const outPngPath = path.join(repoRoot, "resources", "icon.png");
const outIcoPath = path.join(repoRoot, "resources", "icon.ico");

/** 探测横版 Logo 左侧独立图标的紧凑非透明边界框（以首段连续非空列为准，排除右侧文字） */
function detectLeftEmblemBounds(rgba, width, height) {
  let startX = -1;
  let endX = -1;
  for (let x = 0; x < width; x += 1) {
    let colOpaque = false;
    for (let y = 0; y < height; y += 1) {
      if (rgba[(y * width + x) * 4 + 3] > 12) {
        colOpaque = true;
        break;
      }
    }
    if (colOpaque) {
      if (startX < 0) startX = x;
      endX = x;
    } else if (startX >= 0) {
      // 遇到标志与文字之间的透明分隔列，停止扫描
      break;
    }
  }
  if (startX < 0 || endX <= startX) {
    const side = Math.min(width, height);
    return { x: 0, y: 0, size: side };
  }

  let minY = height;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] > 12) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const boxW = endX - startX + 1;
  const boxH = Math.max(1, maxY - minY + 1);
  const size = Math.max(boxW, boxH);
  const cx = startX + Math.floor(boxW / 2);
  const cy = minY + Math.floor(boxH / 2);
  return {
    x: Math.max(0, Math.min(width - size, cx - Math.floor(size / 2))),
    y: Math.max(0, Math.min(height - size, cy - Math.floor(size / 2))),
    size,
  };
}

/** 从源图按指定方形区域裁切出 RGBA 缓冲 */
function cropSquare(rgba, srcW, srcH, box) {
  const out = new Uint8Array(box.size * box.size * 4);
  for (let y = 0; y < box.size; y += 1) {
    const sy = box.y + y;
    if (sy < 0 || sy >= srcH) continue;
    for (let x = 0; x < box.size; x += 1) {
      const sx = box.x + x;
      if (sx < 0 || sx >= srcW) continue;
      const sIdx = (sy * srcW + sx) * 4;
      const dIdx = (y * box.size + x) * 4;
      out[dIdx] = rgba[sIdx];
      out[dIdx + 1] = rgba[sIdx + 1];
      out[dIdx + 2] = rgba[sIdx + 2];
      out[dIdx + 3] = rgba[sIdx + 3];
    }
  }
  return out;
}

/** 预乘 Alpha 双线性重采样（缩小高对比度图标边缘不发黑、无锯齿） */
function resizeRgbaBilinear(src, srcSize, dstSize) {
  const dst = new Uint8Array(dstSize * dstSize * 4);
  const scale = srcSize / dstSize;
  for (let dy = 0; dy < dstSize; dy += 1) {
    const fy = (dy + 0.5) * scale - 0.5;
    const y0 = Math.max(0, Math.min(srcSize - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(srcSize - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));

    for (let dx = 0; dx < dstSize; dx += 1) {
      const fx = (dx + 0.5) * scale - 0.5;
      const x0 = Math.max(0, Math.min(srcSize - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(srcSize - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const i00 = (y0 * srcSize + x0) * 4;
      const i10 = (y0 * srcSize + x1) * 4;
      const i01 = (y1 * srcSize + x0) * 4;
      const i11 = (y1 * srcSize + x1) * 4;

      const a00 = src[i00 + 3] / 255;
      const a10 = src[i10 + 3] / 255;
      const a01 = src[i01 + 3] / 255;
      const a11 = src[i11 + 3] / 255;

      const alpha = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
      const outIdx = (dy * dstSize + dx) * 4;
      if (alpha <= 1e-4) {
        dst[outIdx + 3] = 0;
        continue;
      }
      const r = (src[i00] * a00 * w00 + src[i10] * a10 * w10 + src[i01] * a01 * w01 + src[i11] * a11 * w11) / alpha;
      const g = (src[i00 + 1] * a00 * w00 + src[i10 + 1] * a10 * w10 + src[i01 + 1] * a01 * w01 + src[i11 + 1] * a11 * w11) / alpha;
      const b = (src[i00 + 2] * a00 * w00 + src[i10 + 2] * a10 * w10 + src[i01 + 2] * a01 * w01 + src[i11 + 2] * a11 * w11) / alpha;

      dst[outIdx] = Math.round(Math.max(0, Math.min(255, r)));
      dst[outIdx + 1] = Math.round(Math.max(0, Math.min(255, g)));
      dst[outIdx + 2] = Math.round(Math.max(0, Math.min(255, b)));
      dst[outIdx + 3] = Math.round(Math.max(0, Math.min(255, alpha * 255)));
    }
  }
  return dst;
}

/** 将多分辨率 PNG 封装为标准 Windows ICO 二进制容器（Vista+ 原生支持 PNG-in-ICO，画质无损） */
function packPngEntriesToIco(entries) {
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + entries.length * dirEntrySize;
  const totalBytes = offset + entries.reduce((sum, item) => sum + item.png.byteLength, 0);
  const buf = Buffer.alloc(totalBytes);

  // ICONDIR 头部：reserved=0, type=1 (ICO), count=entries.length
  buf.writeUInt16LE(0, 0);
  buf.writeUInt16LE(1, 2);
  buf.writeUInt16LE(entries.length, 4);

  entries.forEach((entry, idx) => {
    const dirOff = headerSize + idx * dirEntrySize;
    // ICO 规范中 256 像素以 0 表示
    const dimByte = entry.size >= 256 ? 0 : entry.size;
    buf.writeUInt8(dimByte, dirOff);
    buf.writeUInt8(dimByte, dirOff + 1);
    buf.writeUInt8(0, dirOff + 2);
    buf.writeUInt8(0, dirOff + 3);
    buf.writeUInt16LE(1, dirOff + 4);
    buf.writeUInt16LE(32, dirOff + 6);
    buf.writeUInt32LE(entry.png.byteLength, dirOff + 8);
    buf.writeUInt32LE(offset, dirOff + 12);

    Buffer.from(entry.png).copy(buf, offset);
    offset += entry.png.byteLength;
  });

  return buf;
}

async function main() {
  const logoBytes = await readFile(logoPngPath);
  const decoded = await decodePngBytesToRgba(logoBytes);
  const bounds = detectLeftEmblemBounds(decoded.rgba, decoded.width, decoded.height);
  const emblemSquare = cropSquare(decoded.rgba, decoded.width, decoded.height, bounds);

  const sizes = [256, 128, 64, 48, 32, 16];
  const entries = [];
  for (const size of sizes) {
    const resized = resizeRgbaBilinear(emblemSquare, bounds.size, size);
    const png = await encodeRgbaToPngBytes(resized, size, size);
    entries.push({ size, png });
  }

  const icon256 = entries[0].png;
  const icoBuffer = packPngEntriesToIco(entries);
  await writeFile(outPngPath, icon256);
  await writeFile(outIcoPath, icoBuffer);
  console.log(
    `[generate-app-icons] 已生成应用图标: icon.png (${icon256.byteLength}B), icon.ico (${icoBuffer.byteLength}B, 裁切区 ${bounds.x},${bounds.y} ${bounds.size}x${bounds.size})`,
  );
}

void main();
