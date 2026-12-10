import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderRecipe, transposeRecipe, validateRecipe, type Recipe } from "../scripts/dsp";
import { listPresets } from "../scripts/presets";
import { decodeWav, encodeWav, measureAudio } from "../scripts/wav";

const SYNTH_SCRIPT = resolve(import.meta.dir, "../scripts/synth.ts");

async function runSynth(args: string[], opts?: { cwd?: string; stdin?: string }) {
  const proc = Bun.spawn([process.execPath, SYNTH_SCRIPT, ...args], {
    cwd: opts?.cwd,
    stdin: opts?.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : undefined,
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

test("WAV encode/decode round-trip preserves channels and sample rate", () => {
  const sampleRate = 44100;
  const left = new Float32Array([0, 0.5, -0.5, 0.25, -0.25]);
  const right = new Float32Array([0.1, -0.1, 0.75, -0.75, 0]);
  const bytes = encodeWav([left, right], sampleRate);
  const decoded = decodeWav(bytes);

  expect(decoded.sampleRate).toBe(sampleRate);
  expect(decoded.channels.length).toBe(2);
  expect(decoded.channels[0].length).toBe(left.length);
  for (let i = 0; i < left.length; i++) {
    expect(Math.abs(decoded.channels[0][i] - left[i])).toBeLessThan(0.001);
    expect(Math.abs(decoded.channels[1][i] - right[i])).toBeLessThan(0.001);
  }
});

test("all built-in presets render non-silent, non-clipping audio with expected duration", () => {
  const presets = listPresets();
  expect(presets.length).toBeGreaterThanOrEqual(12);

  for (const preset of presets) {
    const recipe = preset.build();
    const { channels, sampleRate } = renderRecipe(recipe);
    const metrics = measureAudio(channels, sampleRate);

    expect(metrics.durationSeconds).toBeGreaterThan(0.01);
    expect(metrics.peak).toBeGreaterThan(0.1);
    expect(metrics.peak).toBeLessThanOrEqual(1.0);
    expect(metrics.clippedSamples).toBe(0);
    expect(Number.isFinite(metrics.rms)).toBe(true);
    expect(metrics.rms).toBeGreaterThan(0.001);
  }
});

test("renderRecipe is deterministic for identical seeds and varies across seeds when variationAmount > 0", () => {
  const recipe: Recipe = {
    sampleRate: 22050,
    seed: 42,
    variationAmount: 0.25,
    layers: [
      {
        type: "pink",
        duration: 0.15,
        filter: { type: "bandpass", freq: 1200, q: 1.5 },
        envelope: { attack: 0.005, decay: 0.1, sustain: 0, release: 0.04 },
      },
      {
        type: "sine",
        duration: 0.15,
        freq: { start: 440, end: 220, curve: "exp" },
        fm: { ratio: 2.5, index: 2, indexEnd: 0.1 },
      },
    ],
  };

  const a = renderRecipe(recipe);
  const b = renderRecipe(recipe);
  const c = renderRecipe({ ...recipe, seed: 43 });

  expect(a.channels[0]).toEqual(b.channels[0]);
  expect(a.channels[0]).not.toEqual(c.channels[0]);
});

test("loop mode produces seamless boundary continuity", () => {
  const recipe: Recipe = {
    sampleRate: 22050,
    loop: true,
    loopCrossfade: 0.2,
    normalize: -3,
    layers: [
      {
        type: "sine",
        duration: 1.0,
        freq: 220,
        envelope: { attack: 0.01, decay: 0.01, sustain: 1, release: 0.01 },
      },
      {
        type: "brown",
        duration: 1.0,
        gain: 0.4,
        filter: { type: "lowpass", freq: 300, q: 0.7 },
        envelope: { attack: 0.01, decay: 0.01, sustain: 1, release: 0.01 },
      },
    ],
  };

  const { channels } = renderRecipe(recipe);
  const ch = channels[0];
  expect(ch.length).toBe(22050);
  // Jump between last sample and first sample should be small (no hard click)
  const boundaryDiff = Math.abs(ch[ch.length - 1] - ch[0]);
  expect(boundaryDiff).toBeLessThan(0.15);
});

test("transposeRecipe shifts oscillator frequencies by semitones", () => {
  const base: Recipe = {
    layers: [{ type: "sine", duration: 0.1, freq: 440 }],
  };
  const upOctave = transposeRecipe(base, 12);
  expect(upOctave.layers[0].freq).toBeCloseTo(880, 3);
});

test("validateRecipe rejects invalid recipes clearly", () => {
  expect(() => validateRecipe(null)).toThrow("JSON object");
  expect(() => validateRecipe({ layers: [] })).toThrow("non-empty");
  expect(() => validateRecipe({ layers: [{ type: "nope", duration: 0.2 }] })).toThrow("invalid");
  expect(() => validateRecipe({ layers: [{ type: "sine", duration: 0.2 }] })).toThrow("freq is required");
  expect(() => validateRecipe({ layers: [{ type: "white", duration: -1 }] })).toThrow("duration");
});

test("synth CLI generates preset WAV, seeded variations, recipe stdin, and rejects bad flags", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audio-gen-synth-test-"));
  try {
    // List presets
    const listed = await runSynth(["--list-presets"]);
    expect(listed.code, listed.stderr).toBe(0);
    expect(listed.stdout).toContain("click");
    expect(listed.stdout).toContain("ambience");

    // Dump recipe -> render via stdin
    const dumped = await runSynth(["click", "--dump-recipe", "--pitch", "3"]);
    expect(dumped.code, dumped.stderr).toBe(0);
    const parsedRecipe = JSON.parse(dumped.stdout) as Recipe;
    expect(parsedRecipe.layers.length).toBeGreaterThan(0);

    const stdinOut = join(dir, "from-stdin.wav");
    const fromStdin = await runSynth(["--recipe", "-", "-o", stdinOut], {
      stdin: dumped.stdout,
    });
    expect(fromStdin.code, fromStdin.stderr).toBe(0);
    const decoded = decodeWav(new Uint8Array(await readFile(stdinOut)));
    expect(decoded.sampleRate).toBe(44100);
    expect(decoded.channels[0].length).toBeGreaterThan(500);

    // Variations
    const varBase = join(dir, "hit.wav");
    const varied = await runSynth(["impact", "--variations", "3", "-o", varBase]);
    expect(varied.code, varied.stderr).toBe(0);
    const v1 = await readFile(join(dir, "hit-1.wav"));
    const v2 = await readFile(join(dir, "hit-2.wav"));
    const v3 = await readFile(join(dir, "hit-3.wav"));
    expect(v1.byteLength).toBeGreaterThan(44);
    expect(v2.byteLength).toBeGreaterThan(44);
    expect(v3.byteLength).toBeGreaterThan(44);
    expect(v1.equals(v2)).toBe(false);

    // Recipe file with bitcrush + vibrato + stereo pan
    const customPath = join(dir, "custom.json");
    await writeFile(
      customPath,
      JSON.stringify({
        channels: 2,
        layers: [
          {
            type: "square",
            duty: 0.25,
            duration: 0.2,
            freq: { start: 300, end: 900, curve: "exp" },
            pan: -0.5,
            vibrato: { rate: 12, depthSemitones: 0.5 },
            bitcrush: { bits: 6, hold: 3 },
          },
        ],
      }),
    );
    const customOut = join(dir, "custom.wav");
    const customRun = await runSynth(["--recipe", customPath, "-o", customOut]);
    expect(customRun.code, customRun.stderr).toBe(0);
    const customDecoded = decodeWav(new Uint8Array(await readFile(customOut)));
    expect(customDecoded.channels.length).toBe(2);

    // Error handling
    const badFlag = await runSynth(["click", "--unknown-flag"]);
    expect(badFlag.code).toBe(1);
    expect(badFlag.stderr).toContain("Unknown option");

    const badExt = await runSynth(["click", "-o", join(dir, "out.xyz")]);
    expect(badExt.code).toBe(1);
    expect(badExt.stderr).toContain("Unsupported audio extension");

    const badPreset = await runSynth(["not-a-preset", "-o", join(dir, "nope.wav")]);
    expect(badPreset.code).toBe(1);
    expect(badPreset.stderr).toContain("Unknown preset");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
