// 离线 8-bit 复古音效合成器（对标 sfxr）与标准 44 字节 RIFF 16-bit PCM WAV 编解码及 Godot 音频场景导出器
import { decodeBase64Bytes } from "./pngCodec.js";
import {
  getGodotNodeName,
  sanitizeGodotSpriteFileStem,
  type CompiledGodotOutputFile,
} from "./sprite.js";

export type SfxSynthPreset = "jump" | "laser" | "explosion" | "coin" | "hit" | "powerup";

export interface SfxSynthParams {
  readonly preset: SfxSynthPreset;
  readonly seed?: number | undefined;
  readonly durationMs?: number | undefined;
  readonly baseFreqHz?: number | undefined;
}

export interface MeowaAudioSourceDocument {
  readonly format: "meowa-audio";
  readonly version: 1;
  readonly kind: "sfx" | "bgm";
  readonly sourceMode: "synth" | "uploaded";
  readonly synth?: SfxSynthParams | undefined;
  readonly rawAudioBase64?: string | undefined;
  readonly rawAudioExt?: "wav" | "ogg" | "mp3" | undefined;
  readonly trimStartMs?: number | undefined;
  readonly trimEndMs?: number | undefined;
  readonly fadeInMs?: number | undefined;
  readonly fadeOutMs?: number | undefined;
  readonly normalizePeakDb?: number | undefined;
  readonly loop?: boolean | undefined;
  readonly volumeDb?: number | undefined;
}

const DEFAULT_SAMPLE_RATE = 44_100;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function synthesizeRetroSfxMonoFloat(
  params: SfxSynthParams,
  sampleRate = DEFAULT_SAMPLE_RATE,
): Float32Array {
  const rng = mulberry32(params.seed ?? 1337);
  const jitter = 0.92 + rng() * 0.16;

  const defaultDur =
    params.preset === "explosion"
      ? 520
      : params.preset === "powerup"
        ? 420
        : params.preset === "coin"
          ? 280
          : params.preset === "jump"
            ? 240
            : params.preset === "laser"
              ? 200
              : 140;

  const durationMs = Math.max(40, Math.min(5_000, params.durationMs ?? defaultDur));
  const totalSamples = Math.max(64, Math.round((durationMs / 1000) * sampleRate));
  const samples = new Float32Array(totalSamples);

  let phase = 0;
  let lastNoise = 0;

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / totalSamples;
    let env = 1 - t;
    let sample = 0;

    if (params.preset === "jump") {
      const f0 = (params.baseFreqHz ?? 240) * jitter;
      const freq = f0 * (1 + 1.45 * t * t);
      phase += freq / sampleRate;
      sample = (phase % 1 < 0.5 ? 0.7 : -0.7) * Math.pow(1 - t, 0.75);
    } else if (params.preset === "laser") {
      const f0 = (params.baseFreqHz ?? 880) * jitter;
      const freq = Math.max(90, f0 * Math.pow(0.18, t));
      phase += freq / sampleRate;
      sample = ((phase % 1) * 2 - 1) * 0.75 * (1 - t);
    } else if (params.preset === "coin") {
      const base = (params.baseFreqHz ?? 660) * jitter;
      const freq = t < 0.28 ? base : base * 1.5;
      phase += freq / sampleRate;
      env = t < 0.05 ? t / 0.05 : Math.pow(1 - t, 1.3);
      sample = (phase % 1 < 0.5 ? 0.65 : -0.65) * env;
    } else if (params.preset === "powerup") {
      const steps = 6;
      const stepIdx = Math.floor(t * steps);
      const base = (params.baseFreqHz ?? 330) * jitter;
      const freq = base * Math.pow(1.18, stepIdx);
      phase += freq / sampleRate;
      sample = (phase % 1 < 0.5 ? 0.6 : -0.6) * (1 - t * 0.65);
    } else if (params.preset === "explosion") {
      if (i % 6 === 0) lastNoise = rng() * 2 - 1;
      const rumbleFreq = 75 * (1 - 0.6 * t);
      phase += rumbleFreq / sampleRate;
      const rumble = Math.sin(phase * 2 * Math.PI) * 0.4;
      sample = (lastNoise * 0.7 + rumble) * Math.pow(1 - t, 1.8);
    } else {
      if (i % 3 === 0) lastNoise = rng() * 2 - 1;
      const freq = (params.baseFreqHz ?? 180) * (1 - 0.5 * t) * jitter;
      phase += freq / sampleRate;
      sample = (lastNoise * 0.65 + (phase % 1 < 0.5 ? 0.35 : -0.35)) * Math.pow(1 - t, 2.2);
    }

    samples[i] = Math.max(-1, Math.min(1, sample));
  }
  return samples;
}

export function processPcmSamples(
  source: Float32Array,
  sampleRate: number,
  options: {
    readonly trimStartMs?: number | undefined;
    readonly trimEndMs?: number | undefined;
    readonly fadeInMs?: number | undefined;
    readonly fadeOutMs?: number | undefined;
    readonly normalizePeakDb?: number | undefined;
  } = {},
): Float32Array {
  const startIdx = options.trimStartMs
    ? Math.max(
        0,
        Math.min(source.length - 1, Math.round((options.trimStartMs / 1000) * sampleRate)),
      )
    : 0;
  const endIdx = options.trimEndMs
    ? Math.max(
        startIdx + 1,
        Math.min(source.length, Math.round((options.trimEndMs / 1000) * sampleRate)),
      )
    : source.length;

  const out = Float32Array.from(source.subarray(startIdx, endIdx));
  if (out.length === 0) return out;

  if (options.normalizePeakDb !== undefined) {
    let peak = 0;
    for (let i = 0; i < out.length; i += 1) {
      const abs = Math.abs(out[i]!);
      if (abs > peak) peak = abs;
    }
    if (peak > 1e-6) {
      const targetLinear = Math.pow(10, options.normalizePeakDb / 20);
      const gain = targetLinear / peak;
      for (let i = 0; i < out.length; i += 1) {
        out[i] = Math.max(-1, Math.min(1, out[i]! * gain));
      }
    }
  }

  const fadeInSamples = options.fadeInMs
    ? Math.min(out.length, Math.round((options.fadeInMs / 1000) * sampleRate))
    : 0;
  for (let i = 0; i < fadeInSamples; i += 1) {
    out[i] = out[i]! * (i / fadeInSamples);
  }

  const fadeOutSamples = options.fadeOutMs
    ? Math.min(out.length, Math.round((options.fadeOutMs / 1000) * sampleRate))
    : 0;
  for (let i = 0; i < fadeOutSamples; i += 1) {
    const idx = out.length - 1 - i;
    out[idx] = out[idx]! * (i / fadeOutSamples);
  }

  return out;
}

export function encodeMonoFloatToWavBytes(
  samples: Float32Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
): Uint8Array {
  const dataByteLen = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataByteLen, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataByteLen, true);

  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    const pcm16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(44 + i * 2, pcm16, true);
  }
  return new Uint8Array(buffer);
}

export function decodeWavBytesToMonoFloat(wavBytes: Uint8Array): {
  readonly sampleRate: number;
  readonly samples: Float32Array;
} {
  if (wavBytes.length < 44) {
    throw new Error("Invalid WAV buffer: shorter than 44-byte RIFF header.");
  }
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const readTag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3),
    );
  if (readTag(0) !== "RIFF" || readTag(8) !== "WAVE") {
    throw new Error("Invalid WAV header signature.");
  }

  let audioFormat = 1;
  let channels = 1;
  let sampleRate = DEFAULT_SAMPLE_RATE;
  let bitsPerSample = 16;
  let dataStart = 0;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= wavBytes.length) {
    const chunkId = readTag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (chunkId === "fmt " && chunkSize >= 16) {
      audioFormat = view.getUint16(bodyStart, true);
      channels = Math.max(1, view.getUint16(bodyStart + 2, true));
      sampleRate = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === "data") {
      dataStart = bodyStart;
      dataSize = Math.min(chunkSize, wavBytes.length - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataStart === 0 || dataSize <= 0) {
    throw new Error("WAV file contains no audio data chunk.");
  }
  const bytesPerSample = Math.max(1, bitsPerSample >> 3);
  const frameStride = bytesPerSample * channels;
  const frameCount = Math.floor(dataSize / frameStride);
  const mono = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i += 1) {
    let acc = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      const pos = dataStart + i * frameStride + ch * bytesPerSample;
      if (audioFormat === 3 && bitsPerSample === 32) {
        acc += view.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        acc += view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 8) {
        acc += (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 32) {
        acc += view.getInt32(pos, true) / 2_147_483_648;
      }
    }
    mono[i] = acc / channels;
  }

  return { sampleRate, samples: mono };
}

export function compileAudioSourceToGodotResFiles(
  assetId: string,
  doc: MeowaAudioSourceDocument,
  rawBinaryOverride?: Uint8Array,
): ReadonlyArray<CompiledGodotOutputFile> {
  const stem = sanitizeGodotSpriteFileStem(assetId);
  const nodeName = getGodotNodeName(stem);
  const subdir = `meowa/audio/${stem}`;

  let audioFileName = `${stem}.wav`;
  let audioBytes: Uint8Array;

  if (doc.sourceMode === "uploaded" && (rawBinaryOverride || doc.rawAudioBase64)) {
    const rawBytes = rawBinaryOverride ?? decodeBase64Bytes(doc.rawAudioBase64!);
    const ext = doc.rawAudioExt ?? "wav";
    if (ext === "wav") {
      const decoded = decodeWavBytesToMonoFloat(rawBytes);
      const processed = processPcmSamples(decoded.samples, decoded.sampleRate, {
        trimStartMs: doc.trimStartMs,
        trimEndMs: doc.trimEndMs,
        fadeInMs: doc.fadeInMs,
        fadeOutMs: doc.fadeOutMs,
        normalizePeakDb: doc.normalizePeakDb,
      });
      audioBytes = encodeMonoFloatToWavBytes(processed, decoded.sampleRate);
      audioFileName = `${stem}.wav`;
    } else {
      audioBytes = rawBytes;
      audioFileName = `${stem}.${ext}`;
    }
  } else {
    const rawSynth = synthesizeRetroSfxMonoFloat(
      doc.synth ?? { preset: "jump", seed: 1337 },
      DEFAULT_SAMPLE_RATE,
    );
    const processed = processPcmSamples(rawSynth, DEFAULT_SAMPLE_RATE, {
      trimStartMs: doc.trimStartMs,
      trimEndMs: doc.trimEndMs,
      fadeInMs: doc.fadeInMs,
      fadeOutMs: doc.fadeOutMs,
      normalizePeakDb: doc.normalizePeakDb ?? -1.5,
    });
    audioBytes = encodeMonoFloatToWavBytes(processed, DEFAULT_SAMPLE_RATE);
    audioFileName = `${stem}.wav`;
  }

  const audioResPath = `res://${subdir}/${audioFileName}`;
  const volumeLine =
    doc.volumeDb !== undefined && doc.volumeDb !== 0
      ? `\nvolume_db = ${doc.volumeDb.toFixed(2)}`
      : "";
  const autoplayLine = doc.kind === "bgm" ? "\nautoplay = true" : "";

  const tscnText = `[gd_scene load_steps=2 format=3]

[ext_resource type="AudioStream" path="${audioResPath}" id="1_stream"]

[node name="${nodeName}" type="AudioStreamPlayer"]
stream = ExtResource("1_stream")${volumeLine}${autoplayLine}
`;

  return [
    {
      relativeResPath: `${subdir}/${audioFileName}`,
      content: audioBytes,
    },
    {
      relativeResPath: `${subdir}/${stem}.tscn`,
      content: tscnText,
    },
  ];
}
