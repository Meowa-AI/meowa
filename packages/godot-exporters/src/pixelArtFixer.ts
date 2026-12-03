/*
 * @license MIT
 * Copyright (c) theAmusing (ported from perfect-pixel 0.1.4)
 * 伪像素网格自动探测（2D FFT + Sobel 梯度吸附）与色阶合并修复算法
 */

import { decodePngBytesToRgba, encodeRgbaToPngBytes } from "./pngCodec.js";

export interface RgbaSurface {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface PixelArtFixOptions {
  readonly upscaleToSource?: boolean | undefined;
  readonly mergeColorDistance?: number | undefined;
}

export interface PixelArtFixOutput {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly colorCount: number;
}

const MAX_INPUT_PIXELS = 4_000_000;
const WORKING_MAX_SIDE = 1024;
const SMALL_SIDE = 64;
const SMALL_TARGET = 256;
const ALPHA_THRESHOLD = 128;
const DEFAULT_MERGE_DISTANCE = 24;
const MIN_CELL_PIXELS = 4;
const MAX_FFT_PIXEL_SIZE = 20;
const MAX_ASPECT_RATIO = 1.5;
const MIN_LOGICAL_CELLS = 16;
const PEAK_WIDTH = 6;
const REFINE_INTENSITY = 1 / 3;
const FFT_MAX_SIDE = 1024;

function rgbToGray(image: RgbaSurface): Float32Array {
  const gray = new Float32Array(image.width * image.height);
  for (let i = 0; i < gray.length; i += 1) {
    const p = i * 4;
    gray[i] = 0.299 * image.data[p]! + 0.587 * image.data[p + 1]! + 0.114 * image.data[p + 2]!;
  }
  return gray;
}

function normalizeMinMax(values: Float64Array): Float64Array {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const out = new Float64Array(values.length);
  if (max - min < 1e-8) return out;
  for (let i = 0; i < values.length; i += 1) {
    out[i] = (values[i]! - min) / (max - min);
  }
  return out;
}

function reflectIndex(index: number, size: number): number {
  if (size <= 1) return 0;
  let cur = index;
  while (cur < 0 || cur >= size) {
    cur = cur < 0 ? -cur : 2 * (size - 1) - cur;
  }
  return cur;
}

function computeGradientProjections(
  gray: Float32Array,
  width: number,
  height: number,
): { readonly gradX: Float64Array; readonly gradY: Float64Array } {
  const gradX = new Float64Array(width);
  const gradY = new Float64Array(height);
  const at = (x: number, y: number) =>
    gray[reflectIndex(y, height) * width + reflectIndex(x, width)]!;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const gx =
        -at(x - 1, y - 1) +
        at(x + 1, y - 1) -
        2 * at(x - 1, y) +
        2 * at(x + 1, y) -
        at(x - 1, y + 1) +
        at(x + 1, y + 1);
      const gy =
        -at(x - 1, y - 1) -
        2 * at(x, y - 1) -
        at(x + 1, y - 1) +
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1);
      gradX[x] = gradX[x]! + Math.abs(gx);
      gradY[y] = gradY[y]! + Math.abs(gy);
    }
  }
  return { gradX, gradY };
}

function smooth1d(values: Float64Array, windowSize = 17): Float64Array {
  const size = windowSize % 2 === 0 ? windowSize + 1 : windowSize;
  const sigma = size / 6;
  const half = Math.floor(size / 2);
  const kernel = new Float64Array(size);
  let sum = 0;
  for (let i = 0; i < size; i += 1) {
    kernel[i] = Math.exp(-((i - half) ** 2) / (2 * sigma * sigma));
    sum += kernel[i]!;
  }
  for (let i = 0; i < size; i += 1) {
    kernel[i] = kernel[i]! / (sum + 1e-8);
  }
  const result = new Float64Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    let acc = 0;
    for (let offset = -half; offset <= half; offset += 1) {
      const src = i + offset;
      if (src >= 0 && src < values.length) {
        acc += values[src]! * kernel[offset + half]!;
      }
    }
    result[i] = acc;
  }
  return result;
}

function detectSpectrumPeak(
  projection: Float64Array,
  peakWidth = PEAK_WIDTH,
  relativeThreshold = 0.35,
  minDistance = 6,
): number | undefined {
  const center = Math.floor(projection.length / 2);
  let max = Number.NEGATIVE_INFINITY;
  for (const v of projection) {
    if (v > max) max = v;
  }
  if (max < 1e-6) return undefined;
  const threshold = max * relativeThreshold;
  const candidates: Array<{ readonly index: number; readonly score: number }> = [];

  for (let i = 1; i < projection.length - 1; i += 1) {
    let isPeak = true;
    for (let step = 1; step < peakWidth; step += 1) {
      if (i - step < 0 || i + step >= projection.length) continue;
      if (
        projection[i - step + 1]! < projection[i - step]! ||
        projection[i + step - 1]! < projection[i + step]!
      ) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak || projection[i]! < threshold) continue;
    let climb = 0;
    for (let step = i; step > 0; step -= 1) {
      if (projection[step]! > projection[step - 1]!) {
        climb = Math.abs(projection[i]! - projection[step - 1]!);
      } else {
        break;
      }
    }
    let fall = 0;
    for (let step = i; step < projection.length - 1; step += 1) {
      if (projection[step]! > projection[step + 1]!) {
        fall = Math.abs(projection[i]! - projection[step + 1]!);
      } else {
        break;
      }
    }
    candidates.push({ index: i, score: Math.max(climb, fall) });
  }

  const left = candidates
    .filter((c) => c.index < center - minDistance && c.index > center * 0.15)
    .sort((a, b) => b.score - a.score);
  const right = candidates
    .filter((c) => c.index > center + minDistance && c.index < center * 1.85)
    .sort((a, b) => b.score - a.score);
  if (left.length === 0 || right.length === 0) return undefined;
  return Math.abs(right[0]!.index - left[0]!.index) / 2;
}

function fftRadix2(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  for (let i = 1, bit = 0; i < n; i += 1) {
    let mask = n >> 1;
    for (; (bit & mask) !== 0; mask >>= 1) bit ^= mask;
    bit ^= mask;
    if (i < bit) {
      const tr = real[i]!;
      real[i] = real[bit]!;
      real[bit] = tr;
      const ti = imag[i]!;
      imag[i] = imag[bit]!;
      imag[bit] = ti;
    }
  }
  for (let len = 2; len <= n; len *= 2) {
    const angle = (-2 * Math.PI) / len;
    const stepReal = Math.cos(angle);
    const stepImag = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let twReal = 1;
      let twImag = 0;
      const half = len >> 1;
      for (let offset = 0; offset < half; offset += 1) {
        const even = start + offset;
        const odd = even + half;
        const oddR = real[odd]! * twReal - imag[odd]! * twImag;
        const oddI = real[odd]! * twImag + imag[odd]! * twReal;
        real[odd] = real[even]! - oddR;
        imag[odd] = imag[even]! - oddI;
        real[even] = real[even]! + oddR;
        imag[even] = imag[even]! + oddI;
        const nextTwR = twReal * stepReal - twImag * stepImag;
        twImag = twReal * stepImag + twImag * stepReal;
        twReal = nextTwR;
      }
    }
  }
}

function compute2dFftMagnitude(gray: Float32Array, width: number, height: number): Float64Array {
  const real = Float64Array.from(gray);
  const imag = new Float64Array(gray.length);
  const rowR = new Float64Array(width);
  const rowI = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    rowR.set(real.subarray(y * width, (y + 1) * width));
    rowI.fill(0);
    fftRadix2(rowR, rowI);
    real.set(rowR, y * width);
    imag.set(rowI, y * width);
  }
  const colR = new Float64Array(height);
  const colI = new Float64Array(height);
  const mag = new Float64Array(gray.length);
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      colR[y] = real[y * width + x]!;
      colI[y] = imag[y * width + x]!;
    }
    fftRadix2(colR, colI);
    for (let y = 0; y < height; y += 1) {
      mag[y * width + x] = Math.hypot(colR[y]!, colI[y]!);
    }
  }
  return mag;
}

function estimateGridViaFft(
  source: Float32Array,
  sourceWidth: number,
  sourceHeight: number,
): { readonly gridWidth: number; readonly gridHeight: number } | undefined {
  const pow2 = (s: number) => Math.min(2 ** Math.ceil(Math.log2(Math.max(2, s))), FFT_MAX_SIDE);
  const width = pow2(sourceWidth);
  const height = pow2(sourceHeight);
  const padded = new Float32Array(width * height);
  const copyW = Math.min(sourceWidth, width);
  const copyH = Math.min(sourceHeight, height);
  for (let y = 0; y < copyH; y += 1) {
    padded.set(source.subarray(y * sourceWidth, y * sourceWidth + copyW), y * width);
  }
  const mag = compute2dFftMagnitude(padded, width, height);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < mag.length; i += 1) {
    const v = 1 - Math.log1p(mag[i]!);
    mag[i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min < 1e-8 ? 0 : max - min;
  const cols = 2 * Math.floor(width / 2);
  const rows = 2 * Math.floor(height / 2);
  const rowSum = new Float64Array(height);
  const colSum = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    const sy = (y + Math.floor(height / 2)) % height;
    for (let x = 0; x < width; x += 1) {
      const sx = (x + Math.floor(width / 2)) % width;
      const val = range > 0 ? (mag[y * width + x]! - min) / range : 0;
      if (sx < cols) rowSum[sy] = rowSum[sy]! + val;
      if (sy < rows) colSum[sx] = colSum[sx]! + val;
    }
  }
  const scaleRow = detectSpectrumPeak(smooth1d(normalizeMinMax(rowSum)));
  const scaleCol = detectSpectrumPeak(smooth1d(normalizeMinMax(colSum)));
  if (!scaleRow || !scaleCol || scaleRow <= 0 || scaleCol <= 0) return undefined;
  return {
    gridWidth: (scaleCol * sourceWidth) / width,
    gridHeight: (scaleRow * sourceHeight) / height,
  };
}

function estimateGridViaGradient(
  gray: Float32Array,
  width: number,
  height: number,
): { readonly gridWidth: number; readonly gridHeight: number } | undefined {
  const { gradX, gradY } = computeGradientProjections(gray, width, height);
  const findPeaks = (values: Float64Array) => {
    let max = 0;
    for (const v of values) if (v > max) max = v;
    const threshold = 0.2 * max;
    const peaks: Array<number> = [];
    for (let i = 1; i < values.length - 1; i += 1) {
      if (
        values[i]! > values[i - 1]! &&
        values[i]! > values[i + 1]! &&
        values[i]! >= threshold &&
        (peaks.length === 0 || i - peaks[peaks.length - 1]! >= 4)
      ) {
        peaks.push(i);
      }
    }
    return peaks;
  };
  const px = findPeaks(gradX);
  const py = findPeaks(gradY);
  if (px.length < 4 || py.length < 4) return undefined;
  const medianDiff = (pts: ReadonlyArray<number>) => {
    const diffs = pts
      .slice(1)
      .map((v, idx) => v - pts[idx]!)
      .sort((a, b) => a - b);
    const mid = Math.floor(diffs.length / 2);
    return diffs.length % 2 === 1 ? diffs[mid]! : (diffs[mid - 1]! + diffs[mid]!) / 2;
  };
  return { gridWidth: width / medianDiff(px), gridHeight: height / medianDiff(py) };
}

function detectLogicalGridScale(
  gray: Float32Array,
  width: number,
  height: number,
): { readonly gridWidth: number; readonly gridHeight: number } | undefined {
  let grid = estimateGridViaFft(gray, width, height);
  if (grid) {
    const px = width / grid.gridWidth;
    const py = height / grid.gridHeight;
    if (
      Math.min(px, py) < MIN_CELL_PIXELS ||
      Math.max(px, py) > MAX_FFT_PIXEL_SIZE ||
      px / py > MAX_ASPECT_RATIO ||
      py / px > MAX_ASPECT_RATIO
    ) {
      grid = estimateGridViaGradient(gray, width, height);
    }
  } else {
    grid = estimateGridViaGradient(gray, width, height);
  }
  if (!grid) return undefined;
  const px = width / grid.gridWidth;
  const py = height / grid.gridHeight;
  const pixelSize =
    px / py > MAX_ASPECT_RATIO || py / px > MAX_ASPECT_RATIO ? Math.min(px, py) : (px + py) / 2;
  if (
    !Number.isFinite(pixelSize) ||
    pixelSize < MIN_CELL_PIXELS ||
    Math.max(width, height) / pixelSize < MIN_LOGICAL_CELLS
  ) {
    return undefined;
  }
  return {
    gridWidth: Math.round(width / pixelSize),
    gridHeight: Math.round(height / pixelSize),
  };
}

function snapGridLine(origin: number, range: number, gradient: Float64Array): number {
  let best = Math.round(origin);
  let max = 0;
  for (const v of gradient) if (v > max) max = v;
  if (max < 1e-6) return best;
  let strongest = Number.NEGATIVE_INFINITY;
  const bound = Math.round(range);
  for (let offset = -bound; offset <= bound; offset += 1) {
    const c = Math.round(origin + offset);
    if (c <= 0 || c >= gradient.length - 1) continue;
    if (
      gradient[c]! > gradient[c - 1]! &&
      gradient[c]! > gradient[c + 1]! &&
      gradient[c]! > strongest
    ) {
      strongest = gradient[c]!;
      best = c;
    }
  }
  return best;
}

function refineGridCoordinates(size: number, cells: number, gradient: Float64Array): Array<number> {
  const cell = size / cells;
  const coords: Array<number> = [];
  const centerLine = snapGridLine(size / 2, cell, gradient);
  let line = centerLine;
  while (line < size + cell / 2) {
    line = snapGridLine(line, cell * REFINE_INTENSITY, gradient);
    coords.push(line);
    line += cell;
  }
  line = centerLine - cell;
  while (line > -cell / 2) {
    line = snapGridLine(line, cell * REFINE_INTENSITY, gradient);
    coords.push(line);
    line -= cell;
  }
  return coords.sort((a, b) => a - b);
}

function sampleCellCenters(
  image: RgbaSurface,
  xCoords: ReadonlyArray<number>,
  yCoords: ReadonlyArray<number>,
): RgbaSurface {
  const width = Math.max(1, xCoords.length - 1);
  const height = Math.max(1, yCoords.length - 1);
  const data = new Uint8Array(width * height * 4);
  const clamp = (v: number, limit: number) => Math.min(limit - 1, Math.max(0, Math.trunc(v)));
  for (let y = 0; y < height; y += 1) {
    const sy = clamp((yCoords[y]! + yCoords[y + 1]!) * 0.5, image.height);
    for (let x = 0; x < width; x += 1) {
      const sx = clamp((xCoords[x]! + xCoords[x + 1]!) * 0.5, image.width);
      const src = (sy * image.width + sx) * 4;
      const dst = (y * width + x) * 4;
      data[dst] = image.data[src]!;
      data[dst + 1] = image.data[src + 1]!;
      data[dst + 2] = image.data[src + 2]!;
      data[dst + 3] = image.data[src + 3]!;
    }
  }
  return { data, width, height };
}

function fixAlmostSquare(image: RgbaSurface): RgbaSurface {
  const { width, height, data } = image;
  if (Math.abs(width - height) !== 1) return image;
  const rebuild = (nw: number, nh: number, mapIndex: (x: number, y: number) => number) => {
    const next = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y += 1) {
      for (let x = 0; x < nw; x += 1) {
        const src = mapIndex(x, y) * 4;
        next.set(data.subarray(src, src + 4), (y * nw + x) * 4);
      }
    }
    return { data: next, width: nw, height: nh };
  };
  if (width > height) {
    return width % 2 === 1
      ? rebuild(width - 1, height, (x, y) => y * width + x)
      : rebuild(width, height + 1, (x, y) => Math.max(0, y - 1) * width + x);
  }
  return height % 2 === 1
    ? rebuild(width, height - 1, (x, y) => y * width + x)
    : rebuild(width + 1, height, (x, y) => y * width + Math.max(0, x - 1));
}

function resizeNearest(
  source: RgbaSurface,
  targetWidth: number,
  targetHeight: number,
): RgbaSurface {
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y += 1) {
    const sy = Math.min(source.height - 1, Math.floor((y * source.height) / targetHeight));
    for (let x = 0; x < targetWidth; x += 1) {
      const sx = Math.min(source.width - 1, Math.floor((x * source.width) / targetWidth));
      const src = (sy * source.width + sx) * 4;
      out.set(source.data.subarray(src, src + 4), (y * targetWidth + x) * 4);
    }
  }
  return { data: out, width: targetWidth, height: targetHeight };
}

function resizeBilinear(
  source: RgbaSurface,
  targetWidth: number,
  targetHeight: number,
): RgbaSurface {
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  const scaleX = source.width / targetWidth;
  const scaleY = source.height / targetHeight;
  for (let y = 0; y < targetHeight; y += 1) {
    const sy = Math.min(source.height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const top = Math.floor(sy);
    const bottom = Math.min(source.height - 1, top + 1);
    const wy = sy - top;
    for (let x = 0; x < targetWidth; x += 1) {
      const sx = Math.min(source.width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const left = Math.floor(sx);
      const right = Math.min(source.width - 1, left + 1);
      const wx = sx - left;
      const dst = (y * targetWidth + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const at = (col: number, row: number) => source.data[(row * source.width + col) * 4 + c]!;
        out[dst + c] = Math.round(
          at(left, top) * (1 - wx) * (1 - wy) +
            at(right, top) * wx * (1 - wy) +
            at(left, bottom) * (1 - wx) * wy +
            at(right, bottom) * wx * wy,
        );
      }
    }
  }
  return { data: out, width: targetWidth, height: targetHeight };
}

function prepareWorkingSurface(source: RgbaSurface): RgbaSurface {
  let working: RgbaSurface = {
    data: new Uint8Array(source.data),
    width: source.width,
    height: source.height,
  };
  if (Math.min(working.width, working.height) < SMALL_SIDE) {
    const factor = Math.ceil((SMALL_TARGET + 1) / Math.min(working.width, working.height));
    working = resizeNearest(working, working.width * factor, working.height * factor);
  }
  if (Math.max(working.width, working.height) > WORKING_MAX_SIDE) {
    const factor = WORKING_MAX_SIDE / Math.max(working.width, working.height);
    working = resizeBilinear(
      working,
      Math.max(1, Math.round(working.width * factor)),
      Math.max(1, Math.round(working.height * factor)),
    );
  }
  const cleaned = new Uint8Array(working.data);
  for (let i = 0; i < cleaned.length; i += 4) {
    if (cleaned[i + 3] === 0) {
      cleaned[i] = 0;
      cleaned[i + 1] = 0;
      cleaned[i + 2] = 0;
    }
  }
  return { data: cleaned, width: working.width, height: working.height };
}

function cleanAlphaAndMergeNearColors(data: Uint8Array, maxDist: number): number {
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < ALPHA_THRESHOLD) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
    } else {
      data[i + 3] = 255;
      const key = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const sortedColors = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([rgb]) => rgb);
  const canonical: Array<number> = [];
  const remap = new Map<number, number>();
  const distSqLimit = maxDist * maxDist;

  for (const rgb of sortedColors) {
    const r = (rgb >>> 16) & 0xff;
    const g = (rgb >>> 8) & 0xff;
    const b = rgb & 0xff;
    let matched = -1;
    for (const target of canonical) {
      const dr = r - ((target >>> 16) & 0xff);
      const dg = g - ((target >>> 8) & 0xff);
      const db = b - (target & 0xff);
      if (dr * dr + dg * dg + db * db <= distSqLimit) {
        matched = target;
        break;
      }
    }
    if (matched === -1) {
      canonical.push(rgb);
      remap.set(rgb, rgb);
    } else {
      remap.set(rgb, matched);
    }
  }

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    const mapped = remap.get(key) ?? key;
    data[i] = (mapped >>> 16) & 0xff;
    data[i + 1] = (mapped >>> 8) & 0xff;
    data[i + 2] = mapped & 0xff;
  }
  return canonical.length;
}

export function fixPixelArtRgba(
  source: RgbaSurface,
  options: PixelArtFixOptions = {},
): PixelArtFixOutput {
  if (source.width <= 0 || source.height <= 0 || source.width * source.height > MAX_INPUT_PIXELS) {
    throw new Error("Pixel art fixer supports positive image dimensions up to 4 megapixels.");
  }
  if (source.data.length !== source.width * source.height * 4) {
    throw new Error("RGBA byte length does not match width * height * 4.");
  }

  const working = prepareWorkingSurface(source);
  const gray = rgbToGray(working);
  const grid = detectLogicalGridScale(gray, working.width, working.height);
  if (!grid) {
    throw new Error(
      "No regular pixel grid could be detected in this image. Ensure the input is pixel-style art.",
    );
  }

  const { gradX, gradY } = computeGradientProjections(gray, working.width, working.height);
  const xCoords = refineGridCoordinates(working.width, grid.gridWidth, gradX);
  const yCoords = refineGridCoordinates(working.height, grid.gridHeight, gradY);
  const sampled = fixAlmostSquare(sampleCellCenters(working, xCoords, yCoords));

  const cleanedRgba = new Uint8Array(sampled.data);
  const colorCount = cleanAlphaAndMergeNearColors(
    cleanedRgba,
    options.mergeColorDistance ?? DEFAULT_MERGE_DISTANCE,
  );

  const cellWidth = source.width / sampled.width;
  const cellHeight = source.height / sampled.height;

  if (options.upscaleToSource) {
    const scale = Math.max(1, Math.round(source.width / sampled.width));
    const upscaled = resizeNearest(
      { data: cleanedRgba, width: sampled.width, height: sampled.height },
      sampled.width * scale,
      sampled.height * scale,
    );
    return {
      rgba: upscaled.data,
      width: upscaled.width,
      height: upscaled.height,
      logicalWidth: sampled.width,
      logicalHeight: sampled.height,
      cellWidth,
      cellHeight,
      colorCount,
    };
  }

  return {
    rgba: cleanedRgba,
    width: sampled.width,
    height: sampled.height,
    logicalWidth: sampled.width,
    logicalHeight: sampled.height,
    cellWidth,
    cellHeight,
    colorCount,
  };
}

export async function fixPixelArtPngBytes(
  pngBytes: Uint8Array,
  options: PixelArtFixOptions = {},
): Promise<PixelArtFixOutput & { readonly pngBytes: Uint8Array }> {
  const decoded = await decodePngBytesToRgba(pngBytes);
  const fixed = fixPixelArtRgba(
    { data: decoded.rgba, width: decoded.width, height: decoded.height },
    options,
  );
  const encoded = await encodeRgbaToPngBytes(fixed.rgba, fixed.width, fixed.height);
  return {
    ...fixed,
    pngBytes: encoded,
  };
}
