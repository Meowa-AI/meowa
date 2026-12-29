// 48kHz 5 轨音频总线混音与响度标准化管线（支持人声侧链闪避、真峰值限制与 -c:v copy 极速直通封装）

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { VideoAudioMixConfig } from "@meowa/video-core";
import { buildIsolatedVideoWorkerEnv } from "./runtime-resolver.js";

export interface TimedAudioStem {
  readonly filePath: string;
  readonly startMs: number;
  readonly volume?: number;
  readonly loop?: boolean;
}

export interface MixAudioIntoVideoParams {
  readonly ffmpegPath: string;
  readonly videoPath: string;
  readonly outputPath: string;
  readonly durationSec: number;
  readonly config: VideoAudioMixConfig;
  readonly voiceStems?: readonly TimedAudioStem[];
  readonly musicStem?: TimedAudioStem | null;
  readonly sfxStems?: readonly TimedAudioStem[];
}

export async function mixAudioBusesIntoVideo(params: MixAudioIntoVideoParams): Promise<{
  readonly outputPath: string;
  readonly hasVoice: boolean;
  readonly hasMusic: boolean;
  readonly sfxCount: number;
  readonly targetLufs: number;
}> {
  const voices = (params.voiceStems ?? []).filter((s) => existsSync(s.filePath));
  const sfx = (params.sfxStems ?? []).filter((s) => existsSync(s.filePath));
  const music = params.musicStem && existsSync(params.musicStem.filePath) ? params.musicStem : null;

  if (voices.length === 0 && !music && sfx.length === 0) {
    throw new Error("未提供任何有效音轨（配音 / BGM / 音效），无法执行混音");
  }

  await mkdir(path.dirname(params.outputPath), { recursive: true });
  const dur = Math.max(0.5, params.durationSec);
  const fadeOutSec = Math.min(1.5, dur * 0.25);
  const fadeStart = Math.max(0, dur - fadeOutSec).toFixed(3);
  const sr = params.config.sampleRateHz || 48000;

  const inputs: string[] = ["-y", "-v", "error", "-i", params.videoPath];
  const filters: string[] = [];
  let idx = 1;

  let voiceBus: string | null = null;
  if (voices.length > 0) {
    const labels: string[] = [];
    for (const v of voices) {
      inputs.push("-i", v.filePath);
      const delay = Math.max(0, Math.round(v.startMs));
      const vol = v.volume ?? 1;
      const lbl = `v${idx}`;
      filters.push(
        `[${idx}:a]aformat=sample_rates=${sr}:channel_layouts=stereo,volume=${vol},adelay=${delay}|${delay}[${lbl}]`,
      );
      labels.push(`[${lbl}]`);
      idx += 1;
    }
    const merged =
      labels.length === 1
        ? `${labels[0]}apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)}[voice_bus]`
        : `${labels.join("")}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)}[voice_bus]`;
    filters.push(merged);
    voiceBus = "[voice_bus]";
  }

  let musicBus: string | null = null;
  if (music) {
    if (music.loop !== false) inputs.push("-stream_loop", "-1");
    inputs.push("-i", music.filePath);
    const vol = music.volume ?? params.config.musicVolume ?? 0.28;
    filters.push(
      `[${idx}:a]aformat=sample_rates=${sr}:channel_layouts=stereo,atrim=0:${dur.toFixed(3)},volume=${vol}[music_raw]`,
    );
    musicBus = "[music_raw]";
    idx += 1;
  }

  let sfxBus: string | null = null;
  if (sfx.length > 0) {
    const labels: string[] = [];
    for (const item of sfx) {
      inputs.push("-i", item.filePath);
      const delay = Math.max(0, Math.round(item.startMs));
      const vol = item.volume ?? 0.85;
      const lbl = `sfx${idx}`;
      filters.push(
        `[${idx}:a]aformat=sample_rates=${sr}:channel_layouts=stereo,volume=${vol},adelay=${delay}|${delay}[${lbl}]`,
      );
      labels.push(`[${lbl}]`);
      idx += 1;
    }
    const merged =
      labels.length === 1
        ? `${labels[0]}apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)}[sfx_bus]`
        : `${labels.join("")}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,apad=whole_dur=${dur.toFixed(3)},atrim=0:${dur.toFixed(3)}[sfx_bus]`;
    filters.push(merged);
    sfxBus = "[sfx_bus]";
  }

  // 人声触发背景音乐自动闪避（sidechaincompress）
  const mixInputs: string[] = [];
  if (voiceBus && musicBus && params.config.duckMusicOnVoice) {
    filters.push(`${voiceBus}asplit=2[voice_main][voice_sc]`);
    filters.push(
      `${musicBus}[voice_sc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=260:makeup=1[music_ducked]`,
    );
    mixInputs.push("[music_ducked]", "[voice_main]");
  } else {
    if (musicBus) mixInputs.push(musicBus);
    if (voiceBus) mixInputs.push(voiceBus);
  }
  if (sfxBus) mixInputs.push(sfxBus);

  const lufs = params.config.targetLufs;
  const tp = params.config.maxTruePeakDbtp;
  if (mixInputs.length === 1) {
    filters.push(
      `${mixInputs[0]}afade=t=out:st=${fadeStart}:d=${fadeOutSec.toFixed(3)},loudnorm=I=${lufs}:TP=${tp}:LRA=11[aout]`,
    );
  } else {
    filters.push(
      `${mixInputs.join("")}amix=inputs=${mixInputs.length}:normalize=0:dropout_transition=0,afade=t=out:st=${fadeStart}:d=${fadeOutSec.toFixed(3)},loudnorm=I=${lufs}:TP=${tp}:LRA=11[aout]`,
    );
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      params.ffmpegPath,
      [
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        String(sr),
        "-shortest",
        "-movflags",
        "+faststart",
        params.outputPath,
      ],
      {
        stdio: ["ignore", "ignore", "pipe"],
        env: buildIsolatedVideoWorkerEnv(),
      },
    );
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg 混音失败 (code ${code}): ${stderr.slice(-800)}`));
    });
  });

  return {
    outputPath: params.outputPath,
    hasVoice: voices.length > 0,
    hasMusic: Boolean(music),
    sfxCount: sfx.length,
    targetLufs: lufs,
  };
}
