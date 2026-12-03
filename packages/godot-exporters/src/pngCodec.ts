// 跨浏览器与 Node.js 通用的纯标准无损 PNG 编解码器（零 sharp / 零原生 C++ 依赖）
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

// 预计算标准 IEEE 802.3 CRC32 查找表
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function computeCrc32(typeBytes: Uint8Array, dataBytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < typeBytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ typeBytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  for (let i = 0; i < dataBytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ dataBytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readUint32BE(source: Uint8Array, offset: number): number {
  return (
    ((source[offset]! << 24) |
      (source[offset + 1]! << 16) |
      (source[offset + 2]! << 8) |
      source[offset + 3]!) >>>
    0
  );
}

function makePngChunk(typeAscii: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(typeAscii);
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  writeUint32BE(chunk, 8 + data.length, computeCrc32(typeBytes, data));
  return chunk;
}

async function compressZlibDeflate(rawScanlines: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate");
  const readPromise = new Response(stream.readable).arrayBuffer();
  const writer = stream.writable.getWriter();
  await writer.write(new Uint8Array(rawScanlines));
  await writer.close();
  return new Uint8Array(await readPromise);
}

async function decompressZlibDeflate(compressed: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate");
  const readPromise = new Response(stream.readable).arrayBuffer();
  const writer = stream.writable.getWriter();
  await writer.write(new Uint8Array(compressed));
  await writer.close();
  return new Uint8Array(await readPromise);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export interface DecodedRgbaPng {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** 将标准 8-bit PNG 无损解码为 RGBA8888 字节数组 */
export async function decodePngBytesToRgba(pngBytes: Uint8Array): Promise<DecodedRgbaPng> {
  if (pngBytes.length < 33) {
    throw new Error("Invalid PNG buffer: file is truncated.");
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (pngBytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error("Invalid PNG signature.");
    }
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatParts: Array<Uint8Array> = [];
  let totalIdatLength = 0;

  let offset = 8;
  const decoder = new TextDecoder("ascii");
  while (offset + 8 <= pngBytes.length) {
    const chunkLen = readUint32BE(pngBytes, offset);
    const typeAscii = decoder.decode(pngBytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > pngBytes.length) {
      throw new Error(`Invalid PNG chunk "${typeAscii}": exceeds file length.`);
    }
    const chunkData = pngBytes.subarray(dataStart, dataEnd);
    if (typeAscii === "IHDR") {
      width = readUint32BE(chunkData, 0);
      height = readUint32BE(chunkData, 4);
      bitDepth = chunkData[8]!;
      colorType = chunkData[9]!;
      interlace = chunkData[12]!;
    } else if (typeAscii === "PLTE") {
      palette = chunkData;
    } else if (typeAscii === "tRNS") {
      trns = chunkData;
    } else if (typeAscii === "IDAT") {
      idatParts.push(chunkData);
      totalIdatLength += chunkData.length;
    } else if (typeAscii === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || width * height > 16_777_216) {
    throw new Error(`Unsupported PNG dimensions: ${String(width)}x${String(height)}.`);
  }
  if (bitDepth !== 8 || interlace !== 0) {
    throw new Error(
      `Unsupported PNG encoding (bitDepth=${String(bitDepth)}, interlace=${String(interlace)}); expected 8-bit non-interlaced PNG.`,
    );
  }

  const bytesPerPixel =
    colorType === 6
      ? 4
      : colorType === 2
        ? 3
        : colorType === 4
          ? 2
          : colorType === 0 || colorType === 3
            ? 1
            : 0;
  if (bytesPerPixel === 0) {
    throw new Error(`Unsupported PNG colorType=${String(colorType)}.`);
  }

  const combinedIdat = new Uint8Array(totalIdatLength);
  let writeCursor = 0;
  for (const part of idatParts) {
    combinedIdat.set(part, writeCursor);
    writeCursor += part.length;
  }

  const inflated = await decompressZlibDeflate(combinedIdat);
  const rowByteWidth = width * bytesPerPixel;
  const expectedInflatedLen = (rowByteWidth + 1) * height;
  if (inflated.length < expectedInflatedLen) {
    throw new Error("Corrupted PNG IDAT stream: decompressed scanlines shorter than expected.");
  }

  const unfiltered = new Uint8Array(rowByteWidth * height);
  for (let y = 0; y < height; y += 1) {
    const srcRowStart = y * (rowByteWidth + 1);
    const filterType = inflated[srcRowStart]!;
    const dstRowStart = y * rowByteWidth;
    const prevRowStart = (y - 1) * rowByteWidth;

    for (let x = 0; x < rowByteWidth; x += 1) {
      const raw = inflated[srcRowStart + 1 + x]!;
      const left = x >= bytesPerPixel ? unfiltered[dstRowStart + x - bytesPerPixel]! : 0;
      const up = y > 0 ? unfiltered[prevRowStart + x]! : 0;
      const upLeft =
        y > 0 && x >= bytesPerPixel ? unfiltered[prevRowStart + x - bytesPerPixel]! : 0;

      let recon = raw;
      if (filterType === 1) {
        recon = (raw + left) & 0xff;
      } else if (filterType === 2) {
        recon = (raw + up) & 0xff;
      } else if (filterType === 3) {
        recon = (raw + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        recon = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      } else if (filterType !== 0) {
        throw new Error(`Unknown PNG scanline filter type ${String(filterType)}.`);
      }
      unfiltered[dstRowStart + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (colorType === 6) {
    rgba.set(unfiltered);
    return { width, height, rgba };
  }

  for (let i = 0; i < width * height; i += 1) {
    const dst = i * 4;
    if (colorType === 2) {
      const src = i * 3;
      rgba[dst] = unfiltered[src]!;
      rgba[dst + 1] = unfiltered[src + 1]!;
      rgba[dst + 2] = unfiltered[src + 2]!;
      rgba[dst + 3] =
        trns &&
        trns.length >= 6 &&
        unfiltered[src] === trns[1] &&
        unfiltered[src + 1] === trns[3] &&
        unfiltered[src + 2] === trns[5]
          ? 0
          : 255;
    } else if (colorType === 4) {
      const src = i * 2;
      const gray = unfiltered[src]!;
      rgba[dst] = gray;
      rgba[dst + 1] = gray;
      rgba[dst + 2] = gray;
      rgba[dst + 3] = unfiltered[src + 1]!;
    } else if (colorType === 0) {
      const gray = unfiltered[i]!;
      rgba[dst] = gray;
      rgba[dst + 1] = gray;
      rgba[dst + 2] = gray;
      rgba[dst + 3] = trns && trns.length >= 2 && gray === trns[1] ? 0 : 255;
    } else if (colorType === 3) {
      if (!palette) {
        throw new Error("Indexed PNG is missing PLTE palette chunk.");
      }
      const idx = unfiltered[i]!;
      const palOffset = idx * 3;
      rgba[dst] = palette[palOffset] ?? 0;
      rgba[dst + 1] = palette[palOffset + 1] ?? 0;
      rgba[dst + 2] = palette[palOffset + 2] ?? 0;
      rgba[dst + 3] = trns && idx < trns.length ? trns[idx]! : 255;
    }
  }

  return { width, height, rgba };
}

/** 将 RGBA8888 像素缓冲区编码为标准无损 PNG 字节流 */
export async function encodeRgbaToPngBytes(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Uint8Array> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("PNG dimensions must be positive integers.");
  }
  if (rgba.length !== width * height * 4) {
    throw new Error(`Expected ${width * height * 4} RGBA bytes, received ${rgba.length}.`);
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const rawScanlines = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const destRowOffset = y * (stride + 1);
    rawScanlines[destRowOffset] = 0;
    const srcOffset = y * stride;
    rawScanlines.set(rgba.subarray(srcOffset, srcOffset + stride), destRowOffset + 1);
  }

  const compressedIdat = await compressZlibDeflate(rawScanlines);
  const ihdrChunk = makePngChunk("IHDR", ihdr);
  const idatChunk = makePngChunk("IDAT", compressedIdat);
  const iendChunk = makePngChunk("IEND", new Uint8Array(0));

  const output = new Uint8Array(
    PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let cursor = 0;
  output.set(PNG_SIGNATURE, cursor);
  cursor += PNG_SIGNATURE.length;
  output.set(ihdrChunk, cursor);
  cursor += ihdrChunk.length;
  output.set(idatChunk, cursor);
  cursor += idatChunk.length;
  output.set(iendChunk, cursor);
  return output;
}

export function encodeBase64Bytes(bytes: Uint8Array | Uint8ClampedArray): string {
  let binary = "";
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeBase64Bytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const output = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    output[i] = binary.charCodeAt(i);
  }
  return output;
}
