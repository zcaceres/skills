---
name: audio-generator
description: Design and generate high-fidelity sound effects and audio assets using ElevenLabs Sound Effects API, local procedural synthesis, and FFmpeg post-processing. Use for foley, impacts, ambiences, transitions, UI clicks, chimes, and retro/sci-fi SFX.
---

# Audio Generator

Design, generate, layer, and polish sound effects and audio assets.

Supports two generation modes plus FFmpeg post-processing:
- **ElevenLabs Sound Effects (`scripts/generate.ts`)** — high-fidelity neural foley, impacts, ambiences, voices/creatures, and soundscapes (`ELEVENLABS_API_KEY`).
- **Procedural Synthesis (`scripts/synth.ts`)** — instant, zero-API-key local synthesis for UI clicks, chimes, retro/sci-fi tones, and prototyping.
- **FFmpeg Post-Processing (`scripts/process.ts`)** — inspect for dead air/clipping, trim silence, normalize levels, pitch/EQ transform, convert formats, and layer multiple tracks into composite SFX.

**Invocation:** `$audio-generator` in Codex, or invoke by name in Claude Code /
Gemini CLI / Antigravity.

## Setup

### ElevenLabs (for high-fidelity AI SFX)

1. Create an API key at [ElevenLabs](https://elevenlabs.io/).
2. Export it in your shell (or inject via 1Password `op run`):
   ```bash
   export ELEVENLABS_API_KEY="your-api-key"

   # Or inject from 1Password without exporting to shell history:
   ELEVENLABS_API_KEY="op://<vault>/<item>/credential" \
     op run -- bun "$SKILL_DIR/scripts/generate.ts" "..." -o ./out.wav
   ```

The script reads `ELEVENLABS_API_KEY` from the environment only — never
hard-code it or pass it as a CLI flag.

### Requirements

- `bun` on `$PATH` (required)
- `ffmpeg` and `ffprobe` on `$PATH` (recommended — required for `.wav`/`.ogg`/`.opus`/`.m4a`/`.flac`
  transcoding, `--trim`, `--normalize`, and `scripts/process.ts`; install via `brew install ffmpeg` on macOS)

Set `SKILL_DIR` to this skill's directory before running commands:

```bash
# Claude Code
SKILL_DIR="$CLAUDE_SKILL_DIR"

# Codex global installation (use the skill metadata path for a project install)
SKILL_DIR="$HOME/.codex/skills/audio-generator"
```

## Workflow

1. **Pick the right generator**
   - Use **`scripts/generate.ts`** (ElevenLabs) for realistic foley, weapons, footsteps, environments, creatures, mechanical textures, and rich ambiences.
   - Use **`scripts/synth.ts`** (offline DSP) when you want zero-cost instant iteration, crisp UI clicks/pops/chimes, retro 8-bit SFX, or exact pitched tones.
2. **Generate takes**
   - Pass `--variations 2` or `--variations 3` to audition multiple takes (AI SFX often improves dramatically across takes).
   - For short snappy SFX (hits, footsteps, UI), pass `--trim --normalize` on `generate.ts` to automatically strip leading dead air and level peaks.
3. **Inspect & polish**
   - Run `process.ts inspect <file>` to check duration, peak/mean dB, clipping, and leading silence.
   - Combine elements with `process.ts layer` (e.g. a realistic foley impact + subtle metallic ring or sub-bass punch) and export target formats with `process.ts convert`.
4. **Audition locally (when interactive)**
   - macOS: `afplay ./output.wav`
   - Linux: `paplay ./output.wav` or `ffplay -nodisp -autoexit ./output.wav`

---

## Mode 1: ElevenLabs AI Generation (`generate.ts`)

Calls `POST https://api.elevenlabs.io/v1/sound-generation` using
`eleven_text_to_sound_v3` by default. Validates arguments, output extension, and
local `ffmpeg` availability *before* spending any API credits.

```bash
# Realistic foley impact, trimmed and peak-normalized to WAV
bun "$SKILL_DIR/scripts/generate.ts" \
  "heavy steel broadsword clashing against a metal shield, close crisp foley, dry room" \
  --duration 1.5 --trim --normalize -o ./assets/sword-clash.wav

# Seamless ambient loop exported to Ogg
bun "$SKILL_DIR/scripts/generate.ts" \
  "gentle rain falling steadily on a wooden cabin roof, distant soft breeze" \
  --duration 8 --loop -o ./assets/rain-loop.ogg

# Three takes of a wooden door knock to audition
bun "$SKILL_DIR/scripts/generate.ts" \
  "two crisp knocks on a heavy hollow oak door, close mic, no reverb" \
  --duration 1.2 --influence 0.5 --variations 3 --trim -o ./assets/door-knock.wav
```

### `generate.ts` Options

| Option | Short | Description |
|--------|-------|-------------|
| `--output <path>` | `-o` | Output file path (default `./output.mp3`); `.mp3`, `.wav`, `.ogg`, `.opus`, `.m4a`, `.flac` |
| `--duration <sec>` | `-d` | Target length `0.5`–`30` seconds (omit to let the model auto-pick) |
| `--influence <0-1>` | `-i` | Prompt adherence `0`–`1` (default API `0.3`; raise to `0.5`–`0.8` for tighter prompt control) |
| `--loop` | | Generate a seamlessly looping clip (great for ambiences and beds) |
| `--model <name>` | `-m` | `v3` (default, `eleven_text_to_sound_v3`) or `v2` (`eleven_text_to_sound_v2`) |
| `--style <desc>` | `-s` | Style modifier appended to prompt (e.g. `"retro arcade"`, `"cinematic dark fantasy"`) |
| `--variations <n>` | `-n` | Generate `1`–`10` independent takes (`<name>-1.<ext>` .. `<name>-N.<ext>`) |
| `--api-format <fmt>` | | ElevenLabs `output_format` (default `mp3_44100_128`, works on all plans; higher tiers support `mp3_44100_192`, `wav_44100`, `opus_48000_128`) |
| `--trim` | | Strip leading and trailing dead air locally via `ffmpeg` |
| `--trim-threshold <dB>` | | Silence threshold for `--trim` (default `-45`) |
| `--normalize [dB]` | | Peak-normalize locally via `ffmpeg` (default `-1` dBFS) |

When the output extension matches `--api-format` (e.g. default `mp3_44100_128`
saved to `.mp3`) and neither `--trim` nor `--normalize` is used, the raw API
bytes are saved directly without recompression.

### Prompting Tips for ElevenLabs SFX

- **Describe the physical source + action + surface:** `"heavy leather boot crunching once on loose wet gravel"` beats `"footstep"`.
- **Specify mic distance and acoustics:** `"close-miked, dry studio foley, no reverb"` produces much cleaner reusable game/app SFX than booming cinematic rooms (you can add reverb/echo later).
- **Avoid unintended music or speech:** keep prompts concrete and physical; raise `--influence` to `0.5`–`0.7` if the model drifts or adds extra flourishes.
- **Keep short SFX tight:** explicitly set `--duration 0.8` to `2.0` for one-shot hits/clicks, and pass `--trim` so the transient starts cleanly at `0ms`.

---

## Mode 2: Local Procedural Synthesis (`synth.ts`, No API Key)

Zero-dependency TypeScript DSP synthesizer with 13 built-in presets (`click`,
`pop`, `confirm`, `error`, `notification`, `whoosh`, `impact`, `metallic`,
`laser`, `coin`, `jump`, `explosion`, `ambience`) and declarative multi-layer
JSON recipes. Best for crisp UI sounds, retro/sci-fi SFX, sub-bass layers, and
zero-cost prototyping.

```bash
# List presets
bun "$SKILL_DIR/scripts/synth.ts" --list-presets

# Synthesize a UI click or 3 seeded variations of a punchy sub impact
bun "$SKILL_DIR/scripts/synth.ts" click -o ./assets/click.wav
bun "$SKILL_DIR/scripts/synth.ts" impact --pitch -4 --variations 3 -o ./assets/sub-hit.wav

# Dump any preset as JSON to inspect/customize, or pipe a custom recipe via stdin
bun "$SKILL_DIR/scripts/synth.ts" metallic --dump-recipe > clang.json
bun "$SKILL_DIR/scripts/synth.ts" --recipe clang.json -o ./assets/clang.wav
```

See [references/recipes.md](references/recipes.md) for the JSON recipe schema
and sound-design cookbook (wood knock, footsteps, glass clink, mechanical
switch, pneumatic door, 8-bit powerup, rain loop, tension riser).

---

## Post-Processing & Layering (`process.ts`)

`scripts/process.ts` wraps `ffmpeg` and `ffprobe` for inspecting and refining
audio from either generator (or external recordings):

```bash
# Inspect technical specs, peak/mean dB, leading silence, and warnings
bun "$SKILL_DIR/scripts/process.ts" inspect ./assets/sword-clash.wav

# Trim leading/trailing dead air
bun "$SKILL_DIR/scripts/process.ts" trim ./raw.wav -o ./clean.wav --threshold -45

# Peak-normalize to -1 dBFS (one-shot SFX) or loudness-normalize to -16 LUFS (ambience beds)
bun "$SKILL_DIR/scripts/process.ts" normalize ./clean.wav -o ./norm.wav --mode peak --target -1
bun "$SKILL_DIR/scripts/process.ts" normalize ./bed.wav -o ./bed-norm.wav --mode loudnorm --target -16

# Layer multiple sounds with millisecond offsets (@ms) and gain (:dB)
bun "$SKILL_DIR/scripts/process.ts" layer \
  ./sword-clash.wav \
  ./sub-hit.wav:-4dB \
  ./whoosh.wav@10ms:-8dB \
  -o ./heavy-sword-hit.wav

# Pitch-shift, filter, fade, or add slapback echo
bun "$SKILL_DIR/scripts/process.ts" transform ./sword-clash.wav -o ./giant-sword.wav \
  --pitch -5 --lowpass 4500 --echo 55:0.25

# Convert format / sample rate / mono
bun "$SKILL_DIR/scripts/process.ts" convert ./heavy-sword-hit.wav -o ./heavy-sword-hit.ogg --channels 1
```

---

## Optional: Inspiration & Reference Search (`search.ts`)

**Skip by default** when the desired sound is already clear — go straight to
`generate.ts` or `synth.ts`. Use `scripts/search.ts` only when exploring a full
sound palette, stuck on physical foley wording/timing for an ElevenLabs prompt,
or wanting a CC0 reference to audition or layer via `process.ts layer`:

```bash
# Zero-API-key CC0 search (SFXMint); add `--source all` when FREESOUND_API_KEY is set
bun "$SKILL_DIR/scripts/search.ts" "heavy iron latch" --limit 5
bun "$SKILL_DIR/scripts/search.ts" --sets
```

See [references/inspiration.md](references/inspiration.md) for full options,
Freesound foley prompt-harvesting, palette discovery, and CC0 download rules.
