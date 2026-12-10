# Sound Design Recipe Cookbook

Declarative JSON recipes for `scripts/synth.ts --recipe <file.json | ->`.
Pipe any recipe directly via stdin (`--recipe -`) or save it to a `.json` file
to iterate on parameters.

## Recipe Schema

### Top-Level Fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `name` / `description` | `string` | — | Optional metadata |
| `sampleRate` | `number` | `44100` | Sample rate in Hz (`8000`–`192000`) |
| `channels` | `1 \| 2` | `1` (`2` if any layer sets `pan`) | Mono or stereo output |
| `loop` | `boolean` | `false` | Equal-power overlap crossfade for seamless looping |
| `loopCrossfade` | `number` | `min(0.5, 0.25 * duration)` | Crossfade window in seconds when `loop: true` |
| `normalize` | `boolean \| number` | `-1` | Peak normalization target in dBFS, or `false` to disable |
| `seed` | `number` | `1` | Deterministic PRNG seed for noise and variations |
| `variationAmount` | `number` | `0` | Seeded micro-variation spread (`0`–`1`) |
| `layers` | `LayerSpec[]` | **required** | Non-empty array of layers summed together |

### `LayerSpec` Fields

| Field | Type | Description |
|-------|------|-------------|
| `type` | `"sine" \| "triangle" \| "square" \| "sawtooth" \| "white" \| "pink" \| "brown"` | **Required.** Oscillator waveform or noise color |
| `duration` | `number` | **Required.** Layer length in seconds (`(0, 60]`) |
| `offset` | `number` | Start offset in seconds (default `0`) |
| `freq` | `number \| { start, end, curve?: "exp" \| "linear" }` | **Required** for pitched waveforms; fixed Hz or sweep (`1`–`24000`) |
| `duty` | `number` | Pulse width `0.05`–`0.95` for `"square"` (default `0.5`) |
| `gain` / `gainDb` | `number` | Linear gain (default `1.0`) or dB gain (`gainDb` overrides `gain`) |
| `pan` | `number` | Stereo pan `-1` (left) to `+1` (right), default `0` |
| `envelope` | `{ attack?, decay?, sustain?, release?, curve?: "exp" \| "linear" }` | Amplitude ADSR envelope (times in seconds, `sustain` `0`–`1`) |
| `fm` | `{ ratio? \| freq?, index, indexEnd?, waveform? }` | Phase/FM modulation (`indexEnd` decays modulation over duration) |
| `filter` | `{ type: "lowpass" \| "highpass" \| "bandpass" \| "notch", freq, q? }` | Biquad filter (`freq` accepts fixed Hz or sweep; `q` default `0.707`) |
| `vibrato` | `{ rate, depthSemitones }` | Pitch LFO in Hz and semitone depth |
| `tremolo` | `{ rate, depth }` | Amplitude LFO (`rate` in Hz, `depth` `0`–`1`) |
| `drive` | `number` | Soft-clip saturation (`> 1`, e.g. `1.8`–`2.5` for punch) |
| `bitcrush` | `{ bits?: 1..16, hold?: >= 1 }` | Bit-depth quantization and sample-and-hold decimation |

---

## Core Design Principles

1. **Three-part anatomy for physical sounds:**
   - **Transient (5–35ms):** Filtered white/pink noise burst gives tactile definition ("snap", "click", "scrape").
   - **Body (40–300ms):** Fast pitch-dropped sine/triangle or FM tone gives weight and material character.
   - **Tail (100ms–1.5s):** Low-passed noise decay, ringing overtones, or sub rumble sells the size and space.
2. **Material cues via FM ratios:**
   - **Clean / harmonic** (bells, chimes, UI): integer ratios (`2.0`, `3.0`) with low decaying `index` (`0.6 -> 0.05`).
   - **Wood / hollow**: ratios near `2.1`–`2.6` with short decay (`50–90ms`) and resonant bandpass filter (`q: 3–5`).
   - **Metal / clang / glass**: inharmonic ratios (`1.414`, `2.756`, `3.14`, `5.43`) with high initial `index` (`4–8`) decaying down to `0.2–0.5`.
3. **Noise color choice:**
   - `white`: bright sizzle, snaps, sparks, glass crackle, high-hat hiss.
   - `pink`: natural wind, whooshes, footsteps, cloth rustle, water, rain.
   - `brown`: distant thunder, engines, earthquakes, muffled sub-rumble, ocean surf.

---

## Recipes

### 1. Wooden Knock / Door Tap
```json
{
  "name": "wood-knock",
  "normalize": -2,
  "layers": [
    {
      "name": "knuckle-tap",
      "type": "pink",
      "duration": 0.022,
      "gain": 0.75,
      "filter": { "type": "bandpass", "freq": 1500, "q": 3.0 },
      "envelope": { "attack": 0.0005, "decay": 0.016, "sustain": 0, "release": 0.005 }
    },
    {
      "name": "wood-resonance",
      "type": "sine",
      "duration": 0.085,
      "freq": { "start": 540, "end": 270, "curve": "exp" },
      "gain": 1.0,
      "fm": { "ratio": 2.15, "index": 1.5, "indexEnd": 0.05 },
      "envelope": { "attack": 0.001, "decay": 0.055, "sustain": 0, "release": 0.025 }
    }
  ]
}
```

### 2. Footstep (Gravel / Dirt)
Use `--variations 5 --variation-amount 0.3` to generate a full natural walk cycle.
```json
{
  "name": "footstep-gravel",
  "normalize": -3,
  "layers": [
    {
      "name": "heel-thud",
      "type": "sine",
      "duration": 0.08,
      "freq": { "start": 135, "end": 55, "curve": "exp" },
      "gain": 0.7,
      "envelope": { "attack": 0.002, "decay": 0.06, "sustain": 0, "release": 0.018 }
    },
    {
      "name": "gravel-crunch-1",
      "type": "pink",
      "offset": 0.004,
      "duration": 0.095,
      "gain": 0.85,
      "filter": { "type": "bandpass", "freq": { "start": 2400, "end": 950, "curve": "exp" }, "q": 1.2 },
      "envelope": { "attack": 0.008, "decay": 0.06, "sustain": 0.1, "release": 0.025 }
    },
    {
      "name": "grit-scatter",
      "type": "white",
      "offset": 0.03,
      "duration": 0.08,
      "gain": 0.35,
      "filter": { "type": "highpass", "freq": 3200, "q": 0.9 },
      "envelope": { "attack": 0.01, "decay": 0.05, "sustain": 0, "release": 0.02 }
    }
  ]
}
```

### 3. Glass Clink / Crystal Chime
```json
{
  "name": "glass-clink",
  "channels": 2,
  "normalize": -2,
  "layers": [
    {
      "name": "clink-transient",
      "type": "white",
      "duration": 0.014,
      "gain": 0.4,
      "filter": { "type": "highpass", "freq": 5500, "q": 1.2 },
      "envelope": { "attack": 0.0005, "decay": 0.01, "sustain": 0, "release": 0.003 }
    },
    {
      "name": "primary-ring",
      "type": "sine",
      "duration": 0.85,
      "freq": 2180,
      "pan": -0.15,
      "gain": 0.85,
      "fm": { "ratio": 2.756, "index": 1.8, "indexEnd": 0.02 },
      "envelope": { "attack": 0.001, "decay": 0.6, "sustain": 0.02, "release": 0.22 }
    },
    {
      "name": "high-partial",
      "type": "sine",
      "duration": 0.55,
      "freq": 4120,
      "pan": 0.2,
      "gain": 0.4,
      "envelope": { "attack": 0.001, "decay": 0.4, "sustain": 0, "release": 0.14 }
    }
  ]
}
```

### 4. Mechanical Switch / Toggle (Two-Stage Click-Clack)
```json
{
  "name": "mech-switch",
  "normalize": -2,
  "layers": [
    {
      "name": "press-snap",
      "type": "white",
      "offset": 0,
      "duration": 0.01,
      "gain": 0.8,
      "filter": { "type": "bandpass", "freq": 3600, "q": 2.2 },
      "envelope": { "attack": 0.0004, "decay": 0.008, "sustain": 0, "release": 0.002 }
    },
    {
      "name": "housing-thock",
      "type": "sine",
      "offset": 0.002,
      "duration": 0.03,
      "freq": { "start": 620, "end": 180, "curve": "exp" },
      "gain": 0.9,
      "envelope": { "attack": 0.001, "decay": 0.022, "sustain": 0, "release": 0.006 }
    },
    {
      "name": "release-tick",
      "type": "white",
      "offset": 0.055,
      "duration": 0.012,
      "gain": 0.45,
      "filter": { "type": "bandpass", "freq": 4800, "q": 2.5 },
      "envelope": { "attack": 0.0005, "decay": 0.009, "sustain": 0, "release": 0.002 }
    }
  ]
}
```

### 5. Sci-Fi Pneumatic Door / Servo Slide
```json
{
  "name": "pneumatic-door",
  "normalize": -2,
  "layers": [
    {
      "name": "latch-click",
      "type": "sine",
      "offset": 0,
      "duration": 0.06,
      "freq": { "start": 880, "end": 220, "curve": "exp" },
      "gain": 0.7,
      "fm": { "ratio": 3.1, "index": 3.0, "indexEnd": 0.2 },
      "envelope": { "attack": 0.001, "decay": 0.04, "sustain": 0, "release": 0.015 }
    },
    {
      "name": "air-hiss",
      "type": "pink",
      "offset": 0.02,
      "duration": 0.62,
      "gain": 0.65,
      "filter": { "type": "bandpass", "freq": { "start": 3200, "end": 900, "curve": "exp" }, "q": 1.6 },
      "envelope": { "attack": 0.04, "decay": 0.3, "sustain": 0.3, "release": 0.2 }
    },
    {
      "name": "servo-hum",
      "type": "sawtooth",
      "offset": 0.04,
      "duration": 0.56,
      "freq": { "start": 110, "end": 165, "curve": "linear" },
      "gain": 0.45,
      "filter": { "type": "lowpass", "freq": 480, "q": 1.8 },
      "envelope": { "attack": 0.06, "decay": 0.2, "sustain": 0.6, "release": 0.14 }
    },
    {
      "name": "end-thud",
      "type": "sine",
      "offset": 0.56,
      "duration": 0.14,
      "freq": { "start": 140, "end": 48, "curve": "exp" },
      "gain": 0.85,
      "drive": 1.6,
      "envelope": { "attack": 0.002, "decay": 0.09, "sustain": 0, "release": 0.04 }
    }
  ]
}
```

### 6. Retro 8-Bit Powerup / Level-Up
```json
{
  "name": "retro-powerup",
  "normalize": -3,
  "layers": [
    {
      "name": "arp-1",
      "type": "square",
      "duty": 0.25,
      "offset": 0,
      "duration": 0.075,
      "freq": 523.25,
      "bitcrush": { "bits": 6, "hold": 2 },
      "envelope": { "attack": 0.002, "decay": 0.04, "sustain": 0.6, "release": 0.02 }
    },
    {
      "name": "arp-2",
      "type": "square",
      "duty": 0.25,
      "offset": 0.07,
      "duration": 0.075,
      "freq": 659.25,
      "bitcrush": { "bits": 6, "hold": 2 },
      "envelope": { "attack": 0.002, "decay": 0.04, "sustain": 0.6, "release": 0.02 }
    },
    {
      "name": "arp-3",
      "type": "square",
      "duty": 0.25,
      "offset": 0.14,
      "duration": 0.075,
      "freq": 783.99,
      "bitcrush": { "bits": 6, "hold": 2 },
      "envelope": { "attack": 0.002, "decay": 0.04, "sustain": 0.6, "release": 0.02 }
    },
    {
      "name": "arp-4",
      "type": "square",
      "duty": 0.25,
      "offset": 0.21,
      "duration": 0.24,
      "freq": 1046.5,
      "vibrato": { "rate": 14, "depthSemitones": 0.35 },
      "bitcrush": { "bits": 6, "hold": 2 },
      "envelope": { "attack": 0.002, "decay": 0.15, "sustain": 0.25, "release": 0.07 }
    }
  ]
}
```

### 7. Seamless Rain Loop (Stereo)
```json
{
  "name": "rain-loop",
  "channels": 2,
  "loop": true,
  "loopCrossfade": 0.8,
  "normalize": -9,
  "layers": [
    {
      "name": "steady-sheet-left",
      "type": "pink",
      "duration": 5.0,
      "pan": -0.45,
      "gain": 0.6,
      "filter": { "type": "bandpass", "freq": 2200, "q": 0.6 },
      "tremolo": { "rate": 0.4, "depth": 0.12 },
      "envelope": { "attack": 0.05, "decay": 0.05, "sustain": 1, "release": 0.05 }
    },
    {
      "name": "steady-sheet-right",
      "type": "pink",
      "duration": 5.0,
      "pan": 0.45,
      "gain": 0.58,
      "filter": { "type": "bandpass", "freq": 2600, "q": 0.6 },
      "tremolo": { "rate": 0.33, "depth": 0.12 },
      "envelope": { "attack": 0.05, "decay": 0.05, "sustain": 1, "release": 0.05 }
    },
    {
      "name": "distant-rumble",
      "type": "brown",
      "duration": 5.0,
      "pan": 0,
      "gain": 0.45,
      "filter": { "type": "lowpass", "freq": 320, "q": 0.7 },
      "envelope": { "attack": 0.05, "decay": 0.05, "sustain": 1, "release": 0.05 }
    }
  ]
}
```

### 8. Cinematic Tension Riser / Swell
```json
{
  "name": "tension-riser",
  "channels": 2,
  "normalize": -1.5,
  "layers": [
    {
      "name": "sub-swell",
      "type": "sawtooth",
      "duration": 2.4,
      "freq": { "start": 55, "end": 165, "curve": "exp" },
      "gain": 0.85,
      "drive": 1.8,
      "filter": { "type": "lowpass", "freq": { "start": 180, "end": 2600, "curve": "exp" }, "q": 2.2 },
      "envelope": { "attack": 1.9, "decay": 0.4, "sustain": 0.8, "release": 0.12, "curve": "linear" }
    },
    {
      "name": "air-sweep",
      "type": "pink",
      "duration": 2.4,
      "gain": 0.7,
      "filter": { "type": "bandpass", "freq": { "start": 400, "end": 6500, "curve": "exp" }, "q": 1.8 },
      "envelope": { "attack": 1.8, "decay": 0.45, "sustain": 0.8, "release": 0.15, "curve": "linear" }
    }
  ]
}
```
