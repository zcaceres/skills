# nano-banana-generator

Claude Code and Codex skill that generates and edits graphic assets — logos,
icons, illustrations, UI elements, transparent cutouts, and editable layered
SVGs — using Google's Nano Banana 3 (Gemini image generation API) via a bundled
`bun` helper.

It defaults to Google's **`gemini-nano-banana-3`** (Nano Banana 3), which brings
native RGBA alpha transparency (`--transparent`), editable layered SVG output
(`.svg`), direct 2K/4K/8K upscaling (`--upscale`), precise brand/HEX color and
typography control, and 1K–8K resolutions at roughly a quarter the cost of Pro.
Google's **`gemini-3-pro-image`** (Nano Banana Pro, `--model nano-banana-pro`)
remains available for reasoning-heavy, photorealistic one-shot scenes (1K–4K,
opaque raster only).

Requests use Google's Interactions API (`POST /v1beta/interactions`, as in
Google's [image-generation guide](https://ai.google.dev/gemini-api/docs/image-generation))
with native aspect-ratio, output-size, background, and task settings. Each
request sets `store: false` to disable interaction storage and keep the helper
stateless.

Native JPEG is saved unchanged at `./output.jpg` by default (or `./output.png`
when `--transparent` is passed without `--output`). An explicit output extension
selects the saved encoding: `.png` and `.webp` convert returned raster bytes
locally with Sharp when needed while preserving matching native bytes without
recompression; `.svg` requests Nano Banana 3's `svg_layering` task and saves the
validated `image/svg+xml` document. The helper validates image signatures and
never automatically changes your output path.

See [SKILL.md](./SKILL.md) for usage, the full option table, and prompt tips.
See the [validation runbook](./references/runbook.md) for offline checks and the
live smoke test matrix.

## Install

```sh
npx skills add zcaceres/skills -s nano-banana-generator
```

Add `-g` for global install, or `-a <agent>` to target a specific agent.
For Codex, invoke it with `$nano-banana-generator`.

After installing the skill, provision its image converter once:

```sh
bun "$SKILL_DIR/scripts/setup-converter.ts"
```

Set `SKILL_DIR` to the installed skill's directory (see [SKILL.md](./SKILL.md)).
Setup uses Bun to install pinned, lockfile-verified Sharp dependencies for the
current platform; it does not require ImageMagick, Python, or macOS tools.
For an offline install with the packages already cached, append `--offline`.
In this repository, `bun install --frozen-lockfile` also provisions Sharp.

The generator checks converter availability and codec support before each paid
raster API call. Missing dependencies fail with setup instructions, without
calling Gemini or silently downloading packages. The distributed skill does not
ship the build machine's platform-specific `node_modules`.

## Requirements

- `bun` on `$PATH` (used to run `scripts/generate.ts`)
- Sharp, provisioned by the setup command above (required for `.jpg`/`.png`/`.webp` outputs)
- `GEMINI_API_KEY` environment variable — get a key at
  [Google AI Studio](https://aistudio.google.com/). The key is read
  from the environment at runtime; nothing is stored on disk.
