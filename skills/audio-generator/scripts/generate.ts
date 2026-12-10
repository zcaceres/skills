#!/usr/bin/env bun

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { inspectAudio } from "./process";
import {
  findExecutable,
  resolveCodecArgs,
  SUPPORTED_AUDIO_EXTENSIONS,
  type SupportedAudioExtension,
  validateAudioOutputPath,
} from "./wav";

export const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io/v1/sound-generation";
export const DEFAULT_MODEL = "eleven_text_to_sound_v3";
export const DEFAULT_API_FORMAT = "mp3_44100_128";

export const MODEL_ALIASES: Record<string, string> = {
  v3: "eleven_text_to_sound_v3",
  v2: "eleven_text_to_sound_v2",
  "eleven_text_to_sound_v3": "eleven_text_to_sound_v3",
  "eleven_text_to_sound_v2": "eleven_text_to_sound_v2",
};

export interface GenerateCliOptions {
  prompt: string;
  output: string;
  duration?: number;
  influence?: number;
  loop: boolean;
  model: string;
  apiFormat: string;
  style?: string;
  variations: number;
  trim: boolean;
  trimThresholdDb: number;
  normalizeDb?: number;
  help: boolean;
}

function showHelp(): void {
  console.log(`Audio Generator — ElevenLabs Sound Effects CLI

Usage:
  bun scripts/generate.ts "<prompt>" [options]

Options:
  -o, --output <path>          Output file path (default: ./output.mp3)
                               Supported: ${SUPPORTED_AUDIO_EXTENSIONS.join(", ")}
  -d, --duration <sec>         Target duration in seconds (0.5–30; omit for auto)
  -i, --influence <0-1>        Prompt adherence 0–1 (default: API default 0.3)
      --loop                   Generate a seamlessly looping sound (ambiences/beds)
  -m, --model <name>           Model: v3 (default, eleven_text_to_sound_v3) or v2
  -s, --style <desc>           Style modifier appended to prompt
  -n, --variations <count>     Generate N takes (1–10; saves <name>-1.<ext> .. <name>-N.<ext>)
      --api-format <fmt>       ElevenLabs output_format query param (default: ${DEFAULT_API_FORMAT})
      --trim                   Trim leading and trailing dead air locally via ffmpeg
      --trim-threshold <dB>    Silence threshold for --trim in dB (default: -45)
      --normalize [dB]         Peak-normalize locally via ffmpeg (default target: -1 dBFS)
  -h, --help                   Show this help

Environment:
  ELEVENLABS_API_KEY           Required. Read from environment only.

Examples:
  bun scripts/generate.ts "heavy broadsword clashing against a steel shield, close foley" -o ./sword-clash.wav --trim
  bun scripts/generate.ts "gentle rain falling on a wooden cabin roof" --duration 8 --loop -o ./rain.ogg
  bun scripts/generate.ts "crisp wooden door knock, two taps, dry room" --variations 3 --trim --normalize -o ./knock.wav
`);
}

function parseFinite(flag: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`${flag} requires a numeric value.`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${flag} expects a finite number, got "${value}".`);
  return n;
}

export function resolveModelId(name: string): string {
  const mapped = MODEL_ALIASES[name.toLowerCase()];
  if (mapped) return mapped;
  if (/^eleven_[a-z0-9_]+$/i.test(name)) return name;
  throw new Error(
    `Unknown model "${name}". Use "v3" (eleven_text_to_sound_v3), "v2" (eleven_text_to_sound_v2), or a valid ElevenLabs model ID.`,
  );
}

export function apiFormatExtension(apiFormat: string): string | null {
  const prefix = apiFormat.split("_")[0]?.toLowerCase();
  switch (prefix) {
    case "mp3":
      return ".mp3";
    case "wav":
      return ".wav";
    case "opus":
      return ".opus";
    case "pcm":
      return ".pcm";
    default:
      return null;
  }
}

export function validateApiFormat(apiFormat: string): void {
  if (!/^(mp3|wav|opus|pcm|ulaw|alaw)_[0-9]+(_[0-9]+)?$/i.test(apiFormat)) {
    throw new Error(
      `Invalid --api-format "${apiFormat}". Examples: mp3_44100_128, mp3_44100_192, wav_44100, opus_48000_128.`,
    );
  }
}

export function parseGenerateArgs(argv: string[]): GenerateCliOptions {
  const opts: GenerateCliOptions = {
    prompt: "",
    output: "./output.mp3",
    loop: false,
    model: DEFAULT_MODEL,
    apiFormat: DEFAULT_API_FORMAT,
    variations: 1,
    trim: false,
    trimThresholdDb: -45,
    help: false,
  };

  const promptParts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "--loop":
        opts.loop = true;
        break;
      case "--trim":
        opts.trim = true;
        break;
      case "--trim-threshold":
        opts.trimThresholdDb = parseFinite(arg, argv[++i]);
        break;
      case "--normalize": {
        const next = argv[i + 1];
        if (next !== undefined && /^[+-]?\d+(\.\d+)?$/.test(next)) {
          opts.normalizeDb = parseFinite(arg, argv[++i]);
          if (opts.normalizeDb > 0 || opts.normalizeDb < -60) {
            throw new Error("--normalize target must be between -60 and 0 dBFS.");
          }
        } else {
          opts.normalizeDb = -1;
        }
        break;
      }
      case "-o":
      case "--output":
        if (!argv[i + 1]) throw new Error(`${arg} requires a file path.`);
        opts.output = argv[++i];
        break;
      case "-d":
      case "--duration":
        opts.duration = parseFinite(arg, argv[++i]);
        if (opts.duration < 0.5 || opts.duration > 30) {
          throw new Error("--duration must be between 0.5 and 30 seconds.");
        }
        break;
      case "-i":
      case "--influence":
        opts.influence = parseFinite(arg, argv[++i]);
        if (opts.influence < 0 || opts.influence > 1) {
          throw new Error("--influence must be between 0 and 1.");
        }
        break;
      case "-m":
      case "--model":
        if (!argv[i + 1]) throw new Error(`${arg} requires a model name.`);
        opts.model = resolveModelId(argv[++i]);
        break;
      case "-s":
      case "--style":
        if (!argv[i + 1]) throw new Error(`${arg} requires a style description.`);
        opts.style = argv[++i];
        break;
      case "-n":
      case "--variations":
        opts.variations = Math.trunc(parseFinite(arg, argv[++i]));
        if (opts.variations < 1 || opts.variations > 10) {
          throw new Error("--variations must be an integer between 1 and 10.");
        }
        break;
      case "--api-format":
        if (!argv[i + 1]) throw new Error(`${arg} requires a format string.`);
        opts.apiFormat = argv[++i];
        validateApiFormat(opts.apiFormat);
        break;
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown option: ${arg}`);
        }
        promptParts.push(arg);
        break;
    }
  }

  opts.prompt = promptParts.join(" ").trim();
  return opts;
}

export function buildRequestPayload(opts: GenerateCliOptions): Record<string, unknown> {
  const text = opts.style ? `${opts.prompt}. Style: ${opts.style}` : opts.prompt;
  const payload: Record<string, unknown> = {
    text,
    model_id: opts.model,
  };
  if (opts.duration !== undefined) {
    payload.duration_seconds = opts.duration;
  }
  if (opts.influence !== undefined) {
    payload.prompt_influence = opts.influence;
  }
  if (opts.loop) {
    payload.loop = true;
  }
  return payload;
}

function buildVariationPath(outputPath: string, index: number): string {
  const ext = extname(outputPath);
  const stem = basename(outputPath, ext);
  return join(dirname(outputPath), `${stem}-${index}${ext}`);
}

function needsLocalFfmpeg(
  apiFormat: string,
  targetExt: SupportedAudioExtension,
  trim: boolean,
  normalizeDb: number | undefined,
): boolean {
  if (trim || normalizeDb !== undefined) return true;
  const sourceExt = apiFormatExtension(apiFormat);
  return sourceExt === null || sourceExt !== targetExt;
}

function ffmpegInputArgsForApiFormat(apiFormat: string): string[] {
  const parts = apiFormat.toLowerCase().split("_");
  if (parts[0] === "pcm") {
    const rate = parts[1] ?? "44100";
    return ["-f", "s16le", "-ar", rate, "-ac", "1"];
  }
  if (parts[0] === "ulaw") {
    return ["-f", "mulaw", "-ar", parts[1] ?? "8000", "-ac", "1"];
  }
  if (parts[0] === "alaw") {
    return ["-f", "alaw", "-ar", parts[1] ?? "8000", "-ac", "1"];
  }
  return [];
}

async function runFfmpeg(ffmpeg: string, args: string[]): Promise<void> {
  const proc = Bun.spawn([ffmpeg, ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) {
    throw new Error(`ffmpeg failed: ${stderr.trim() || `exit ${code}`}`);
  }
}

async function saveGeneratedAudio(
  rawBytes: Uint8Array,
  opts: {
    apiFormat: string;
    outputPath: string;
    targetExt: SupportedAudioExtension;
    trim: boolean;
    trimThresholdDb: number;
    normalizeDb?: number;
  },
): Promise<void> {
  await mkdir(dirname(resolve(opts.outputPath)), { recursive: true });

  const requiresFfmpeg = needsLocalFfmpeg(
    opts.apiFormat,
    opts.targetExt,
    opts.trim,
    opts.normalizeDb,
  );

  if (!requiresFfmpeg) {
    await writeFile(opts.outputPath, rawBytes);
    return;
  }

  const ffmpeg = findExecutable("ffmpeg");
  if (!ffmpeg) {
    throw new Error(
      `Converting/processing to "${opts.targetExt}" requires ffmpeg on $PATH. Install ffmpeg (e.g. \`brew install ffmpeg\`).`,
    );
  }

  const tempDir = await mkdtemp(join(tmpdir(), "audio-gen-11l-"));
  const srcExt = apiFormatExtension(opts.apiFormat) ?? ".bin";
  const srcPath = join(tempDir, `raw${srcExt}`);
  try {
    await writeFile(srcPath, rawBytes);
    const inputArgs = ffmpegInputArgsForApiFormat(opts.apiFormat);

    // Stage 1: decode/trim into clean intermediate WAV if trimming or normalizing
    let currentInput = srcPath;
    let currentInputArgs = inputArgs;

    if (opts.trim || opts.normalizeDb !== undefined) {
      const stageWav = join(tempDir, "stage.wav");
      const filters: string[] = [];
      if (opts.trim) {
        filters.push(
          `silenceremove=start_periods=1:start_duration=0:start_threshold=${opts.trimThresholdDb}dB:detection=peak`,
          "areverse",
          `silenceremove=start_periods=1:start_duration=0:start_threshold=${opts.trimThresholdDb}dB:detection=peak`,
          "areverse",
          "afade=t=in:st=0:d=0.005",
          "apad=pad_dur=0.005",
        );
      }

      await runFfmpeg(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        ...currentInputArgs,
        "-i",
        currentInput,
        ...(filters.length > 0 ? ["-af", filters.join(",")] : []),
        "-c:a",
        "pcm_s16le",
        stageWav,
      ]);
      currentInput = stageWav;
      currentInputArgs = [];
    }

    let finalFilters: string[] = [];
    if (opts.normalizeDb !== undefined) {
      const info = await inspectAudio(currentInput);
      if (info.peakDb !== null && info.peakDb > -90) {
        const deltaDb = opts.normalizeDb - info.peakDb;
        finalFilters = ["-af", `volume=${deltaDb.toFixed(3)}dB`];
      }
    }

    const codecArgs = await resolveCodecArgs(ffmpeg, opts.targetExt);
    await runFfmpeg(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...currentInputArgs,
      "-i",
      currentInput,
      ...finalFilters,
      ...codecArgs,
      opts.outputPath,
    ]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function parseErrorDetail(res: Response): Promise<string> {
  const body = await res.text();
  try {
    const parsed = JSON.parse(body) as {
      detail?: string | { message?: string; status?: string };
    };
    if (typeof parsed.detail === "string") return parsed.detail;
    if (parsed.detail?.message) return parsed.detail.message;
  } catch {
    // Non-JSON error body
  }
  return body.trim().slice(0, 300) || res.statusText;
}

export async function generateSoundEffect(
  apiKey: string,
  opts: GenerateCliOptions,
): Promise<Uint8Array> {
  const url = `${ELEVENLABS_BASE_URL}?output_format=${encodeURIComponent(opts.apiFormat)}`;
  const payload = buildRequestPayload(opts);

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/*",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const detail = await parseErrorDetail(response);
    let hint = "";
    if (response.status === 401) {
      hint = " Check that ELEVENLABS_API_KEY is valid.";
    } else if (response.status === 403 && opts.apiFormat !== DEFAULT_API_FORMAT) {
      hint = ` Your plan may not allow --api-format ${opts.apiFormat}; try the default ${DEFAULT_API_FORMAT}.`;
    }
    throw new Error(`ElevenLabs API error (${response.status}): ${detail}${hint}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json") || contentType.includes("text/html")) {
    const detail = await parseErrorDetail(response);
    throw new Error(`ElevenLabs API returned unexpected ${contentType} instead of audio: ${detail}`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength < 64) {
    throw new Error(`ElevenLabs API returned unexpectedly small audio payload (${bytes.byteLength} bytes).`);
  }
  return bytes;
}

export async function runGenerateCli(argv: string[]): Promise<void> {
  const opts = parseGenerateArgs(argv);

  if (opts.help) {
    showHelp();
    return;
  }

  if (!opts.prompt) {
    throw new Error("A text prompt is required. Run with --help for usage.");
  }

  // Preflight output path & local dependencies BEFORE making any paid API call
  const targetExt = validateAudioOutputPath(opts.output);
  if (needsLocalFfmpeg(opts.apiFormat, targetExt, opts.trim, opts.normalizeDb)) {
    if (!findExecutable("ffmpeg")) {
      throw new Error(
        `Saving to "${targetExt}"${opts.trim || opts.normalizeDb !== undefined ? " with post-processing" : ""} requires ffmpeg on $PATH. Install ffmpeg (e.g. \`brew install ffmpeg\`) or output to a matching .mp3 path without --trim/--normalize.`,
      );
    }
    if (opts.normalizeDb !== undefined && !findExecutable("ffprobe")) {
      throw new Error(
        "--normalize requires ffprobe on $PATH (bundled with ffmpeg). Install ffmpeg or omit --normalize.",
      );
    }
  }

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "ELEVENLABS_API_KEY environment variable is not set. Get a key at https://elevenlabs.io/ and run `export ELEVENLABS_API_KEY=\"...\"` (or use `scripts/synth.ts` for offline procedural synthesis).",
    );
  }

  for (let i = 0; i < opts.variations; i++) {
    const outPath =
      opts.variations === 1 ? opts.output : buildVariationPath(opts.output, i + 1);
    const bytes = await generateSoundEffect(apiKey, opts);
    await saveGeneratedAudio(bytes, {
      apiFormat: opts.apiFormat,
      outputPath: outPath,
      targetExt,
      trim: opts.trim,
      trimThresholdDb: opts.trimThresholdDb,
      normalizeDb: opts.normalizeDb,
    });

    if (findExecutable("ffprobe") && findExecutable("ffmpeg")) {
      try {
        const info = await inspectAudio(outPath);
        const ch = info.channels === 1 ? "mono" : info.channels === 2 ? "stereo" : `${info.channels}ch`;
        const peak = info.peakDb !== null ? `${info.peakDb.toFixed(1)} dB` : "n/a";
        console.log(
          `Audio saved to: ${outPath} (${info.durationSeconds.toFixed(2)}s, ${info.sampleRate}Hz, ${ch}, peak ${peak})`,
        );
        for (const w of info.warnings) {
          console.log(`  Warning: ${w}`);
        }
        continue;
      } catch {
        // Fall through to simple log if ffprobe fails
      }
    }
    console.log(`Audio saved to: ${outPath}`);
  }
}

if (import.meta.main) {
  runGenerateCli(process.argv.slice(2)).catch((err: unknown) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
