#!/usr/bin/env bun

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import {
  findExecutable,
  resolveCodecArgs,
  SUPPORTED_AUDIO_EXTENSIONS,
  validateAudioOutputPath,
} from "./wav";

export interface InspectResult {
  path: string;
  format: string;
  codec: string;
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  bitRate: number | null;
  peakDb: number | null;
  meanDb: number | null;
  leadingSilenceSeconds: number;
  warnings: string[];
}

export interface LayerInputSpec {
  path: string;
  delayMs: number;
  gainDb: number;
}

function showHelp(): void {
  console.log(`Audio Processor — FFmpeg-backed audio inspection, cleanup, and layering

Usage:
  bun scripts/process.ts <command> [arguments] [options]

Commands:
  inspect <input> [--json]
      Show duration, sample rate, channels, peak/mean dB, leading silence, and warnings.

  trim <input> -o <output> [--threshold -45] [--pad 0.005]
      Trim leading and trailing silence below threshold dB.

  normalize <input> -o <output> [--mode peak|loudnorm] [--target -1]
      Normalize peak level (default: -1 dBFS) or EBU R128 loudness (default: -16 LUFS).

  convert <input> -o <output> [--rate <hz>] [--channels 1|2] [--bitrate <rate>]
      Convert format (${SUPPORTED_AUDIO_EXTENSIONS.join(", ")}), sample rate, or channel count.

  transform <input> -o <output> [options]
      Apply pitch/speed/filter/fade/gain adjustments:
        --pitch <semitones>      Pitch shift (varispeed by default; crisp for SFX)
        --preserve-duration      Keep original duration when using --pitch
        --speed <factor>         Playback speed multiplier (e.g. 1.25, 0.8)
        --lowpass <hz>           Low-pass filter cutoff in Hz
        --highpass <hz>          High-pass filter cutoff in Hz
        --fade-in <sec>          Fade-in duration in seconds
        --fade-out <sec>         Fade-out duration in seconds
        --gain <dB>              Volume adjustment in dB
        --echo <delayMs:decay>   Add echo/slapback (e.g. 60:0.35)

  layer <spec1> <spec2> [...] -o <output> [--normalize -1|off]
      Mix multiple audio files into a composite sound.
      Each spec supports optional @<ms>ms delay and :<dB>dB gain:
        hit.wav metallic.wav@25ms:-4dB sub.wav:-2dB -o sword-hit.wav
`);
}

function requireBinary(name: "ffmpeg" | "ffprobe"): string {
  const found = findExecutable(name);
  if (!found) {
    throw new Error(
      `${name} is required for this command but was not found on $PATH. Install ffmpeg (e.g. \`brew install ffmpeg\`).`,
    );
  }
  return found;
}

async function runTool(
  bin: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn([bin, ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

function assertFileExists(path: string): void {
  if (!existsSync(path)) {
    throw new Error(`Input file not found: ${path}`);
  }
}

function parseFinite(flag: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`${flag} requires a numeric value.`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${flag} expects a finite number, got "${value}".`);
  return n;
}

export function parseLayerSpec(raw: string): LayerInputSpec {
  // Format: path[@<num>ms][:<num>dB]  (also supports :<num>dB before @<num>ms)
  let remaining = raw;
  let delayMs = 0;
  let gainDb = 0;

  const gainMatch = remaining.match(/:([+-]?\d+(?:\.\d+)?)dB$/i);
  if (gainMatch) {
    gainDb = Number(gainMatch[1]);
    remaining = remaining.slice(0, remaining.length - gainMatch[0].length);
  }

  const delayMatch = remaining.match(/@(\d+(?:\.\d+)?)ms$/i);
  if (delayMatch) {
    delayMs = Number(delayMatch[1]);
    remaining = remaining.slice(0, remaining.length - delayMatch[0].length);
  }

  // Also check if gain came before delay
  if (!gainMatch) {
    const gainMatch2 = remaining.match(/:([+-]?\d+(?:\.\d+)?)dB$/i);
    if (gainMatch2) {
      gainDb = Number(gainMatch2[1]);
      remaining = remaining.slice(0, remaining.length - gainMatch2[0].length);
    }
  }

  if (!remaining) {
    throw new Error(`Invalid layer spec "${raw}": missing file path.`);
  }

  return { path: remaining, delayMs, gainDb };
}

export async function inspectAudio(inputPath: string): Promise<InspectResult> {
  assertFileExists(inputPath);
  const ffprobe = requireBinary("ffprobe");
  const ffmpeg = requireBinary("ffmpeg");

  const probe = await runTool(ffprobe, [
    "-v",
    "error",
    "-show_format",
    "-show_streams",
    "-select_streams",
    "a:0",
    "-of",
    "json",
    inputPath,
  ]);
  if (probe.code !== 0) {
    throw new Error(`ffprobe failed on ${inputPath}: ${probe.stderr.trim()}`);
  }

  const parsed = JSON.parse(probe.stdout) as {
    format?: { format_name?: string; duration?: string; bit_rate?: string };
    streams?: Array<{
      codec_name?: string;
      sample_rate?: string;
      channels?: number;
      duration?: string;
      bit_rate?: string;
    }>;
  };
  const stream = parsed.streams?.[0];
  if (!stream) {
    throw new Error(`No audio stream found in ${inputPath}.`);
  }

  const durationSeconds = Number(stream.duration ?? parsed.format?.duration ?? 0);
  const sampleRate = Number(stream.sample_rate ?? 0);
  const channels = Number(stream.channels ?? 0);
  const bitRateRaw = stream.bit_rate ?? parsed.format?.bit_rate;
  const bitRate = bitRateRaw ? Number(bitRateRaw) : null;

  // Measure volume + leading silence in a single pass
  const analyze = await runTool(ffmpeg, [
    "-hide_banner",
    "-i",
    inputPath,
    "-af",
    "volumedetect,silencedetect=noise=-50dB:d=0.02",
    "-f",
    "null",
    "-",
  ]);

  const maxMatch = analyze.stderr.match(/max_volume:\s*([+-]?\d+(?:\.\d+)?)\s*dB/);
  const meanMatch = analyze.stderr.match(/mean_volume:\s*([+-]?\d+(?:\.\d+)?)\s*dB/);
  const peakDb = maxMatch ? Number(maxMatch[1]) : null;
  const meanDb = meanMatch ? Number(meanMatch[1]) : null;

  // Detect silence starting near t=0
  let leadingSilenceSeconds = 0;
  const silenceStartMatch = analyze.stderr.match(
    /silence_start:\s*([+-]?\d+(?:\.\d+)?)\s*[\r\n]+[\s\S]*?silence_end:\s*([+-]?\d+(?:\.\d+)?)/,
  );
  if (silenceStartMatch) {
    const start = Number(silenceStartMatch[1]);
    const end = Number(silenceStartMatch[2]);
    if (start <= 0.01 && end > 0) {
      leadingSilenceSeconds = end;
    }
  }

  const warnings: string[] = [];
  if (peakDb === null || peakDb <= -60) {
    warnings.push("Audio appears silent (peak <= -60 dB).");
  } else if (peakDb >= -0.1) {
    warnings.push(`Potential clipping detected (peak ${peakDb.toFixed(1)} dB).`);
  }
  if (leadingSilenceSeconds >= 0.04) {
    warnings.push(
      `Leading silence of ${(leadingSilenceSeconds * 1000).toFixed(0)}ms detected (consider \`process.ts trim\`).`,
    );
  }

  return {
    path: inputPath,
    format: parsed.format?.format_name ?? extname(inputPath).slice(1),
    codec: stream.codec_name ?? "unknown",
    durationSeconds,
    sampleRate,
    channels,
    bitRate,
    peakDb,
    meanDb,
    leadingSilenceSeconds,
    warnings,
  };
}

async function runFfmpegSafeOutput(
  ffmpeg: string,
  inputPaths: string[],
  outputPath: string,
  argsBuilder: (finalTarget: string) => string[],
): Promise<void> {
  const absOut = resolve(outputPath);
  const collides = inputPaths.some((p) => resolve(p) === absOut);
  await mkdir(dirname(absOut), { recursive: true });

  if (!collides) {
    const res = await runTool(ffmpeg, argsBuilder(outputPath));
    if (res.code !== 0) {
      throw new Error(`ffmpeg failed: ${res.stderr.trim() || `exit ${res.code}`}`);
    }
    return;
  }

  // Safely render to temp file when input and output are the same path
  const tempDir = await mkdtemp(join(tmpdir(), "audio-proc-"));
  const tempOut = join(tempDir, `out${extname(outputPath)}`);
  try {
    const res = await runTool(ffmpeg, argsBuilder(tempOut));
    if (res.code !== 0) {
      throw new Error(`ffmpeg failed: ${res.stderr.trim() || `exit ${res.code}`}`);
    }
    const bytes = await Bun.file(tempOut).arrayBuffer();
    await Bun.write(outputPath, bytes);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function cmdInspect(argv: string[]): Promise<void> {
  let input: string | undefined;
  let asJson = false;
  for (const arg of argv) {
    if (arg === "--json") asJson = true;
    else if (arg.startsWith("-")) throw new Error(`Unknown option for inspect: ${arg}`);
    else if (!input) input = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  if (!input) throw new Error("Usage: process.ts inspect <input> [--json]");

  const info = await inspectAudio(input);
  if (asJson) {
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  const chLabel = info.channels === 1 ? "mono" : info.channels === 2 ? "stereo" : `${info.channels}ch`;
  console.log(`File:             ${info.path}`);
  console.log(`Format / Codec:   ${info.format} / ${info.codec}`);
  console.log(`Duration:         ${info.durationSeconds.toFixed(3)}s`);
  console.log(`Sample Rate:      ${info.sampleRate} Hz (${chLabel})`);
  console.log(`Peak / Mean:      ${info.peakDb !== null ? `${info.peakDb.toFixed(1)} dB` : "n/a"} / ${info.meanDb !== null ? `${info.meanDb.toFixed(1)} dB` : "n/a"}`);
  console.log(`Leading Silence:  ${(info.leadingSilenceSeconds * 1000).toFixed(0)} ms`);
  if (info.warnings.length > 0) {
    console.log("Warnings:");
    for (const w of info.warnings) {
      console.log(`  - ${w}`);
    }
  }
}

async function cmdTrim(argv: string[]): Promise<void> {
  let input: string | undefined;
  let output: string | undefined;
  let thresholdDb = -45;
  let padSec = 0.005;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-o" || arg === "--output") {
      output = argv[++i];
    } else if (arg === "--threshold") {
      thresholdDb = parseFinite(arg, argv[++i]);
    } else if (arg === "--pad") {
      padSec = parseFinite(arg, argv[++i]);
      if (padSec < 0) throw new Error("--pad must be >= 0.");
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option for trim: ${arg}`);
    } else if (!input) {
      input = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (!input || !output) {
    throw new Error("Usage: process.ts trim <input> -o <output> [--threshold -45] [--pad 0.005]");
  }
  assertFileExists(input);
  const ext = validateAudioOutputPath(output);
  const ffmpeg = requireBinary("ffmpeg");

  const filter = [
    `silenceremove=start_periods=1:start_duration=0:start_threshold=${thresholdDb}dB:detection=peak`,
    "areverse",
    `silenceremove=start_periods=1:start_duration=0:start_threshold=${thresholdDb}dB:detection=peak`,
    "areverse",
    ...(padSec > 0 ? [`afade=t=in:st=0:d=${Math.min(padSec, 0.01)}`, `apad=pad_dur=${padSec}`] : []),
  ].join(",");

  const codecArgs = await resolveCodecArgs(ffmpeg, ext);
  await runFfmpegSafeOutput(ffmpeg, [input], output, (target) => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input!,
    "-af",
    filter,
    ...codecArgs,
    target,
  ]);
  console.log(`Trimmed audio saved to: ${output}`);
}

async function cmdNormalize(argv: string[]): Promise<void> {
  let input: string | undefined;
  let output: string | undefined;
  let mode: "peak" | "loudnorm" = "peak";
  let target: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-o" || arg === "--output") {
      output = argv[++i];
    } else if (arg === "--mode") {
      const m = argv[++i];
      if (m !== "peak" && m !== "loudnorm") {
        throw new Error('--mode must be "peak" or "loudnorm".');
      }
      mode = m;
    } else if (arg === "--target") {
      target = parseFinite(arg, argv[++i]);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option for normalize: ${arg}`);
    } else if (!input) {
      input = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (!input || !output) {
    throw new Error("Usage: process.ts normalize <input> -o <output> [--mode peak|loudnorm] [--target -1]");
  }
  assertFileExists(input);
  const ext = validateAudioOutputPath(output);
  const ffmpeg = requireBinary("ffmpeg");

  let filter: string;
  if (mode === "loudnorm") {
    const lufs = target ?? -16;
    filter = `loudnorm=I=${lufs}:TP=-1.5:LRA=11`;
  } else {
    const peakTarget = target ?? -1;
    const info = await inspectAudio(input);
    if (info.peakDb === null || info.peakDb <= -90) {
      throw new Error("Cannot peak-normalize silent audio.");
    }
    const deltaDb = peakTarget - info.peakDb;
    filter = `volume=${deltaDb.toFixed(3)}dB`;
  }

  const codecArgs = await resolveCodecArgs(ffmpeg, ext);
  await runFfmpegSafeOutput(ffmpeg, [input], output, (targetPath) => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input!,
    "-af",
    filter,
    ...codecArgs,
    targetPath,
  ]);
  console.log(`Normalized audio (${mode}) saved to: ${output}`);
}

async function cmdConvert(argv: string[]): Promise<void> {
  let input: string | undefined;
  let output: string | undefined;
  let rate: number | undefined;
  let channels: number | undefined;
  let bitrate: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-o" || arg === "--output") {
      output = argv[++i];
    } else if (arg === "--rate") {
      rate = Math.trunc(parseFinite(arg, argv[++i]));
      if (rate < 8000 || rate > 192000) throw new Error("--rate must be between 8000 and 192000.");
    } else if (arg === "--channels") {
      channels = Math.trunc(parseFinite(arg, argv[++i]));
      if (channels !== 1 && channels !== 2) throw new Error("--channels must be 1 or 2.");
    } else if (arg === "--bitrate") {
      bitrate = argv[++i];
      if (!bitrate) throw new Error("--bitrate requires a value like 128k or 192k.");
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option for convert: ${arg}`);
    } else if (!input) {
      input = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (!input || !output) {
    throw new Error("Usage: process.ts convert <input> -o <output> [--rate 44100] [--channels 1|2] [--bitrate 192k]");
  }
  assertFileExists(input);
  const ext = validateAudioOutputPath(output);
  const ffmpeg = requireBinary("ffmpeg");

  const codecArgs = await resolveCodecArgs(ffmpeg, ext, bitrate);
  await runFfmpegSafeOutput(ffmpeg, [input], output, (targetPath) => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input!,
    ...(rate ? ["-ar", String(rate)] : []),
    ...(channels ? ["-ac", String(channels)] : []),
    ...codecArgs,
    targetPath,
  ]);
  console.log(`Converted audio saved to: ${output}`);
}

function buildAtempoChain(factor: number): string[] {
  // FFmpeg atempo accepts 0.5..2.0 per stage; chain stages for larger ratios.
  const stages: string[] = [];
  let remaining = factor;
  while (remaining > 2.0) {
    stages.push("atempo=2.0");
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    stages.push("atempo=0.5");
    remaining /= 0.5;
  }
  stages.push(`atempo=${remaining.toFixed(5)}`);
  return stages;
}

async function cmdTransform(argv: string[]): Promise<void> {
  let input: string | undefined;
  let output: string | undefined;
  let pitchSemitones: number | undefined;
  let preserveDuration = false;
  let speed: number | undefined;
  let lowpass: number | undefined;
  let highpass: number | undefined;
  let fadeIn: number | undefined;
  let fadeOut: number | undefined;
  let gainDb: number | undefined;
  let echoSpec: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-o" || arg === "--output") output = argv[++i];
    else if (arg === "--pitch") pitchSemitones = parseFinite(arg, argv[++i]);
    else if (arg === "--preserve-duration") preserveDuration = true;
    else if (arg === "--speed") speed = parseFinite(arg, argv[++i]);
    else if (arg === "--lowpass") lowpass = parseFinite(arg, argv[++i]);
    else if (arg === "--highpass") highpass = parseFinite(arg, argv[++i]);
    else if (arg === "--fade-in") fadeIn = parseFinite(arg, argv[++i]);
    else if (arg === "--fade-out") fadeOut = parseFinite(arg, argv[++i]);
    else if (arg === "--gain") gainDb = parseFinite(arg, argv[++i]);
    else if (arg === "--echo") echoSpec = argv[++i];
    else if (arg.startsWith("-")) throw new Error(`Unknown option for transform: ${arg}`);
    else if (!input) input = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }

  if (!input || !output) {
    throw new Error("Usage: process.ts transform <input> -o <output> [--pitch N] [--speed F] ...");
  }
  assertFileExists(input);
  const ext = validateAudioOutputPath(output);
  const ffmpeg = requireBinary("ffmpeg");
  const info = await inspectAudio(input);

  const filters: string[] = [];
  let effectiveDuration = info.durationSeconds;

  if (pitchSemitones !== undefined && pitchSemitones !== 0) {
    const ratio = Math.pow(2, pitchSemitones / 12);
    const shiftedRate = Math.max(8000, Math.round(info.sampleRate * ratio));
    filters.push(`asetrate=${shiftedRate}`, `aresample=${info.sampleRate}`);
    if (preserveDuration) {
      filters.push(...buildAtempoChain(1 / ratio));
    } else {
      effectiveDuration /= ratio;
    }
  }

  if (speed !== undefined && speed !== 1) {
    if (speed <= 0.1 || speed > 10) {
      throw new Error("--speed must be between 0.1 and 10.");
    }
    filters.push(...buildAtempoChain(speed));
    effectiveDuration /= speed;
  }

  if (highpass !== undefined) filters.push(`highpass=f=${highpass}`);
  if (lowpass !== undefined) filters.push(`lowpass=f=${lowpass}`);

  if (echoSpec) {
    const [delayRaw, decayRaw] = echoSpec.split(":");
    const delayMs = Number(delayRaw);
    const decay = Number(decayRaw);
    if (!Number.isFinite(delayMs) || delayMs <= 0 || !Number.isFinite(decay) || decay <= 0 || decay >= 1) {
      throw new Error('--echo expects "<delayMs>:<decay>" (e.g. 60:0.35), with decay in (0, 1).');
    }
    filters.push(`aecho=0.8:0.88:${delayMs}:${decay}`);
  }

  if (fadeIn !== undefined && fadeIn > 0) {
    filters.push(`afade=t=in:st=0:d=${fadeIn}`);
  }
  if (fadeOut !== undefined && fadeOut > 0) {
    const start = Math.max(0, effectiveDuration - fadeOut);
    filters.push(`afade=t=out:st=${start.toFixed(4)}:d=${fadeOut}`);
  }
  if (gainDb !== undefined && gainDb !== 0) {
    filters.push(`volume=${gainDb}dB`);
  }

  if (filters.length === 0) {
    throw new Error("transform requires at least one effect option (--pitch, --speed, --lowpass, --highpass, --fade-in, --fade-out, --gain, --echo).");
  }

  const codecArgs = await resolveCodecArgs(ffmpeg, ext);
  await runFfmpegSafeOutput(ffmpeg, [input], output, (targetPath) => [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input!,
    "-af",
    filters.join(","),
    ...codecArgs,
    targetPath,
  ]);
  console.log(`Transformed audio saved to: ${output}`);
}

async function cmdLayer(argv: string[]): Promise<void> {
  const rawSpecs: string[] = [];
  let output: string | undefined;
  let normalizeTarget: number | null = -1;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-o" || arg === "--output") {
      output = argv[++i];
    } else if (arg === "--normalize") {
      const val = argv[++i];
      if (!val) throw new Error("--normalize requires a dBFS number or 'off'.");
      normalizeTarget = val.toLowerCase() === "off" || val.toLowerCase() === "false"
        ? null
        : parseFinite("--normalize", val);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option for layer: ${arg}`);
    } else {
      rawSpecs.push(arg);
    }
  }

  if (rawSpecs.length < 2 || !output) {
    throw new Error(
      "Usage: process.ts layer <file1[@ms][:dB]> <file2[@ms][:dB]> [...] -o <output> [--normalize -1|off]",
    );
  }

  const specs = rawSpecs.map(parseLayerSpec);
  for (const s of specs) {
    assertFileExists(s.path);
  }
  const ext = validateAudioOutputPath(output);
  const ffmpeg = requireBinary("ffmpeg");

  const inputArgs: string[] = [];
  const filterParts: string[] = [];
  const mixInputs: string[] = [];

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    inputArgs.push("-i", s.path);
    const chain: string[] = [];
    if (s.delayMs > 0) {
      const ms = Math.round(s.delayMs);
      chain.push(`adelay=${ms}:all=1`);
    }
    if (s.gainDb !== 0) {
      chain.push(`volume=${s.gainDb}dB`);
    }
    const label = `[in${i}]`;
    if (chain.length > 0) {
      filterParts.push(`[${i}:a]${chain.join(",")}${label}`);
    } else {
      filterParts.push(`[${i}:a]anull${label}`);
    }
    mixInputs.push(label);
  }

  filterParts.push(
    `${mixInputs.join("")}amix=inputs=${specs.length}:duration=longest:dropout_transition=0:normalize=0[mixed]`,
  );

  const tempDir = await mkdtemp(join(tmpdir(), "audio-layer-"));
  const tempMix = join(tempDir, "mixed.wav");
  try {
    const mixRes = await runTool(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[mixed]",
      "-c:a",
      "pcm_s16le",
      tempMix,
    ]);
    if (mixRes.code !== 0) {
      throw new Error(`ffmpeg layer failed: ${mixRes.stderr.trim() || `exit ${mixRes.code}`}`);
    }

    let finalFilter: string[] = [];
    if (normalizeTarget !== null) {
      const info = await inspectAudio(tempMix);
      if (info.peakDb !== null && info.peakDb > -90) {
        const delta = normalizeTarget - info.peakDb;
        finalFilter = ["-af", `volume=${delta.toFixed(3)}dB`];
      }
    }

    const codecArgs = await resolveCodecArgs(ffmpeg, ext);
    await mkdir(dirname(resolve(output)), { recursive: true });
    const encRes = await runTool(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      tempMix,
      ...finalFilter,
      ...codecArgs,
      output,
    ]);
    if (encRes.code !== 0) {
      throw new Error(`ffmpeg encode failed: ${encRes.stderr.trim() || `exit ${encRes.code}`}`);
    }
    console.log(`Layered ${specs.length} tracks into: ${output}`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function runProcessCli(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (!command || command === "-h" || command === "--help") {
    showHelp();
    return;
  }

  switch (command) {
    case "inspect":
      await cmdInspect(rest);
      break;
    case "trim":
      await cmdTrim(rest);
      break;
    case "normalize":
      await cmdNormalize(rest);
      break;
    case "convert":
      await cmdConvert(rest);
      break;
    case "transform":
      await cmdTransform(rest);
      break;
    case "layer":
      await cmdLayer(rest);
      break;
    default:
      throw new Error(`Unknown command "${command}". Run with --help to see available commands.`);
  }
}

if (import.meta.main) {
  runProcessCli(process.argv.slice(2)).catch((err: unknown) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
