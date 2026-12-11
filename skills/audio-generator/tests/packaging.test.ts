import { expect, test } from "bun:test";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { decodeWav, findExecutable } from "../scripts/wav";

test("built skill installs portably and runs synth + process without repo node_modules", async () => {
  const root = resolve(import.meta.dir, "../../..");
  const temp = await mkdtemp(join(tmpdir(), "audio-generator-install-"));

  async function run(args: string[], cwd = temp) {
    const child = Bun.spawn([process.execPath, ...args], {
      cwd,
      env: { ...process.env, NODE_PATH: "" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { code, stdout, stderr };
  }

  try {
    const build = await run(["run", "build", "audio-generator"], root);
    expect(build.code, build.stderr).toBe(0);

    const installed = join(temp, "installed-audio-generator");
    await cp(join(root, "skills/audio-generator/dist/audio-generator"), installed, {
      recursive: true,
    });

    expect(await Bun.file(join(installed, "SKILL.md")).exists()).toBe(true);
    expect(await Bun.file(join(installed, "references/recipes.md")).exists()).toBe(true);
    expect(await Bun.file(join(installed, "references/inspiration.md")).exists()).toBe(true);
    expect(await Bun.file(join(installed, "scripts/generate.ts")).exists()).toBe(true);
    expect(await Bun.file(join(installed, "scripts/synth.ts")).exists()).toBe(true);
    expect(await Bun.file(join(installed, "scripts/process.ts")).exists()).toBe(true);
    expect(await Bun.file(join(installed, "scripts/search.ts")).exists()).toBe(true);

    // Run generate.ts --help and search.ts --help directly from the standalone installed copy
    const genHelp = await run([join(installed, "scripts/generate.ts"), "--help"]);
    expect(genHelp.code, genHelp.stderr).toBe(0);
    expect(genHelp.stdout).toContain("ElevenLabs Sound Effects CLI");

    const searchHelp = await run([join(installed, "scripts/search.ts"), "--help"]);
    expect(searchHelp.code, searchHelp.stderr).toBe(0);
    expect(searchHelp.stdout).toContain("Optional reference & inspiration search");

    // Run synth.ts directly from the standalone installed copy
    const outWav = join(temp, "click.wav");
    const gen = await run([join(installed, "scripts/synth.ts"), "click", "-o", outWav]);
    expect(gen.code, gen.stderr).toBe(0);
    expect(gen.stdout).toContain(`Audio saved to: ${outWav}`);

    const decoded = decodeWav(new Uint8Array(await readFile(outWav)));
    expect(decoded.sampleRate).toBe(44100);
    expect(decoded.channels[0].length).toBeGreaterThan(500);

    // Run process.ts inspect if ffmpeg/ffprobe are present
    if (findExecutable("ffmpeg") && findExecutable("ffprobe")) {
      const inspect = await run([
        join(installed, "scripts/process.ts"),
        "inspect",
        outWav,
        "--json",
      ]);
      expect(inspect.code, inspect.stderr).toBe(0);
      const parsed = JSON.parse(inspect.stdout);
      expect(parsed.sampleRate).toBe(44100);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 30_000);
