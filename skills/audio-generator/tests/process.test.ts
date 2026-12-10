import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inspectAudio, parseLayerSpec } from "../scripts/process";
import { renderRecipe } from "../scripts/dsp";
import { encodeWav, findExecutable } from "../scripts/wav";

const PROCESS_SCRIPT = resolve(import.meta.dir, "../scripts/process.ts");
const HAS_FFMPEG = Boolean(findExecutable("ffmpeg") && findExecutable("ffprobe"));

async function runProcess(args: string[]) {
  const proc = Bun.spawn([process.execPath, PROCESS_SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

test("parseLayerSpec parses path, delay (@ms), and gain (:dB) in any order", () => {
  expect(parseLayerSpec("hit.wav")).toEqual({ path: "hit.wav", delayMs: 0, gainDb: 0 });
  expect(parseLayerSpec("hit.wav@35ms")).toEqual({ path: "hit.wav", delayMs: 35, gainDb: 0 });
  expect(parseLayerSpec("hit.wav:-6dB")).toEqual({ path: "hit.wav", delayMs: 0, gainDb: -6 });
  expect(parseLayerSpec("a/b/clang.wav@20ms:-4.5dB")).toEqual({
    path: "a/b/clang.wav",
    delayMs: 20,
    gainDb: -4.5,
  });
  expect(parseLayerSpec("a/b/clang.wav:+2dB@15ms")).toEqual({
    path: "a/b/clang.wav",
    delayMs: 15,
    gainDb: 2,
  });
});

test.if(HAS_FFMPEG)(
  "process CLI supports inspect, trim, normalize, convert, transform, and layer",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "audio-gen-proc-test-"));
    try {
      // Create a fixture with 200ms leading silence + quiet tone + 200ms trailing silence
      const sampleRate = 44100;
      const tone = renderRecipe({
        sampleRate,
        normalize: -12,
        layers: [
          {
            type: "sine",
            offset: 0.2,
            duration: 0.25,
            freq: 440,
            envelope: { attack: 0.005, decay: 0.05, sustain: 0.8, release: 0.03 },
          },
          {
            type: "sine",
            offset: 0.65,
            duration: 0.01,
            freq: 440,
            gain: 0.00001, // tiny tail filler to create trailing silence
          },
        ],
      });
      const paddedWav = join(dir, "padded.wav");
      await writeFile(paddedWav, encodeWav(tone.channels, sampleRate));

      // 1. Inspect detects leading silence warning and quiet peak
      const inspectRes = await runProcess(["inspect", paddedWav, "--json"]);
      expect(inspectRes.code, inspectRes.stderr).toBe(0);
      const info = JSON.parse(inspectRes.stdout);
      expect(info.sampleRate).toBe(44100);
      expect(info.channels).toBe(1);
      expect(info.peakDb).toBeLessThan(-9);
      expect(info.leadingSilenceSeconds).toBeGreaterThan(0.15);
      expect(info.warnings.some((w: string) => w.includes("Leading silence"))).toBe(true);

      // 2. Trim removes leading & trailing dead air
      const trimmedWav = join(dir, "trimmed.wav");
      const trimRes = await runProcess(["trim", paddedWav, "-o", trimmedWav]);
      expect(trimRes.code, trimRes.stderr).toBe(0);
      const trimmedInfo = await inspectAudio(trimmedWav);
      expect(trimmedInfo.durationSeconds).toBeLessThan(0.4);
      expect(trimmedInfo.leadingSilenceSeconds).toBeLessThan(0.04);

      // 3. Peak normalize brings peak close to -1 dB
      const normWav = join(dir, "norm.wav");
      const normRes = await runProcess(["normalize", trimmedWav, "-o", normWav, "--target", "-1"]);
      expect(normRes.code, normRes.stderr).toBe(0);
      const normInfo = await inspectAudio(normWav);
      expect(normInfo.peakDb).not.toBeNull();
      expect(Math.abs((normInfo.peakDb ?? -99) - -1)).toBeLessThan(0.6);

      // 4. Convert to Ogg and MP3 (verifying format + rate/channel conversion)
      const oggPath = join(dir, "out.ogg");
      const convOgg = await runProcess(["convert", normWav, "-o", oggPath, "--channels", "1"]);
      expect(convOgg.code, convOgg.stderr).toBe(0);
      const oggInfo = await inspectAudio(oggPath);
      expect(["vorbis", "opus"]).toContain(oggInfo.codec);
      expect(oggInfo.channels).toBe(1);

      const mp3Path = join(dir, "out.mp3");
      const convMp3 = await runProcess([
        "convert",
        normWav,
        "-o",
        mp3Path,
        "--rate",
        "22050",
        "--channels",
        "1",
      ]);
      expect(convMp3.code, convMp3.stderr).toBe(0);
      const mp3Info = await inspectAudio(mp3Path);
      expect(mp3Info.codec).toBe("mp3");
      expect(mp3Info.sampleRate).toBe(22050);

      // 5. Transform pitch down & apply lowpass
      const pitchedWav = join(dir, "pitched.wav");
      const transRes = await runProcess([
        "transform",
        normWav,
        "-o",
        pitchedWav,
        "--pitch",
        "-5",
        "--lowpass",
        "2000",
        "--fade-out",
        "0.03",
      ]);
      expect(transRes.code, transRes.stderr).toBe(0);
      const pitchedInfo = await inspectAudio(pitchedWav);
      // Varispeed down 5 semitones makes audio longer
      expect(pitchedInfo.durationSeconds).toBeGreaterThan(normInfo.durationSeconds * 1.2);

      // 6. Layer two tracks with offset & gain
      const secondTone = renderRecipe({
        sampleRate,
        normalize: -2,
        layers: [{ type: "triangle", duration: 0.2, freq: 880 }],
      });
      const secondWav = join(dir, "second.wav");
      await writeFile(secondWav, encodeWav(secondTone.channels, sampleRate));

      const layeredWav = join(dir, "layered.wav");
      const layerRes = await runProcess([
        "layer",
        normWav,
        `${secondWav}@150ms:-4dB`,
        "-o",
        layeredWav,
      ]);
      expect(layerRes.code, layerRes.stderr).toBe(0);
      const layeredInfo = await inspectAudio(layeredWav);
      expect(layeredInfo.durationSeconds).toBeGreaterThanOrEqual(0.32);
      expect(layeredInfo.peakDb).not.toBeNull();
      expect(layeredInfo.peakDb!).toBeLessThanOrEqual(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  30_000,
);
