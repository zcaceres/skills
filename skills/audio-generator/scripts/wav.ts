import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";

export const SUPPORTED_AUDIO_EXTENSIONS = [
  ".wav",
  ".ogg",
  ".opus",
  ".mp3",
  ".m4a",
  ".flac",
] as const;

export type SupportedAudioExtension = (typeof SUPPORTED_AUDIO_EXTENSIONS)[number];

export function validateAudioOutputPath(outputPath: string): SupportedAudioExtension {
  const ext = extname(outputPath).toLowerCase();
  if (!ext) {
    throw new Error(
      `Output path "${outputPath}" must include an audio extension (${SUPPORTED_AUDIO_EXTENSIONS.join(", ")}).`,
    );
  }
  if (!(SUPPORTED_AUDIO_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      `Unsupported audio extension "${ext}". Supported extensions: ${SUPPORTED_AUDIO_EXTENSIONS.join(", ")}.`,
    );
  }
  return ext as SupportedAudioExtension;
}

/**
 * Encode normalized Float32 channels ([-1, 1]) to 16-bit PCM WAV bytes.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  if (channels.length === 0) {
    throw new Error("encodeWav requires at least one channel.");
  }
  const numChannels = channels.length;
  const numSamples = channels[0].length;
  for (let c = 1; c < numChannels; c++) {
    if (channels[c].length !== numSamples) {
      throw new Error("All channels must have the same sample length.");
    }
  }

  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");

  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    for (let c = 0; c < numChannels; c++) {
      const clamped = Math.max(-1, Math.min(1, channels[c][i]));
      const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Decode a 16-bit PCM WAV byte buffer into Float32 channels ([-1, 1]).
 */
export function decodeWav(bytes: Uint8Array): {
  sampleRate: number;
  channels: Float32Array[];
} {
  if (bytes.byteLength < 44) {
    throw new Error("Invalid WAV: file too small.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new Error("Invalid WAV: missing RIFF/WAVE header.");
  }

  let cursor = 12;
  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (cursor + 8 <= bytes.byteLength) {
    const chunkId = readAscii(view, cursor, 4);
    const chunkSize = view.getUint32(cursor + 4, true);
    const chunkStart = cursor + 8;

    if (chunkId === "fmt ") {
      audioFormat = view.getUint16(chunkStart, true);
      numChannels = view.getUint16(chunkStart + 2, true);
      sampleRate = view.getUint32(chunkStart + 4, true);
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (chunkId === "data") {
      dataOffset = chunkStart;
      dataSize = chunkSize;
      break;
    }

    cursor = chunkStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16) {
    throw new Error(
      `Unsupported WAV encoding (format=${audioFormat}, bits=${bitsPerSample}); only 16-bit PCM is supported.`,
    );
  }
  if (dataOffset < 0 || numChannels <= 0 || sampleRate <= 0) {
    throw new Error("Invalid WAV: missing fmt or data chunk.");
  }

  const numSamples = Math.floor(dataSize / (numChannels * 2));
  const channels = Array.from({ length: numChannels }, () => new Float32Array(numSamples));

  let offset = dataOffset;
  for (let i = 0; i < numSamples; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = view.getInt16(offset, true);
      channels[c][i] = sample < 0 ? sample / 32768 : sample / 32767;
      offset += 2;
    }
  }

  return { sampleRate, channels };
}

export interface AudioMetrics {
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  peak: number;
  peakDb: number;
  rms: number;
  rmsDb: number;
  clippedSamples: number;
}

export function measureAudio(channels: Float32Array[], sampleRate: number): AudioMetrics {
  const numSamples = channels[0]?.length ?? 0;
  let peak = 0;
  let sumSq = 0;
  let clippedSamples = 0;
  const totalSamples = numSamples * channels.length;

  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const abs = Math.abs(ch[i]);
      if (abs > peak) peak = abs;
      if (abs >= 0.9999) clippedSamples++;
      sumSq += ch[i] * ch[i];
    }
  }

  const rms = totalSamples > 0 ? Math.sqrt(sumSq / totalSamples) : 0;
  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity;

  return {
    durationSeconds: numSamples / sampleRate,
    sampleRate,
    channels: channels.length,
    peak,
    peakDb,
    rms,
    rmsDb,
    clippedSamples,
  };
}

export function findExecutable(name: string): string | null {
  return Bun.which(name);
}

const encoderCache = new Map<string, Set<string>>();

async function getAvailableEncoders(ffmpeg: string): Promise<Set<string>> {
  const cached = encoderCache.get(ffmpeg);
  if (cached) return cached;
  const proc = Bun.spawn([ffmpeg, "-hide_banner", "-encoders"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  await proc.exited;
  const encoders = new Set<string>();
  for (const line of stdout.split("\n")) {
    // Format: " A....D libopus              libopus Opus ..."
    const match = line.match(/^\s*[A-Z.]{6}\s+([a-zA-Z0-9_+-]+)\s/);
    if (match) encoders.add(match[1]);
  }
  encoderCache.set(ffmpeg, encoders);
  return encoders;
}

export async function resolveCodecArgs(
  ffmpeg: string,
  ext: SupportedAudioExtension,
  bitrate?: string,
): Promise<string[]> {
  switch (ext) {
    case ".wav":
      return ["-c:a", "pcm_s16le"];
    case ".ogg": {
      const encoders = await getAvailableEncoders(ffmpeg);
      if (encoders.has("libvorbis")) {
        return bitrate
          ? ["-c:a", "libvorbis", "-b:a", bitrate]
          : ["-c:a", "libvorbis", "-q:a", "5"];
      }
      if (encoders.has("libopus")) {
        return ["-c:a", "libopus", "-b:a", bitrate ?? "128k"];
      }
      return ["-c:a", "vorbis", "-strict", "-2", "-b:a", bitrate ?? "160k"];
    }
    case ".opus":
      return ["-c:a", "libopus", "-b:a", bitrate ?? "128k"];
    case ".mp3":
      return bitrate
        ? ["-c:a", "libmp3lame", "-b:a", bitrate]
        : ["-c:a", "libmp3lame", "-q:a", "2"];
    case ".m4a":
      return ["-c:a", "aac", "-b:a", bitrate ?? "192k"];
    case ".flac":
      return ["-c:a", "flac"];
  }
}

export async function writeAudioOutput(
  channels: Float32Array[],
  sampleRate: number,
  outputPath: string,
): Promise<SupportedAudioExtension> {
  const ext = validateAudioOutputPath(outputPath);
  const wavBytes = encodeWav(channels, sampleRate);
  await mkdir(dirname(outputPath), { recursive: true });

  if (ext === ".wav") {
    await writeFile(outputPath, wavBytes);
    return ext;
  }

  const ffmpeg = findExecutable("ffmpeg");
  if (!ffmpeg) {
    throw new Error(
      `Encoding "${ext}" requires ffmpeg on $PATH. Install ffmpeg (e.g. \`brew install ffmpeg\`) or output to a .wav path.`,
    );
  }

  const codecArgs = await resolveCodecArgs(ffmpeg, ext);
  const tempDir = await mkdtemp(join(tmpdir(), "audio-gen-"));
  const tempWav = join(tempDir, "source.wav");
  try {
    await writeFile(tempWav, wavBytes);
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      tempWav,
      ...codecArgs,
      outputPath,
    ];
    const proc = Bun.spawn([ffmpeg, ...args], { stdout: "pipe", stderr: "pipe" });
    const [code, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stderr).text(),
    ]);
    if (code !== 0) {
      throw new Error(`ffmpeg failed encoding ${outputPath}: ${stderr.trim() || `exit ${code}`}`);
    }
    return ext;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}
