---
name: nano-banana-generator
description: Generate graphic assets with Google's Nano Banana 3 (Gemini image generation). Use for logos, icons, illustrations, UI elements, transparent cutouts, layered SVGs, upscaling, or image edits. Invoke with $nano-banana-generator in Codex.
---

# Nano Banana Generator

Generate and edit graphic assets using Google's Nano Banana 3 (Gemini image generation API).

**Invocation:** `$nano-banana-generator` in Codex. Claude Code may invoke this
skill automatically or by name.

## Setup

1. Get a Gemini API key from [Google AI Studio](https://aistudio.google.com/)
2. Set the environment variable:
   ```bash
   export GEMINI_API_KEY="your-api-key"
   ```

The script reads the key from the environment only — never hard-code it or
pass it as an argument.

## Usage

Run the helper from this skill's directory. In Claude Code, that directory is
`$CLAUDE_SKILL_DIR`. In Codex, use the absolute skill directory supplied with
this skill's metadata (typically `~/.codex/skills/nano-banana-generator`). Set
`SKILL_DIR` before running a command:

```bash
# Claude Code
SKILL_DIR="$CLAUDE_SKILL_DIR"

# Codex global installation (use the metadata path instead for a project skill)
SKILL_DIR="$HOME/.codex/skills/nano-banana-generator"
```

### Install the image converter once

```bash
bun "$SKILL_DIR/scripts/setup-converter.ts"
```

This installs a pinned, lockfile-verified Sharp dependency and the native modules
for the current platform. No ImageMagick, Python, or OS-specific conversion tool
is needed. Run setup again after moving an installation to a different platform.
In this repository, `bun install --frozen-lockfile` also provisions the dependency.

The helper checks the installed converter and JPEG/PNG/WebP codec support before
every raster Gemini request, even for JPEG destinations, so an unexpected API
format change cannot trigger a missing-dependency failure after a paid
generation. Missing or incompatible dependencies produce the setup command and
no API call. The generator never installs dependencies automatically. (`.svg`
outputs do not use Sharp.)

```bash
# Basic usage - defaults to Nano Banana 3
bun "$SKILL_DIR/scripts/generate.ts" "Art Deco logo for City Tycoon game"

# Native transparent RGBA PNG (defaults output to ./output.png when -o is omitted)
bun "$SKILL_DIR/scripts/generate.ts" "isolated minimalist golden skyscraper icon" --transparent --output ./icon.png

# Specify dimensions (mapped to the nearest supported aspect ratio and output size)
bun "$SKILL_DIR/scripts/generate.ts" "game title banner" --width 800 --height 200

# Editable layered SVG with live text and grouped vector paths
bun "$SKILL_DIR/scripts/generate.ts" "mid-century modern badge reading CITY TYCOON" --output ./badge.svg

# Direct upscale an existing image to 4K (or 2K / 8K) preserving composition and aspect ratio
bun "$SKILL_DIR/scripts/generate.ts" --upscale --input ./logo.png --width 4096 --output ./logo-4k.png

# Image-to-image editing
bun "$SKILL_DIR/scripts/generate.ts" "add flowers to grass" --input ./grass.png --output ./grass_flowers.png

# Use Nano Banana Pro for complex photorealistic or reasoning-heavy scenes
bun "$SKILL_DIR/scripts/generate.ts" "detailed architectural diorama" --model nano-banana-pro --width 2048 --height 2048
```

## Options

| Option | Short | Description |
|--------|-------|-------------|
| `--output <path>` | `-o` | Exact output path: `.jpg`/`.jpeg`, `.png`, `.webp`, or `.svg` (default: `./output.jpg`, or `./output.png` with `--transparent`) |
| `--input <path>` | `-i` | Input image for image-to-image editing, image-to-SVG conversion, or `--upscale` |
| `--width <px>` | `-w` | Desired image width; selects nearest aspect ratio and output size (default: 512, or 2048 with `--upscale`) |
| `--height <px>` | `-h` | Desired image height; selects nearest aspect ratio and output size (default: 512, or 2048 with `--upscale`) |
| `--model <name>` | `-m` | Model: `nano-banana-3` (default) or `nano-banana-pro` |
| `--transparent` | `-t` | Request native RGBA alpha transparency (`nano-banana-3` only; requires `.png` or `.webp`) |
| `--upscale` | `-u` | Direct upsampling of `--input` to `2K`, `4K`, or `8K` (`nano-banana-3` only; takes no text prompt) |
| `--style <desc>` | `-s` | Add style modifier to prompt |
| `--help` | | Show help |

## Models

| Model | ID | Best For |
|-------|-----|----------|
| Nano Banana 3 (default) | `gemini-nano-banana-3` | Graphic assets, icons, logos, crisp text, native alpha transparency, layered SVGs, direct upscaling, localized edits (1K–8K) |
| Nano Banana Pro | `gemini-3-pro-image` | Reasoning-heavy, dense multi-detail compositions and photorealistic scenes (1K–4K, opaque raster only) |

The helper uses Google's Interactions API (`POST /v1beta/interactions`), following
the current [image-generation guide](https://ai.google.dev/gemini-api/docs/image-generation).
Requests explicitly set `store: false` to disable interaction storage and remain
stateless; input images are still uploaded to Google for generation/editing.

The helper maps `--width` and `--height` to the nearest supported aspect ratio
(`1:8`, `1:4`, `9:16`, `2:3`, `3:4`, `4:5`, `1:1`, `5:4`, `4:3`, `3:2`, `16:9`,
`21:9`, `4:1`, `8:1`) and output size:

- **Nano Banana 3**: `1K` (<=1024), `2K` (<=2048), `4K` (<=4096), `8K` (>4096).
  Layered SVG requests cap at `2K`. Direct `--upscale` targets `2K`, `4K`, or `8K`
  and omits `aspect_ratio` so the source framing is preserved.
- **Nano Banana Pro**: `1K`, `2K`, and `4K` (dimensions >4096 cap at `4K`).

Generated dimensions can differ from the exact requested pixel values.

## Output format, transparency, SVG, and upscaling

The default is native JPEG saved at `./output.jpg`. The output extension controls
the on-disk encoding:

- **Raster (`.jpg`/`.jpeg`, `.png`, `.webp`)**: When the returned bytes already
  match the destination encoding, the helper writes the original bytes without
  recompression. Otherwise Sharp decodes and re-encodes locally; only after
  successful conversion and signature validation is the destination written.
  Paths are never automatically renamed, and unknown source formats fail rather
  than being mislabeled.
- **Native alpha transparency (`--transparent` / `-t`)**: Supported on
  `nano-banana-3` via `response_format.background: "transparent"` and
  `mime_type: "image/png"`. Defaults `--output` to `./output.png`. Supports
  `.png` (native RGBA bytes preserved) and `.webp` (converted with alpha
  preserved); rejects `.jpg`/`.jpeg` and `.svg` before calling Gemini.
- **Layered SVG (`.svg`)**: Supported on `nano-banana-3` via
  `generation_config.image_config.task: "svg_layering"`. Extracts the
  self-contained `image/svg+xml` output (with live `<text>` and `<g>` groups),
  validates the SVG markup, and writes it to the exact `.svg` path. Works for
  text-to-SVG and image-to-SVG (`--input`).
- **Direct upscaling (`--upscale` / `-u`)**: Supported on `nano-banana-3` via
  `generation_config.image_config.task: "upscale"`. Requires `--input`, takes no
  text prompt or `--style`, and upsamples to `2K` (default), `4K`, or `8K`.

## Examples

### Transparent App Icon
```bash
bun "$SKILL_DIR/scripts/generate.ts" \
  "Isolated minimalist isometric building icon, Art Deco style, gold (#d4af37) and navy (#0f1e3a)" \
  --transparent --width 1024 --height 1024 \
  --output ./public/icon.png
```

### Editable SVG Logo
```bash
bun "$SKILL_DIR/scripts/generate.ts" \
  "Art Deco emblem with stylized city skyline and bold geometric title 'CITY TYCOON', gold (#d4af37) and navy (#0f1e3a)" \
  --width 2048 --height 2048 \
  --output ./public/assets/logo.svg
```

### Title Banner
```bash
bun "$SKILL_DIR/scripts/generate.ts" \
  "Art Deco title banner with text 'CITY TYCOON' in bold geometric typeface, gold on navy" \
  --width 800 --height 200 \
  --output ./public/assets/title.png
```

### Upscale an Existing Asset to 4K
```bash
bun "$SKILL_DIR/scripts/generate.ts" \
  --upscale --input ./public/assets/title.png \
  --width 4096 \
  --output ./public/assets/title-4k.png
```

## Tips

- Be specific about colors using hex codes: `"gold (#d4af37)"` — Nano Banana 3 follows exact HEX brand colors and named font styles closely
- With `--transparent`, describe an isolated subject (e.g., `"isolated studio icon"`, `"product cutout"`) and avoid describing a backdrop or background color so edges stay clean
- Use `.svg` output when you want editable vector groups and live `<text>` rather than a flattened bitmap
- Use `--upscale` to take an approved 1K/2K draft up to 4K or 8K without changing composition
- Use `--model nano-banana-pro` when heavy reasoning over dense, photorealistic one-shot scenes matters more than transparency, SVG, or cost

## Validation

Follow the [validation runbook](references/runbook.md) for offline checks and
live coverage. The live section makes paid requests; run it only when live
validation is requested.
