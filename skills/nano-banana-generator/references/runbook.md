# Nano Banana validation runbook

Run before release or after changing generation, conversion, or setup.
The live section makes **11 paid Gemini requests**, including 4K generations and
an upscale. Run it only when live validation is requested. Keep failures; do not
silently skip cases.

## 1. Setup and offline checks

From the repository root:

```sh
bun install --frozen-lockfile
bun run --cwd skills/nano-banana-generator test
export SKILL_DIR="$PWD/skills/nano-banana-generator"
```

The tests cover model selection, resolution tiers (1K–8K), native transparency,
layered SVG output, direct upscaling, codecs, exact paths, native-byte
preservation, API errors, invalid arguments, and missing-converter failure
before any paid request. They also build and test an isolated installed copy.
They do not call Gemini.

For an installed skill, set `SKILL_DIR` to its absolute path instead; run the
automated tests in the repository, since installed skills do not include tests.

```sh
bun "$SKILL_DIR/scripts/setup-converter.ts"
bun "$SKILL_DIR/scripts/generate.ts" --help
: "${GEMINI_API_KEY:?Supply GEMINI_API_KEY in your environment; never put it in this file}"
export RUN_DIR="$(mktemp -d)"
cd "$RUN_DIR"
gen() { bun "$SKILL_DIR/scripts/generate.ts" "$@"; }
```

Use a fresh output directory each time so old images cannot masquerade as passes.

## 2. Live matrix

Run these in order; editing and upscale cases reuse earlier outputs. Stop if a
prerequisite fails.

```sh
set -e
PROMPT="A yellow banana centered on a solid blue background, no text."
gen "$PROMPT"
gen "Isolated glossy yellow banana icon, clean edges" --transparent
gen "Isolated glossy yellow banana icon, clean edges" -t -o nb3-alpha.webp
gen "$PROMPT" -w 1920 -h 1080 -s "flat illustration" -o nb3-2k.png
gen "$PROMPT" --width 1080 --height 1920 --output nb3-9x16.png
gen "Minimalist badge with a yellow banana and bold text 'BANANA'" -w 2048 -h 2048 -o nb3-layered.svg
gen --upscale -i output.jpg -w 4096 -o nb3-upscale-4k.png
gen "Change only the background to green." -i output.jpg -o nb3-edit.png
gen "Change only the background to purple." -i nb3-alpha.webp -o webp-edit.png
gen "$PROMPT" --model nano-banana-pro -w 1920 -h 1080 -s "flat illustration" -o pro-2k.png
gen "Change only the background to red." -m nano-banana-pro -i nb3-edit.png -o pro-edit.jpg
```

| Case | Output | Coverage |
|---|---|---|
| 1 | `output.jpg` | Default Nano Banana 3, native JPEG, 1K square |
| 2 | `output.png` | Nano Banana 3, `--transparent`, default `./output.png`, native RGBA PNG |
| 3 | `nb3-alpha.webp` | Nano Banana 3, `-t`, WebP conversion preserving alpha |
| 4 | `nb3-2k.png` | Nano Banana 3, PNG conversion, 2K 16:9 landscape, style, short options |
| 5 | `nb3-9x16.png` | Nano Banana 3, 2K 9:16 portrait |
| 6 | `nb3-layered.svg` | Nano Banana 3, `svg_layering` task, editable SVG with live `<text>` |
| 7 | `nb3-upscale-4k.png` | Nano Banana 3, `--upscale` task from 1K JPEG to 4K PNG |
| 8 | `nb3-edit.png` | Nano Banana 3 editing, JPEG input |
| 9 | `webp-edit.png` | Nano Banana 3 editing, WebP input |
| 10 | `pro-2k.png` | Explicit Nano Banana Pro, PNG conversion, 2K landscape, style |
| 11 | `pro-edit.jpg` | Nano Banana Pro editing, PNG input |

## 3. Verify and record

Every command must exit zero and save at the exact requested path. Run this with
the same provisioned converter to verify encoding, alpha channels, SVG markup,
full decoding, and dimensions:

```sh
cd "$SKILL_DIR/scripts/converter"
bun --no-install -e '
const sharp = require("sharp");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const rasterCases = [
  { name: "output.jpg", format: "jpeg", width: 1024, height: 1024, alpha: false },
  { name: "output.png", format: "png", width: 1024, height: 1024, alpha: true },
  { name: "nb3-alpha.webp", format: "webp", width: 1024, height: 1024, alpha: true },
  { name: "nb3-2k.png", format: "png", width: 2720, height: 1530, alpha: false },
  { name: "nb3-9x16.png", format: "png", width: 1530, height: 2720, alpha: false },
  { name: "nb3-upscale-4k.png", format: "png", width: 4096, height: 4096, alpha: false },
  { name: "nb3-edit.png", format: "png", width: 1024, height: 1024, alpha: false },
  { name: "webp-edit.png", format: "png", width: 1024, height: 1024, alpha: false },
  { name: "pro-2k.png", format: "png", width: 2752, height: 1536, alpha: false },
  { name: "pro-edit.jpg", format: "jpeg", width: 1024, height: 1024, alpha: false },
];

for (const c of rasterCases) {
  const image = sharp(join(process.env.RUN_DIR, c.name));
  const info = await image.metadata();
  const raw = await image.raw().toBuffer();
  if (info.format !== c.format || info.width !== c.width || info.height !== c.height) {
    throw new Error(`${c.name}: unexpected format or dimensions: ${JSON.stringify(info)}`);
  }
  if (c.alpha) {
    if (!info.hasAlpha || info.channels !== 4) {
      throw new Error(`${c.name}: expected 4-channel alpha, got ${JSON.stringify(info)}`);
    }
    let hasTransparentPixel = false;
    for (let i = 3; i < raw.length; i += 4) {
      if (raw[i] < 250) { hasTransparentPixel = true; break; }
    }
    if (!hasTransparentPixel) {
      throw new Error(`${c.name}: alpha channel present but no transparent pixels found`);
    }
  }
  console.log(`PASS ${c.name}: ${info.format} ${info.width}x${info.height} (alpha=${Boolean(info.hasAlpha)})`);
}

const svg = readFileSync(join(process.env.RUN_DIR, "nb3-layered.svg"), "utf8");
if (!svg.includes("<svg") || !svg.includes("</svg>") || !svg.includes("<text")) {
  throw new Error("nb3-layered.svg: missing expected SVG or live <text> elements");
}
console.log(`PASS nb3-layered.svg: ${svg.length} bytes`);
'
```

Preserve the returned API dimensions; do not resize to match a published table.
Open all eleven outputs: verify the banana, transparent cutouts (no opaque
checkerboard), landscape/portrait shapes, style, editable `<text>` in the SVG,
and sharper 4K upscale detail. Edits must change the background while retaining
the banana. A decodable file alone is not a visual pass.

Record the date, commit, platform, offline-test result, and **pass/fail/not run**
for each live case, plus the output directory and any errors. Do not mark the
runbook passed unless all eleven cases pass both technical and visual checks.
