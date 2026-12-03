// 像素画质检分析器（检测半透明杂边、调色板色数、8 邻域孤立噪点率与角色站立基线行）
import { decodePngBytesToRgba } from "./pngCodec.js";
import type { RgbaSurface } from "./pixelArtFixer.js";

export interface PixelArtCheckExpectations {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly maxColors?: number | undefined;
  readonly baselineRow?: number | undefined;
}

export interface PixelArtCheckItem {
  readonly id: "size" | "alpha" | "colors" | "isolated" | "outline" | "feet_row" | "center_x";
  readonly status: "pass" | "fail" | "info";
  readonly value: string;
  readonly expected?: string | undefined;
}

export interface PixelArtCheckReport {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly detectedScale: number;
  readonly semiTransparentPixels: number;
  readonly colorCount: number;
  readonly isolatedRatio: number;
  readonly feetRow: number | null;
  readonly centerX: number | null;
  readonly passed: boolean;
  readonly items: ReadonlyArray<PixelArtCheckItem>;
}

export interface PixelArtBatchCheckResult {
  readonly reports: ReadonlyArray<PixelArtCheckReport>;
  readonly shared?: {
    readonly sameSize: boolean;
    readonly sameBaseline: boolean;
    readonly totalColors: number;
  };
}

const ISOLATED_RATIO_LIMIT = 0.12;
const ALPHA_THRESHOLD = 128;

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const r = x % y;
    x = y;
    y = r;
  }
  return Math.max(1, x);
}

function detectExactNearestScale(image: RgbaSurface, expected: PixelArtCheckExpectations): number {
  if (
    expected.width &&
    expected.height &&
    image.width % expected.width === 0 &&
    image.height % expected.height === 0 &&
    image.width / expected.width === image.height / expected.height
  ) {
    return Math.max(1, image.width / expected.width);
  }

  let scale = gcd(image.width, image.height);
  const { data, width, height } = image;
  for (let y = 0; y < height && scale > 1; y += 1) {
    let runLen = 1;
    for (let x = 1; x < width; x += 1) {
      const a = (y * width + x - 1) * 4;
      const b = (y * width + x) * 4;
      const same =
        (data[a + 3] === 0 && data[b + 3] === 0) ||
        (data[a] === data[b] &&
          data[a + 1] === data[b + 1] &&
          data[a + 2] === data[b + 2] &&
          data[a + 3] === data[b + 3]);
      if (same) {
        runLen += 1;
      } else {
        scale = gcd(scale, runLen);
        runLen = 1;
      }
    }
    scale = gcd(scale, runLen);
  }

  for (let x = 0; x < width && scale > 1; x += 1) {
    let runLen = 1;
    for (let y = 1; y < height; y += 1) {
      const a = ((y - 1) * width + x) * 4;
      const b = (y * width + x) * 4;
      const same =
        (data[a + 3] === 0 && data[b + 3] === 0) ||
        (data[a] === data[b] &&
          data[a + 1] === data[b + 1] &&
          data[a + 2] === data[b + 2] &&
          data[a + 3] === data[b + 3]);
      if (same) {
        runLen += 1;
      } else {
        scale = gcd(scale, runLen);
        runLen = 1;
      }
    }
    scale = gcd(scale, runLen);
  }
  return Math.max(1, scale);
}

function isOuterEdgePixel(
  rgba: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  for (const [dx, dy] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height || rgba[(ny * width + nx) * 4 + 3] === 0) {
      return true;
    }
  }
  return false;
}

export function checkPixelArtBatchRgba(
  surfaces: ReadonlyArray<RgbaSurface>,
  expected: PixelArtCheckExpectations = {},
): PixelArtBatchCheckResult {
  if (surfaces.length === 0) {
    return { reports: [] };
  }
  const sharedScale = surfaces
    .map((s) => detectExactNearestScale(s, expected))
    .reduce((acc, next) => gcd(acc, next));

  const allColors = new Set<number>();
  const reports: Array<PixelArtCheckReport> = [];

  for (const surface of surfaces) {
    let semiTransparentPixels = 0;
    for (let i = 3; i < surface.data.length; i += 4) {
      const a = surface.data[i]!;
      if (a > 0 && a < 255) semiTransparentPixels += 1;
    }

    const logicalWidth = Math.max(1, Math.floor(surface.width / sharedScale));
    const logicalHeight = Math.max(1, Math.floor(surface.height / sharedScale));
    const logical = new Uint8Array(logicalWidth * logicalHeight * 4);

    for (let y = 0; y < logicalHeight; y += 1) {
      for (let x = 0; x < logicalWidth; x += 1) {
        const src = (y * sharedScale * surface.width + x * sharedScale) * 4;
        const dst = (y * logicalWidth + x) * 4;
        if (surface.data[src + 3]! >= ALPHA_THRESHOLD) {
          logical[dst] = surface.data[src]!;
          logical[dst + 1] = surface.data[src + 1]!;
          logical[dst + 2] = surface.data[src + 2]!;
          logical[dst + 3] = 255;
        }
      }
    }

    const frameColors = new Set<number>();
    let opaqueCount = 0;
    let isolatedCount = 0;
    let edgeCount = 0;
    let darkOutlineCount = 0;
    let minX = logicalWidth;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < logicalHeight; y += 1) {
      for (let x = 0; x < logicalWidth; x += 1) {
        const p = (y * logicalWidth + x) * 4;
        if (logical[p + 3] === 0) continue;
        opaqueCount += 1;
        const rgb = (logical[p]! << 16) | (logical[p + 1]! << 8) | logical[p + 2]!;
        frameColors.add(rgb);
        allColors.add(rgb);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;

        let alone = true;
        for (let dy = -1; dy <= 1 && alone; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= logicalWidth || ny >= logicalHeight) continue;
            const np = (ny * logicalWidth + nx) * 4;
            if (
              logical[np + 3] !== 0 &&
              logical[np] === logical[p] &&
              logical[np + 1] === logical[p + 1] &&
              logical[np + 2] === logical[p + 2]
            ) {
              alone = false;
              break;
            }
          }
        }
        if (alone) isolatedCount += 1;

        if (isOuterEdgePixel(logical, logicalWidth, logicalHeight, x, y)) {
          edgeCount += 1;
          if (logical[p]! + logical[p + 1]! + logical[p + 2]! < 160) {
            darkOutlineCount += 1;
          }
        }
      }
    }

    const isolatedRatio = opaqueCount > 0 ? isolatedCount / opaqueCount : 0;
    const outlineRatio = edgeCount > 0 ? darkOutlineCount / edgeCount : 0;
    const feetRow = maxY >= 0 ? maxY : null;
    const centerX = maxX >= minX ? Number(((minX + maxX) / 2).toFixed(1)) : null;

    const items: Array<PixelArtCheckItem> = [
      {
        id: "size",
        status:
          expected.width && expected.height
            ? logicalWidth === expected.width && logicalHeight === expected.height
              ? "pass"
              : "fail"
            : "info",
        value: `${String(logicalWidth)}x${String(logicalHeight)}`,
        ...(expected.width && expected.height
          ? { expected: `${String(expected.width)}x${String(expected.height)}` }
          : {}),
      },
      {
        id: "alpha",
        status: semiTransparentPixels === 0 ? "pass" : "fail",
        value: String(semiTransparentPixels),
        expected: "0",
      },
      {
        id: "colors",
        status: expected.maxColors
          ? frameColors.size <= expected.maxColors
            ? "pass"
            : "fail"
          : "info",
        value: String(frameColors.size),
        ...(expected.maxColors ? { expected: `<= ${String(expected.maxColors)}` } : {}),
      },
      {
        id: "isolated",
        status: isolatedRatio <= ISOLATED_RATIO_LIMIT ? "pass" : "fail",
        value: `${String(Math.round(isolatedRatio * 100))}%`,
        expected: "<= 12%",
      },
      {
        id: "outline",
        status: "info",
        value: `${String(Math.round(outlineRatio * 100))}%`,
      },
      {
        id: "feet_row",
        status:
          expected.baselineRow !== undefined
            ? feetRow === expected.baselineRow
              ? "pass"
              : "fail"
            : "info",
        value: feetRow === null ? "empty" : String(feetRow),
        ...(expected.baselineRow !== undefined ? { expected: String(expected.baselineRow) } : {}),
      },
      {
        id: "center_x",
        status: "info",
        value: centerX === null ? "empty" : String(centerX),
      },
    ];

    const passed = items.every((item) => item.status !== "fail");
    reports.push({
      logicalWidth,
      logicalHeight,
      detectedScale: sharedScale,
      semiTransparentPixels,
      colorCount: frameColors.size,
      isolatedRatio,
      feetRow,
      centerX,
      passed,
      items,
    });
  }

  if (reports.length < 2) {
    return { reports };
  }

  return {
    reports,
    shared: {
      sameSize: reports.every(
        (r) =>
          r.logicalWidth === reports[0]!.logicalWidth &&
          r.logicalHeight === reports[0]!.logicalHeight,
      ),
      sameBaseline: reports.every((r) => r.feetRow === reports[0]!.feetRow),
      totalColors: allColors.size,
    },
  };
}

export function checkPixelArtRgba(
  surface: RgbaSurface,
  expected: PixelArtCheckExpectations = {},
): PixelArtCheckReport {
  return checkPixelArtBatchRgba([surface], expected).reports[0]!;
}

export async function checkPixelArtPngBytes(
  pngBytes: Uint8Array,
  expected: PixelArtCheckExpectations = {},
): Promise<PixelArtCheckReport> {
  const decoded = await decodePngBytesToRgba(pngBytes);
  return checkPixelArtRgba(
    { data: decoded.rgba, width: decoded.width, height: decoded.height },
    expected,
  );
}
