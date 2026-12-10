#!/usr/bin/env bun

import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { renderRecipe, transposeRecipe, validateRecipe, type Recipe } from "./dsp";
import { getPreset, listPresets } from "./presets";
import {
  measureAudio,
  SUPPORTED_AUDIO_EXTENSIONS,
  validateAudioOutputPath,
  writeAudioOutput,
} from "./wav";

interface SynthCliOptions {
  preset?: string;
  recipePath?: string;
  output: string;
  duration?: number;
  pitch: number;
  seed: number;
  variations: number;
  variationAmount?: number;
  sampleRate?: number;
  channels?: 1 | 2;
  loop?: boolean;
  normalize?: boolean | number;
  dumpRecipe: boolean;
  listPresets: boolean;
  help: boolean;
}

function showHelp(): void {
  console.log(`Audio Generator — Zero-API-key procedural audio synthesizer

Usage:
  bun scripts/synth.ts <preset> [options]
  bun scripts/synth.ts --recipe <file.json | -> [options]
  bun scripts/synth.ts --list-presets

Options:
  -o, --output <path>            Output file path (default: ./output.wav)
                                 Supported: ${SUPPORTED_AUDIO_EXTENSIONS.join(", ")}
  -r, --recipe <path|->          Synthesize from a JSON recipe file (or "-" for stdin)
  -d, --duration <sec>           Override preset duration in seconds
  -p, --pitch <semitones>        Transpose pitch in semitones (e.g., 4, -5)
  -s, --seed <int>               Deterministic seed for noise/variations (default: 1)
  -n, --variations <count>       Render N seeded variations (<name>-1.<ext> ... <name>-N.<ext>)
      --variation-amount <0-1>   Micro-variation intensity for variations (default: 0.15)
      --sample-rate <hz>         Sample rate in Hz (default: 44100)
      --mono                     Force 1-channel mono output
      --stereo                   Force 2-channel stereo output
      --loop                     Make output seamlessly loopable via crossfade
      --normalize <dB|off>       Peak normalization target in dBFS (default: recipe or -1)
      --dump-recipe              Print resolved JSON recipe to stdout instead of rendering
      --list-presets             List all built-in presets
  -h, --help                     Show this help

Examples:
  bun scripts/synth.ts click -o ./ui-click.wav
  bun scripts/synth.ts impact --pitch -4 --variations 3 -o ./hit.wav
  bun scripts/synth.ts ambience --duration 6 -o ./wind-loop.ogg
  bun scripts/synth.ts metallic --dump-recipe > clang.json
  bun scripts/synth.ts --recipe clang.json -o ./sword-clang.wav
`);
}

function parseNumberArg(flag: string, value: string | undefined): number {
  if (value === undefined) {
    throw new Error(`${flag} requires a numeric value.`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${flag} expects a finite number, got "${value}".`);
  }
  return parsed;
}

export function parseSynthArgs(argv: string[]): SynthCliOptions {
  const opts: SynthCliOptions = {
    output: "./output.wav",
    pitch: 0,
    seed: 1,
    variations: 1,
    dumpRecipe: false,
    listPresets: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "--list-presets":
        opts.listPresets = true;
        break;
      case "--dump-recipe":
        opts.dumpRecipe = true;
        break;
      case "--mono":
        opts.channels = 1;
        break;
      case "--stereo":
        opts.channels = 2;
        break;
      case "--loop":
        opts.loop = true;
        break;
      case "-o":
      case "--output":
        if (!argv[i + 1]) throw new Error(`${arg} requires a file path.`);
        opts.output = argv[++i];
        break;
      case "-r":
      case "--recipe":
        if (!argv[i + 1]) throw new Error(`${arg} requires a JSON path or "-".`);
        opts.recipePath = argv[++i];
        break;
      case "-d":
      case "--duration":
        opts.duration = parseNumberArg(arg, argv[++i]);
        if (opts.duration <= 0 || opts.duration > 60) {
          throw new Error("--duration must be in (0, 60] seconds.");
        }
        break;
      case "-p":
      case "--pitch":
        opts.pitch = parseNumberArg(arg, argv[++i]);
        break;
      case "-s":
      case "--seed":
        opts.seed = Math.trunc(parseNumberArg(arg, argv[++i]));
        break;
      case "-n":
      case "--variations":
        opts.variations = Math.trunc(parseNumberArg(arg, argv[++i]));
        if (opts.variations < 1 || opts.variations > 50) {
          throw new Error("--variations must be an integer between 1 and 50.");
        }
        break;
      case "--variation-amount":
        opts.variationAmount = parseNumberArg(arg, argv[++i]);
        if (opts.variationAmount < 0 || opts.variationAmount > 1) {
          throw new Error("--variation-amount must be between 0 and 1.");
        }
        break;
      case "--sample-rate":
        opts.sampleRate = Math.trunc(parseNumberArg(arg, argv[++i]));
        if (opts.sampleRate < 8000 || opts.sampleRate > 192000) {
          throw new Error("--sample-rate must be between 8000 and 192000.");
        }
        break;
      case "--normalize": {
        const val = argv[++i];
        if (!val) throw new Error("--normalize requires a dBFS value (e.g. -1) or 'off'.");
        if (val.toLowerCase() === "off" || val.toLowerCase() === "false") {
          opts.normalize = false;
        } else {
          const db = parseNumberArg("--normalize", val);
          if (db > 0 || db < -60) {
            throw new Error("--normalize target must be between -60 and 0 dBFS.");
          }
          opts.normalize = db;
        }
        break;
      }
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown option: ${arg}`);
        }
        if (opts.preset) {
          throw new Error(`Unexpected extra argument: ${arg}`);
        }
        opts.preset = arg;
        break;
    }
  }

  return opts;
}

function buildVariationPath(outputPath: string, index: number): string {
  const ext = extname(outputPath);
  const stem = basename(outputPath, ext);
  return join(dirname(outputPath), `${stem}-${index}${ext}`);
}

async function loadRecipeFromSource(recipePath: string): Promise<Recipe> {
  const rawText =
    recipePath === "-"
      ? await new Response(Bun.stdin.stream()).text()
      : await readFile(recipePath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON in recipe (${recipePath}): ${(err as Error).message}`);
  }
  return validateRecipe(parsed);
}

export async function runSynthCli(argv: string[]): Promise<void> {
  const opts = parseSynthArgs(argv);

  if (opts.help) {
    showHelp();
    return;
  }

  if (opts.listPresets) {
    const presets = listPresets();
    const maxName = Math.max(...presets.map((p) => p.name.length));
    const maxCat = Math.max(...presets.map((p) => p.category.length));
    for (const p of presets) {
      console.log(
        `${p.name.padEnd(maxName + 2)}${p.category.padEnd(maxCat + 2)}${p.defaultDuration.toFixed(2)}s  ${p.description}`,
      );
    }
    return;
  }

  if (!opts.preset && !opts.recipePath) {
    throw new Error(
      "Specify a preset name or --recipe <file.json>. Run with --list-presets or --help.",
    );
  }
  if (opts.preset && opts.recipePath) {
    throw new Error("Specify either a preset name OR --recipe, not both.");
  }

  let recipe: Recipe;
  if (opts.recipePath) {
    recipe = await loadRecipeFromSource(opts.recipePath);
  } else {
    const preset = getPreset(opts.preset!);
    if (!preset) {
      const available = listPresets()
        .map((p) => p.name)
        .join(", ");
      throw new Error(`Unknown preset "${opts.preset}". Available presets: ${available}`);
    }
    recipe = preset.build({ duration: opts.duration });
  }

  if (opts.pitch !== 0) {
    recipe = transposeRecipe(recipe, opts.pitch);
  }
  if (opts.sampleRate !== undefined) {
    recipe = { ...recipe, sampleRate: opts.sampleRate };
  }
  if (opts.channels !== undefined) {
    recipe = { ...recipe, channels: opts.channels };
  }
  if (opts.loop !== undefined) {
    recipe = { ...recipe, loop: opts.loop };
  }
  if (opts.normalize !== undefined) {
    recipe = { ...recipe, normalize: opts.normalize };
  }
  recipe = { ...recipe, seed: opts.seed };
  if (opts.variationAmount !== undefined) {
    recipe = { ...recipe, variationAmount: opts.variationAmount };
  }

  if (opts.dumpRecipe) {
    console.log(JSON.stringify(recipe, null, 2));
    return;
  }

  // Validate output extension before rendering
  validateAudioOutputPath(opts.output);

  const count = opts.variations;
  const variationAmount =
    opts.variationAmount ?? (count > 1 ? 0.15 : (recipe.variationAmount ?? 0));

  for (let i = 0; i < count; i++) {
    const outPath = count === 1 ? opts.output : buildVariationPath(opts.output, i + 1);
    const takeRecipe: Recipe = {
      ...recipe,
      seed: opts.seed + i,
      variationAmount: i === 0 && opts.variationAmount === undefined && count === 1
        ? variationAmount
        : variationAmount,
    };
    const { channels, sampleRate } = renderRecipe(takeRecipe);
    await writeAudioOutput(channels, sampleRate, outPath);
    const m = measureAudio(channels, sampleRate);
    const chLabel = m.channels === 1 ? "mono" : "stereo";
    const peakStr = Number.isFinite(m.peakDb) ? `${m.peakDb.toFixed(1)} dBFS` : "-inf dBFS";
    console.log(
      `Audio saved to: ${outPath} (${m.durationSeconds.toFixed(3)}s, ${m.sampleRate}Hz, ${chLabel}, peak ${peakStr})`,
    );
  }
}

if (import.meta.main) {
  runSynthCli(process.argv.slice(2)).catch((err: unknown) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
