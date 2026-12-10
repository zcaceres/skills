import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildRequestPayload,
  DEFAULT_MODEL,
  parseGenerateArgs,
  resolveModelId,
} from "../scripts/generate";
import { renderRecipe } from "../scripts/dsp";
import { inspectAudio } from "../scripts/process";
import { decodeWav, encodeWav, findExecutable } from "../scripts/wav";

const GENERATE_SCRIPT = resolve(import.meta.dir, "../scripts/generate.ts");
const HAS_FFMPEG = Boolean(findExecutable("ffmpeg") && findExecutable("ffprobe"));

async function makeRealMp3Fixture(dir: string): Promise<Uint8Array> {
  const wavPath = join(dir, "fixture.wav");
  const mp3Path = join(dir, "fixture.mp3");
  const sampleRate = 44100;
  // 150ms leading silence + 250ms quiet 440Hz tone + 150ms trailing silence
  const rendered = renderRecipe({
    sampleRate,
    normalize: -12,
    layers: [
      {
        type: "sine",
        offset: 0.15,
        duration: 0.25,
        freq: 440,
        envelope: { attack: 0.005, decay: 0.05, sustain: 0.8, release: 0.03 },
      },
      {
        type: "sine",
        offset: 0.54,
        duration: 0.01,
        freq: 440,
        gain: 0.00001,
      },
    ],
  });
  await writeFile(wavPath, encodeWav(rendered.channels, sampleRate));
  const ffmpeg = findExecutable("ffmpeg")!;
  const proc = Bun.spawn(
    [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", wavPath, "-c:a", "libmp3lame", "-q:a", "2", mp3Path],
    { stdout: "pipe", stderr: "pipe" },
  );
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`failed to encode mp3 fixture: ${await new Response(proc.stderr).text()}`);
  }
  return new Uint8Array(await readFile(mp3Path));
}

async function runGenerate(
  args: string[],
  opts?: { cwd?: string; env?: Record<string, string | undefined>; preload?: string },
) {
  const cmd = opts?.preload
    ? [process.execPath, "--preload", opts.preload, GENERATE_SCRIPT, ...args]
    : [process.execPath, GENERATE_SCRIPT, ...args];
  const proc = Bun.spawn(cmd, {
    cwd: opts?.cwd,
    env: { ...process.env, ...opts?.env },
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

test("parseGenerateArgs and buildRequestPayload handle all options cleanly", () => {
  const parsed = parseGenerateArgs([
    "heavy sword clash",
    "--duration",
    "2.5",
    "--influence",
    "0.6",
    "--loop",
    "--model",
    "v3",
    "--style",
    "dry close foley",
    "--variations",
    "3",
    "--trim",
    "--normalize",
    "-2",
    "-o",
    "./sword.wav",
  ]);
  expect(parsed.prompt).toBe("heavy sword clash");
  expect(parsed.duration).toBe(2.5);
  expect(parsed.influence).toBe(0.6);
  expect(parsed.loop).toBe(true);
  expect(parsed.model).toBe(DEFAULT_MODEL);
  expect(parsed.style).toBe("dry close foley");
  expect(parsed.variations).toBe(3);
  expect(parsed.trim).toBe(true);
  expect(parsed.normalizeDb).toBe(-2);
  expect(parsed.output).toBe("./sword.wav");

  const payload = buildRequestPayload(parsed);
  expect(payload).toEqual({
    text: "heavy sword clash. Style: dry close foley",
    model_id: "eleven_text_to_sound_v3",
    duration_seconds: 2.5,
    prompt_influence: 0.6,
    loop: true,
  });

  expect(resolveModelId("v2")).toBe("eleven_text_to_sound_v2");
  expect(() => resolveModelId("unknown-model")).toThrow("Unknown model");
  expect(() => parseGenerateArgs(["test", "--duration", "0.1"])).toThrow("between 0.5 and 30");
  expect(() => parseGenerateArgs(["test", "--influence", "1.5"])).toThrow("between 0 and 1");
  expect(() => parseGenerateArgs(["test", "--variations", "15"])).toThrow("between 1 and 10");
  expect(() => parseGenerateArgs(["test", "--bogus"])).toThrow("Unknown option");
});

test("generate CLI preflights errors without making network requests", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audio-gen-11l-preflight-"));
  try {
    const marker = join(dir, "called.txt");
    const preload = join(dir, "mock-fetch.ts");
    await writeFile(
      preload,
      `
        import { writeFileSync } from "node:fs";
        globalThis.fetch = async () => {
          writeFileSync(${JSON.stringify(marker)}, "called");
          return new Response(new Uint8Array(128), { status: 200, headers: { "content-type": "audio/mpeg" } });
        };
      `,
    );

    // Missing API key
    const noKey = await runGenerate(["rain on roof", "-o", join(dir, "out.mp3")], {
      preload,
      env: { ELEVENLABS_API_KEY: "" },
    });
    expect(noKey.code).toBe(1);
    expect(noKey.stderr).toContain("ELEVENLABS_API_KEY");
    expect(await Bun.file(marker).exists()).toBe(false);

    // Unsupported extension
    const badExt = await runGenerate(["rain on roof", "-o", join(dir, "out.xyz")], {
      preload,
      env: { ELEVENLABS_API_KEY: "test-key" },
    });
    expect(badExt.code).toBe(1);
    expect(badExt.stderr).toContain("Unsupported audio extension");
    expect(await Bun.file(marker).exists()).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("generate CLI sends proper ElevenLabs request, saves native MP3 unchanged, supports variations, and surfaces API errors", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audio-gen-11l-mock-"));
  try {
    const fakeMp3 = new Uint8Array(256);
    fakeMp3.set([0x49, 0x44, 0x33, 0x03, 0x00], 0); // ID3 header + payload bytes
    for (let i = 5; i < fakeMp3.length; i++) fakeMp3[i] = i % 251;

    const capturedPath = join(dir, "requests.json");
    const preload = join(dir, "mock-fetch.ts");
    await writeFile(
      preload,
      `
        import { appendFileSync } from "node:fs";
        const payloadBytes = new Uint8Array(${JSON.stringify([...fakeMp3])});
        globalThis.fetch = async (url, init) => {
          appendFileSync(
            ${JSON.stringify(capturedPath)},
            JSON.stringify({ url: String(url), headers: init?.headers, body: JSON.parse(String(init?.body)) }) + "\\n"
          );
          if (String(init?.headers?.["xi-api-key"]) === "bad-key") {
            return Response.json({ detail: { message: "Invalid API key" } }, { status: 401 });
          }
          return new Response(payloadBytes, {
            status: 200,
            headers: { "content-type": "audio/mpeg" },
          });
        };
      `,
    );

    // 1. Native MP3 pass-through (exact bytes preserved)
    const outMp3 = join(dir, "native.mp3");
    const ok = await runGenerate(
      ["door creaking open", "--duration", "2", "--influence", "0.5", "--loop", "-o", outMp3],
      { preload, env: { ELEVENLABS_API_KEY: "test-key-123" } },
    );
    expect(ok.code, ok.stderr).toBe(0);
    expect(ok.stdout).toContain(`Audio saved to: ${outMp3}`);
    expect(new Uint8Array(await readFile(outMp3))).toEqual(fakeMp3);

    // 2. Variations creates 2 numbered files
    const varBase = join(dir, "take.mp3");
    const varied = await runGenerate(["wooden knock", "--variations", "2", "-o", varBase], {
      preload,
      env: { ELEVENLABS_API_KEY: "test-key-123" },
    });
    expect(varied.code, varied.stderr).toBe(0);
    expect(await Bun.file(join(dir, "take-1.mp3")).exists()).toBe(true);
    expect(await Bun.file(join(dir, "take-2.mp3")).exists()).toBe(true);

    // Verify captured request details
    const lines = (await readFile(capturedPath, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(3);
    expect(lines[0].url).toBe("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128");
    expect(lines[0].headers["xi-api-key"]).toBe("test-key-123");
    expect(lines[0].body).toEqual({
      text: "door creaking open",
      model_id: "eleven_text_to_sound_v3",
      duration_seconds: 2,
      prompt_influence: 0.5,
      loop: true,
    });

    // 3. 401 error surfaced cleanly
    const bad = await runGenerate(["boom", "-o", join(dir, "fail.mp3")], {
      preload,
      env: { ELEVENLABS_API_KEY: "bad-key" },
    });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("401");
    expect(bad.stderr).toContain("Invalid API key");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test.if(HAS_FFMPEG)(
  "generate CLI converts MP3 response to WAV/OGG with --trim and --normalize",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "audio-gen-11l-ffmpeg-"));
    try {
      const mp3Bytes = await makeRealMp3Fixture(dir);
      const mp3Path = join(dir, "mock-source.mp3");
      await writeFile(mp3Path, mp3Bytes);

      const preload = join(dir, "mock-fetch.ts");
      await writeFile(
        preload,
        `
          import { readFileSync } from "node:fs";
          const bytes = readFileSync(${JSON.stringify(mp3Path)});
          globalThis.fetch = async () =>
            new Response(bytes, { status: 200, headers: { "content-type": "audio/mpeg" } });
        `,
      );

      // Convert + trim + normalize to WAV
      const outWav = join(dir, "clean.wav");
      const res = await runGenerate(
        ["snappy foley tap", "--trim", "--normalize", "-1", "-o", outWav],
        { preload, env: { ELEVENLABS_API_KEY: "test-key" } },
      );
      expect(res.code, res.stderr).toBe(0);
      const decoded = decodeWav(new Uint8Array(await readFile(outWav)));
      expect(decoded.sampleRate).toBe(44100);
      const info = await inspectAudio(outWav);
      expect(info.leadingSilenceSeconds).toBeLessThan(0.05);
      expect(info.durationSeconds).toBeLessThan(0.4);
      expect(info.peakDb).not.toBeNull();
      expect(Math.abs(info.peakDb! - -1)).toBeLessThan(0.6);

      // Convert directly to OGG
      const outOgg = join(dir, "clean.ogg");
      const oggRes = await runGenerate(["ambient breeze", "-o", outOgg], {
        preload,
        env: { ELEVENLABS_API_KEY: "test-key" },
      });
      expect(oggRes.code, oggRes.stderr).toBe(0);
      const oggInfo = await inspectAudio(outOgg);
      expect(["vorbis", "opus"]).toContain(oggInfo.codec);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  30_000,
);
