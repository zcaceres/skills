# audio-generator

Skill for designing, generating, layering, and post-processing sound effects
and audio assets.

Includes:
- **ElevenLabs Sound Effects CLI (`scripts/generate.ts`)** — high-fidelity
  text-to-SFX generation via `POST /v1/sound-generation` (`eleven_text_to_sound_v3`),
  with seamless `--loop`, `--variations`, `--style`, preflight validation before
  paid calls, and optional local `--trim` / `--normalize` / format conversion.
- **Procedural Synthesizer (`scripts/synth.ts`)** — zero-API-key, zero-dependency
  TypeScript DSP engine with 13 built-in presets and declarative multi-layer JSON
  recipes for UI clicks, chimes, retro/sci-fi SFX, sub-bass layers, and offline
  prototyping.
- **FFmpeg Post-Processor (`scripts/process.ts`)** — inspect audio quality
  (peak/mean dB, clipping, leading silence), trim dead air, peak/LUFS normalize,
  pitch/EQ/echo transform, convert formats (`.wav`, `.ogg`, `.opus`, `.mp3`,
  `.m4a`, `.flac`), and layer multiple tracks with millisecond offsets and
  per-track gain.
- **Sound Design Cookbook (`references/recipes.md`)** — ready-to-adapt JSON
  recipes for procedural synthesis.
- **Optional Reference Search (`scripts/search.ts`, `references/inspiration.md`)**
  — zero-API-key SFXMint CC0 search/roles/sets plus optional Freesound foley
  lookup (`FREESOUND_API_KEY`) for prompt inspiration, palette discovery, and
  CC0 reference downloads.

See [SKILL.md](./SKILL.md) for full CLI options, prompting tips, and workflow.

## Install

```sh
npx skills add zcaceres/skills -s audio-generator
```

Add `-g` for global install, or `-a <agent>` to target a specific agent.
For Codex, invoke it with `$audio-generator`.

## Requirements

- `bun` on `$PATH` (required)
- `ELEVENLABS_API_KEY` environment variable (required for `scripts/generate.ts`;
  not needed for offline `scripts/synth.ts`)
- `ffmpeg` and `ffprobe` on `$PATH` (required for `scripts/process.ts`,
  `--trim`/`--normalize`, and transcoding between audio formats; install via
  `brew install ffmpeg` on macOS)

## Quick Examples

```sh
# Generate realistic foley via ElevenLabs, trimmed and normalized to WAV
export ELEVENLABS_API_KEY="your-key"
bun "$SKILL_DIR/scripts/generate.ts" \
  "heavy broadsword clashing against a steel shield, close dry foley" \
  --duration 1.5 --trim --normalize -o ./sword-clash.wav

# Generate offline UI SFX with zero API keys
bun "$SKILL_DIR/scripts/synth.ts" click -o ./click.wav

# Inspect and layer tracks
bun "$SKILL_DIR/scripts/process.ts" inspect ./sword-clash.wav
bun "$SKILL_DIR/scripts/process.ts" layer ./sword-clash.wav ./sub.wav:-4dB -o ./composite.ogg
```
