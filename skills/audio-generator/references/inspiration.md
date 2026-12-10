# Inspiration & Reference Search (`scripts/search.ts`)

Optional companion workflow for exploring sound palettes, harvesting concrete
foley vocabulary for ElevenLabs prompts, or downloading CC0 references to
audition and layer.

> **Not on the critical path:** Skip this guide whenever you already know the
> sound you want — go straight to `scripts/generate.ts` or `scripts/synth.ts`.

---

## When to Reach for Reference Search

- **Designing a full sound palette:** You are starting a game or app and need to
  decide which events deserve audio and what cohesive character they should share.
- **Unfamiliar or tricky foley:** Your first ElevenLabs take felt generic and
  you want real-world recording notes (material, action, surface, mic distance,
  realistic duration) to sharpen the prompt.
- **Hybrid layering or auditioning:** You want to play a few real-world
  references locally (`afplay`) to align on vibe, or layer a real CC0 recording
  under an ElevenLabs hit with `scripts/process.ts layer`.

---

## Sources & Optional Auth

| Source | Flag | API Key | Best For |
|--------|------|---------|----------|
| **SFXMint** | `--source sfxmint` *(default)* | None for search (`SFXMINT_API_KEY` for `--download`) | Instant keyless CC0 keyword search, event `--roles`, curated `--sets`, acoustic character (`attack_ms`, `tail_ms`, `centroid_hz`, audible duration), and browser audition URLs |
| **Freesound** | `--source freesound` | `FREESOUND_API_KEY` | Real-world foley recordings with detailed human recording descriptions, tags, and HQ preview downloads |
| **Both** | `--source all` | Optional | Queries SFXMint and adds Freesound automatically when `FREESOUND_API_KEY` is set |

Both optional keys are read from the environment only — never hard-code them or
pass them as CLI flags:
- **Freesound** (free key at [Freesound](https://freesound.org/apiv2/apply)):
  enables `--source freesound`, `--source all`, and Freesound preview downloads.
- **SFXMint** (optional free key at [SFXMint](https://sfxmint.com/key)): needed
  only for CLI `--download` (free tier: 3 sounds/day, 10/month); search,
  `--roles`, `--sets`, and browser auditioning via `Page:` URLs need no key.

```bash
export FREESOUND_API_KEY="your-freesound-token"
export SFXMINT_API_KEY="your-sfxmint-key"   # only if downloading SFXMint files via CLI

# Or inject from 1Password without exporting to shell history:
FREESOUND_API_KEY="op://<vault>/<item>/credential" \
  op run -- bun "$SKILL_DIR/scripts/search.ts" "heavy oak door" --source all
```

---

## CLI Reference (`scripts/search.ts`)

```bash
# Keyword search (SFXMint, zero API key)
bun "$SKILL_DIR/scripts/search.ts" "wooden door knock" --limit 5

# Search both SFXMint + Freesound (skips Freesound cleanly if key unset)
bun "$SKILL_DIR/scripts/search.ts" "heavy iron latch" --source all --cc0 --max-duration 3

# Browse SFXMint event roles and curated sound sets
bun "$SKILL_DIR/scripts/search.ts" --roles
bun "$SKILL_DIR/scripts/search.ts" --roles click
bun "$SKILL_DIR/scripts/search.ts" --sets
bun "$SKILL_DIR/scripts/search.ts" --sets ui-crisp

# Download a CC0 reference to audition or layer
bun "$SKILL_DIR/scripts/search.ts" --download sfxmint:impact-sword-03 --trimmed -o /tmp/ref-sword.wav
afplay /tmp/ref-sword.wav
```

### Options

| Option | Short | Description |
|--------|-------|-------------|
| `--source <name>` | `-s` | `sfxmint` (default), `freesound`, or `all` |
| `--limit <n>` | `-l` | Max results per source (`1`–`25`, default `5`) |
| `--cc0` | | Restrict search to CC0-licensed clips (SFXMint is always CC0) |
| `--max-duration <sec>` | | Filter to clips `<=` duration in seconds |
| `--loop` | | Prefer loopable sounds (SFXMint) or `loop`-tagged clips (Freesound) |
| `--roles [role]` | | List SFXMint event roles, or inspect a single role with alternates |
| `--sets [set]` | | List SFXMint curated sound sets, or inspect one set's role manifest |
| `--download <ref>` | | Download by ref (`sfxmint:<slug>` or `freesound:<id>`) |
| `--output <path>` | `-o` | Output file path for `--download` (SFXMint: `.wav`/`.mp3`/`.ogg`; Freesound previews: `.mp3`/`.ogg`) |
| `--trimmed` | | Prefer SFXMint's silence-trimmed audio URL when downloading |
| `--allow-non-cc0` | | Permit downloading a non-CC0 Freesound preview strictly for local audition/inspiration |
| `--json` | | Emit structured JSON output |

---

## Workflow 1: Harvesting Better ElevenLabs Prompts

When a prompt like `"mechanical switch"` produces generic takes:

1. **Search for real recordings & acoustic metadata:**
   ```bash
   bun "$SKILL_DIR/scripts/search.ts" "heavy toggle switch" --source all --limit 5
   ```
2. **Extract the physical cues** from descriptions, tags, and acoustics:
   - **Material & mechanism:** `"spring-loaded brass toggle"`, `"bakelite housing"`, `"snapping detent"`
   - **Acoustics & decay:** `audible 0.18s`, `bright, punchy, tight`, `dry close-mic`
   - **Target length:** Match `--duration` to the audible duration (e.g. `0.6`–`1.0s` + `--trim`) instead of guessing `3s`.
3. **Feed those concrete cues into ElevenLabs (`generate.ts`):**
   ```bash
   bun "$SKILL_DIR/scripts/generate.ts" \
     "heavy spring-loaded metal toggle switch snapping firmly into place, bakelite click, close-miked dry studio foley" \
     --duration 0.8 --influence 0.6 --variations 3 --trim --normalize -o ./assets/switch.wav
   ```

---

## Workflow 2: Sound Palette Discovery (for a Project or Game)

When asked to design a cohesive set of SFX for an app or game:

1. **Audit the codebase for sound-worthy moments** — list the discrete interactions,
   state transitions, impacts, and ambiences (e.g., `hover`, `click`, `confirm`,
   `error`, `sword_hit`, `footstep_stone`, `rain_bed`).
2. **Browse curated sets/roles for taxonomy & timing inspiration:**
   ```bash
   bun "$SKILL_DIR/scripts/search.ts" --sets
   bun "$SKILL_DIR/scripts/search.ts" --sets ui-crisp
   ```
   Use these to check what roles belong together and how tight/spacious the
   durations and character are (`crisp` vs `soft` vs `spacious`).
3. **Lock in one shared `--style` palette** before generating anything — e.g.:
   - `--style "close-miked dry wooden and brass tactile foley, warm, no reverb"`
   - `--style "crisp minimalist glass and soft click UI, dry studio"`
4. **Generate the cohesive set in ElevenLabs** (using `generate.ts` with that
   shared `--style`, `--trim`, `--normalize`, and `synth.ts` for ultra-tight UI
   ticks or sub-bass layers).

---

## License Hygiene

- **Inspiration only:** Reading metadata/descriptions from any result — or
  downloading a temporary preview to `/tmp` with `--allow-non-cc0` just to listen
  before writing your own original ElevenLabs prompt — does not copy audio into
  your project.
- **Bundling or layering into project assets:** Only use **CC0** files
  (SFXMint is always CC0; pass `--cc0` for Freesound). `scripts/search.ts --download`
  blocks non-CC0 Freesound clips by default to prevent accidental license drift.
