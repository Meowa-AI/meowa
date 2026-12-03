// 基于 Node 内置模块的零外部依赖 RFC 6455 WebSocket 服务端握手与帧编解码器
// 支持 7/16/64 位帧长度、分片重组、32 位字宽原地批量解掩码、自动 Ping/Pong 响应及底层发送缓冲背压探测
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** 使用 32 位对齐字宽原地批量解包 WebSocket 掩码负载，消除高清视频帧逐字节循环开销 */
export function unmaskPayloadInPlace(
  payload: Buffer,
  m0: number,
  m1: number,
  m2: number,
  m3: number,
): void {
  const maskBytes = [m0, m1, m2, m3];
  const len = payload.length;
  let i = 0;

  if (IS_LITTLE_ENDIAN && len >= 16) {
    const misalign = payload.byteOffset & 3;
    const headCount = misalign === 0 ? 0 : 4 - misalign;
    for (; i < headCount; i += 1) {
      payload[i] = payload[i]! ^ maskBytes[i & 3]!;
    }
    const k0 = maskBytes[i & 3]!;
    const k1 = maskBytes[(i + 1) & 3]!;
    const k2 = maskBytes[(i + 2) & 3]!;
    const k3 = maskBytes[(i + 3) & 3]!;
    const mask32 = k0 | (k1 << 8) | (k2 << 16) | (k3 << 24);
    const wordCount = (len - i) >> 2;
    const words = new Int32Array(payload.buffer, payload.byteOffset + i, wordCount);
    for (let w = 0; w < wordCount; w += 1) {
      words[w] = words[w]! ^ mask32;
    }
    i += wordCount << 2;
  }

  for (; i < len; i += 1) {
    payload[i] = payload[i]! ^ maskBytes[i & 3]!;
  }
}

export const WS_OPEN = 1;
export const WS_CLOSED = 3;

export interface MinimalWebSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string | Buffer | Uint8Array, options?: { readonly binary?: boolean }): void;
  close(code?: number, reason?: string): void;
  on(event: "message", listener: (data: Buffer, isBinary: boolean) => void): this;
  on(event: "close", listener: () => void): this;
  on(event: "error", listener: (error: Error) => void): this;
}

class Rfc6455ServerSocket extends EventEmitter implements MinimalWebSocket {
  #socket: Duplex;
  #state: number = WS_OPEN;
  #rxChunks: Buffer[] = [];
  #rxBytes = 0;
  readonly #headerScratch = Buffer.allocUnsafe(14);
  #fragments: Buffer[] = [];
  #fragmentOpcode = 0;
  #fragmentBytes = 0;

  constructor(socket: Duplex, initialHead?: Buffer) {
    super();
    this.#socket = socket;
    if ("setNoDelay" in socket && typeof socket.setNoDelay === "function") {
      socket.setNoDelay(true);
    }

    socket.on("data", (chunk: Buffer) => {
      this.#appendAndParse(chunk);
    });
    socket.on("close", () => {
      this.#markClosed();
    });
    socket.on("end", () => {
      this.#markClosed();
    });
    socket.on("error", (err: Error) => {
      if (this.listenerCount("error") > 0) {
        this.emit("error", err);
      }
      this.#markClosed();
    });

    if (initialHead && initialHead.length > 0) {
      this.#appendAndParse(initialHead);
    }
  }

  get readyState(): number {
    return this.#state;
  }

  get bufferedAmount(): number {
    return this.#socket.writableLength;
  }

  send(data: string | Buffer | Uint8Array, options?: { readonly binary?: boolean }): void {
    if (this.#state !== WS_OPEN || this.#socket.destroyed || !this.#socket.writable) {
      return;
    }
    const isBinary =
      options?.binary === true || (typeof data !== "string" && options?.binary !== false);
    const payload =
      typeof data === "string"
        ? Buffer.from(data, "utf8")
        : Buffer.isBuffer(data)
          ? data
          : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const opcode = isBinary ? 0x02 : 0x01;
    this.#writeFrame(opcode, payload);
  }

  close(code = 1000, reason = ""): void {
    if (this.#state !== WS_OPEN) return;
    this.#state = WS_CLOSED;
    try {
      if (!this.#socket.destroyed && this.#socket.writable) {
        const reasonBytes = reason ? Buffer.from(reason, "utf8").subarray(0, 123) : Buffer.alloc(0);
        const payload = Buffer.allocUnsafe(2 + reasonBytes.length);
        payload.writeUInt16BE(code, 0);
        reasonBytes.copy(payload, 2);
        this.#writeFrame(0x08, payload);
        this.#socket.end();
      } else {
        this.#socket.destroy();
      }
    } catch {
      this.#socket.destroy();
    }
    this.emit("close");
  }

  #writeFrame(opcode: number, payload: Buffer): void {
    const length = payload.length;
    let header: Buffer;
    if (length < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = length;
    } else if (length < 65_536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 126;
      header.writeUInt16BE(length, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }
    if (length === 0) {
      this.#socket.write(header);
      return;
    }
    if (length <= 4096) {
      this.#socket.write(Buffer.concat([header, payload]));
    } else {
      this.#socket.cork();
      this.#socket.write(header);
      this.#socket.write(payload);
      this.#socket.uncork();
    }
  }

  #peekHeader(count: number): Buffer | null {
    if (this.#rxBytes < count) return null;
    const first = this.#rxChunks[0]!;
    if (first.length >= count) {
      return first;
    }
    let copied = 0;
    for (const chunk of this.#rxChunks) {
      const take = Math.min(chunk.length, count - copied);
      chunk.copy(this.#headerScratch, copied, 0, take);
      copied += take;
      if (copied >= count) break;
    }
    return this.#headerScratch;
  }

  #consumeBytes(count: number): void {
    let remaining = count;
    this.#rxBytes -= count;
    while (remaining > 0 && this.#rxChunks.length > 0) {
      const first = this.#rxChunks[0]!;
      if (first.length <= remaining) {
        remaining -= first.length;
        this.#rxChunks.shift();
      } else {
        this.#rxChunks[0] = first.subarray(remaining);
        remaining = 0;
      }
    }
  }

  #readPayload(payloadLength: number): Buffer {
    if (payloadLength === 0) return Buffer.alloc(0);
    const out = Buffer.allocUnsafe(payloadLength);
    let written = 0;
    this.#rxBytes -= payloadLength;
    while (written < payloadLength && this.#rxChunks.length > 0) {
      const first = this.#rxChunks[0]!;
      const need = payloadLength - written;
      if (first.length <= need) {
        first.copy(out, written, 0, first.length);
        written += first.length;
        this.#rxChunks.shift();
      } else {
        first.copy(out, written, 0, need);
        this.#rxChunks[0] = first.subarray(need);
        written += need;
      }
    }
    return out;
  }

  #appendAndParse(chunk: Buffer): void {
    if (this.#state !== WS_OPEN || chunk.length === 0) return;
    this.#rxChunks.push(chunk);
    this.#rxBytes += chunk.length;

    while (this.#state === WS_OPEN && this.#rxBytes >= 2) {
      const hdr2 = this.#peekHeader(2);
      if (!hdr2) return;
      const b0 = hdr2[0]!;
      const b1 = hdr2[1]!;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLength = b1 & 0x7f;
      let offset = 2;

      if (payloadLength === 126) {
        const hdr4 = this.#peekHeader(4);
        if (!hdr4) return;
        payloadLength = hdr4.readUInt16BE(2);
        offset = 4;
      } else if (payloadLength === 127) {
        const hdr10 = this.#peekHeader(10);
        if (!hdr10) return;
        const bigLen = hdr10.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_MESSAGE_BYTES)) {
          this.close(1009, "Message too big");
          this.#socket.destroy();
          return;
        }
        payloadLength = Number(bigLen);
        offset = 10;
      }

      if (payloadLength > MAX_MESSAGE_BYTES) {
        this.close(1009, "Message too big");
        this.#socket.destroy();
        return;
      }

      const maskBytes = masked ? 4 : 0;
      const headerTotal = offset + maskBytes;
      const totalFrameBytes = headerTotal + payloadLength;
      if (this.#rxBytes < totalFrameBytes) {
        return;
      }

      let m0 = 0;
      let m1 = 0;
      let m2 = 0;
      let m3 = 0;
      if (masked) {
        const fullHdr = this.#peekHeader(headerTotal)!;
        m0 = fullHdr[offset]!;
        m1 = fullHdr[offset + 1]!;
        m2 = fullHdr[offset + 2]!;
        m3 = fullHdr[offset + 3]!;
      }

      this.#consumeBytes(headerTotal);
      const payload = this.#readPayload(payloadLength);
      if (masked && payloadLength > 0) {
        unmaskPayloadInPlace(payload, m0, m1, m2, m3);
      }

      if (opcode === 0x08) {
        this.close(1000);
        return;
      }
      if (opcode === 0x09) {
        if (this.#state === WS_OPEN && !this.#socket.destroyed && this.#socket.writable) {
          this.#writeFrame(0x0a, payload);
        }
        continue;
      }
      if (opcode === 0x0a) {
        continue;
      }

      if (opcode === 0x01 || opcode === 0x02) {
        if (fin) {
          this.emit("message", payload, opcode === 0x02);
        } else {
          this.#fragmentOpcode = opcode;
          this.#fragments = [payload];
          this.#fragmentBytes = payload.length;
        }
      } else if (opcode === 0x00 && this.#fragmentOpcode !== 0) {
        this.#fragmentBytes += payload.length;
        if (this.#fragmentBytes > MAX_MESSAGE_BYTES) {
          this.close(1009, "Message too big");
          this.#socket.destroy();
          return;
        }
        this.#fragments.push(payload);
        if (fin) {
          const fullPayload = Buffer.concat(this.#fragments, this.#fragmentBytes);
          const isBinary = this.#fragmentOpcode === 0x02;
          this.#fragments = [];
          this.#fragmentOpcode = 0;
          this.#fragmentBytes = 0;
          this.emit("message", fullPayload, isBinary);
        }
      }
    }
  }

  #markClosed(): void {
    if (this.#state === WS_CLOSED) return;
    this.#state = WS_CLOSED;
    this.#rxChunks = [];
    this.#rxBytes = 0;
    this.#fragments = [];
    this.emit("close");
  }
}

/** 完成 HTTP 101 Switching Protocols 握手并返回可读写 MinimalWebSocket 实例 */
export function upgradeToWebSocket(
  request: IncomingMessage,
  socket: Duplex,
  head?: Buffer,
): MinimalWebSocket | null {
  const upgradeHeader = String(request.headers.upgrade ?? "").toLowerCase();
  const wsKey =
    typeof request.headers["sec-websocket-key"] === "string"
      ? request.headers["sec-websocket-key"].trim()
      : "";
  if (upgradeHeader !== "websocket" || !wsKey) {
    socket.destroy();
    return null;
  }

  const acceptKey = createHash("sha1").update(`${wsKey}${WS_GUID}`).digest("base64");
  const responseHeaders = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${acceptKey}`,
    "\r\n",
  ].join("\r\n");

  socket.write(responseHeaders);
  return new Rfc6455ServerSocket(socket, head);
}
