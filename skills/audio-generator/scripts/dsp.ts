export type Waveform =
  | "sine"
  | "triangle"
  | "square"
  | "sawtooth"
  | "white"
  | "pink"
  | "brown";

export type SweepCurve = "exp" | "linear";

export interface SweepSpec {
  start: number;
  end: number;
  curve?: SweepCurve;
}

export type NumericParam = number | SweepSpec;

export interface EnvelopeSpec {
  /** Attack time in seconds (default: 0.005). */
  attack?: number;
  /** Decay time in seconds (default: 0.05). */
  decay?: number;
  /** Sustain level 0..1 (default: 0.0). */
  sustain?: number;
  /** Release time in seconds at end of layer (default: 0.05). */
  release?: number;
  /** Decay/release curve shape (default: "exp"). */
  curve?: SweepCurve;
}

export interface FmSpec {
  /** Modulator frequency ratio relative to carrier frequency (e.g., 2.41 for metallic bells). */
  ratio?: number;
  /** Absolute modulator frequency in Hz (used if ratio is omitted). */
  freq?: number;
  /** Modulation index in radians at start of layer. */
  index: number;
  /** Optional modulation index at end of layer (decays smoothly over duration). */
  indexEnd?: number;
  /** Modulator waveform (default: "sine"). */
  waveform?: "sine" | "triangle" | "square" | "sawtooth";
}

export interface FilterSpec {
  type: "lowpass" | "highpass" | "bandpass" | "notch";
  /** Cutoff/center frequency in Hz, fixed or swept over the layer duration. */
  freq: NumericParam;
  /** Resonance / quality factor Q (default: 0.707). */
  q?: number;
}

export interface VibratoSpec {
  /** Modulation rate in Hz. */
  rate: number;
  /** Depth in semitones. */
  depthSemitones: number;
}

export interface TremoloSpec {
  /** Modulation rate in Hz. */
  rate: number;
  /** Modulation depth 0..1. */
  depth: number;
}

export interface BitcrushSpec {
  /** Bit depth 1..16 (e.g., 6 or 8 for retro crunch). */
  bits?: number;
  /** Sample-and-hold decimation factor >= 1 (e.g., 4 or 8). */
  hold?: number;
}

export interface LayerSpec {
  /** Optional label for readability. */
  name?: string;
  /** Oscillator or noise type. */
  type: Waveform;
  /** Start time offset in seconds (default: 0). */
  offset?: number;
  /** Layer duration in seconds (must be > 0). */
  duration: number;
  /** Frequency in Hz (required for pitched oscillators; ignored for noise). */
  freq?: NumericParam;
  /** Pulse duty cycle 0.05..0.95 (for square wave; default: 0.5). */
  duty?: number;
  /** Linear gain (default: 1.0). */
  gain?: number;
  /** Gain in dB (if specified, overrides linear gain). */
  gainDb?: number;
  /** Stereo pan -1 (left) to +1 (right), default 0. */
  pan?: number;
  /** Amplitude envelope. */
  envelope?: EnvelopeSpec;
  /** Optional FM / phase modulation. */
  fm?: FmSpec;
  /** Optional biquad filter (with optional frequency sweep). */
  filter?: FilterSpec;
  /** Optional pitch vibrato. */
  vibrato?: VibratoSpec;
  /** Optional amplitude tremolo. */
  tremolo?: TremoloSpec;
  /** Optional soft-clip saturation drive >= 1 (e.g., 2.5 for punch). */
  drive?: number;
  /** Optional retro bitcrusher / sample-rate reducer. */
  bitcrush?: BitcrushSpec;
}

export interface Recipe {
  name?: string;
  description?: string;
  /** Sample rate in Hz (default: 44100). */
  sampleRate?: number;
  /** Output channels: 1 (mono) or 2 (stereo). Defaults to 2 if any layer pans, else 1. */
  channels?: 1 | 2;
  /** Make output seamlessly loopable via equal-power overlap crossfade. */
  loop?: boolean;
  /** Crossfade length in seconds when loop=true (default: min(0.5, 0.25 * totalDuration)). */
  loopCrossfade?: number;
  /** Peak normalization target in dBFS (default: -1). Pass false to disable. */
  normalize?: boolean | number;
  /** Deterministic PRNG seed (default: 1). */
  seed?: number;
  /** Optional micro-variation intensity 0..1 driven by seed (default: 0). */
  variationAmount?: number;
  /** Sound layers summed together. */
  layers: LayerSpec[];
}

export interface RenderResult {
  channels: Float32Array[];
  sampleRate: number;
}

const VALID_WAVEFORMS = new Set<Waveform>([
  "sine",
  "triangle",
  "square",
  "sawtooth",
  "white",
  "pink",
  "brown",
]);

const VALID_FILTERS = new Set<FilterSpec["type"]>([
  "lowpass",
  "highpass",
  "bandpass",
  "notch",
]);

/** Deterministic PRNG (Mulberry32) returning floats in [0, 1). */
export function createRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function semitonesToRatio(semitones: number): number {
  return Math.pow(2, semitones / 12);
}

export function validateRecipe(raw: unknown): Recipe {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Recipe must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.layers) || obj.layers.length === 0) {
    throw new Error("Recipe must include a non-empty `layers` array.");
  }

  if (obj.sampleRate !== undefined) {
    if (typeof obj.sampleRate !== "number" || !Number.isFinite(obj.sampleRate) || obj.sampleRate < 8000 || obj.sampleRate > 192000) {
      throw new Error("`sampleRate` must be a number between 8000 and 192000.");
    }
  }
  if (obj.channels !== undefined && obj.channels !== 1 && obj.channels !== 2) {
    throw new Error("`channels` must be 1 or 2.");
  }
  if (obj.normalize !== undefined && typeof obj.normalize !== "boolean" && typeof obj.normalize !== "number") {
    throw new Error("`normalize` must be a boolean or target dBFS number.");
  }

  for (let i = 0; i < obj.layers.length; i++) {
    const layer = obj.layers[i] as Record<string, unknown>;
    if (!layer || typeof layer !== "object" || Array.isArray(layer)) {
      throw new Error(`layers[${i}] must be an object.`);
    }
    if (typeof layer.type !== "string" || !VALID_WAVEFORMS.has(layer.type as Waveform)) {
      throw new Error(
        `layers[${i}].type "${String(layer.type)}" is invalid. Valid types: ${[...VALID_WAVEFORMS].join(", ")}.`,
      );
    }
    if (typeof layer.duration !== "number" || !Number.isFinite(layer.duration) || layer.duration <= 0 || layer.duration > 60) {
      throw new Error(`layers[${i}].duration must be a number in (0, 60] seconds.`);
    }
    if (layer.offset !== undefined && (typeof layer.offset !== "number" || !Number.isFinite(layer.offset) || layer.offset < 0)) {
      throw new Error(`layers[${i}].offset must be a non-negative number.`);
    }
    const isNoise = layer.type === "white" || layer.type === "pink" || layer.type === "brown";
    if (!isNoise && layer.freq === undefined) {
      throw new Error(`layers[${i}].freq is required for pitched waveform "${layer.type}".`);
    }
    if (layer.freq !== undefined) {
      validateNumericParam(layer.freq, `layers[${i}].freq`, 1, 24000);
    }
    if (layer.filter !== undefined) {
      const f = layer.filter as Record<string, unknown>;
      if (!f || typeof f !== "object" || !VALID_FILTERS.has(f.type as FilterSpec["type"])) {
        throw new Error(`layers[${i}].filter.type must be lowpass, highpass, bandpass, or notch.`);
      }
      validateNumericParam(f.freq, `layers[${i}].filter.freq`, 10, 24000);
    }
  }

  return raw as Recipe;
}

function validateNumericParam(value: unknown, path: string, min: number, max: number): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(`${path} must be between ${min} and ${max}.`);
    }
    return;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const s = value as Record<string, unknown>;
    if (
      typeof s.start !== "number" ||
      typeof s.end !== "number" ||
      !Number.isFinite(s.start) ||
      !Number.isFinite(s.end) ||
      s.start < min ||
      s.start > max ||
      s.end < min ||
      s.end > max
    ) {
      throw new Error(`${path}.start and ${path}.end must be numbers between ${min} and ${max}.`);
    }
    if (s.curve !== undefined && s.curve !== "exp" && s.curve !== "linear") {
      throw new Error(`${path}.curve must be "exp" or "linear".`);
    }
    return;
  }
  throw new Error(`${path} must be a number or { start, end, curve? }.`);
}

function evalParam(param: NumericParam, progress: number): number {
  if (typeof param === "number") return param;
  const t = Math.max(0, Math.min(1, progress));
  const curve = param.curve ?? (param.start > 0 && param.end > 0 ? "exp" : "linear");
  if (curve === "exp" && param.start > 0 && param.end > 0) {
    return param.start * Math.pow(param.end / param.start, t);
  }
  return param.start + (param.end - param.start) * t;
}

function sampleOscillator(
  waveform: "sine" | "triangle" | "square" | "sawtooth",
  phase: number,
  duty = 0.5,
): number {
  const frac = phase - Math.floor(phase);
  switch (waveform) {
    case "sine":
      return Math.sin(frac * 2 * Math.PI);
    case "triangle":
      return 1 - 4 * Math.abs(Math.round(frac - 0.25) - (frac - 0.25));
    case "square":
      return frac < duty ? 1 : -1;
    case "sawtooth":
      return 2 * frac - 1;
  }
}

class BiquadFilter {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  configure(type: FilterSpec["type"], freqHz: number, q: number, sampleRate: number): void {
    const fc = Math.max(20, Math.min(sampleRate * 0.45, freqHz));
    const safeQ = Math.max(0.1, Math.min(20, q));
    const w0 = (2 * Math.PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const sinW0 = Math.sin(w0);
    const alpha = sinW0 / (2 * safeQ);

    let b0: number;
    let b1: number;
    let b2: number;
    const a0 = 1 + alpha;
    const a1 = -2 * cosW0;
    const a2 = 1 - alpha;

    switch (type) {
      case "lowpass":
        b0 = (1 - cosW0) / 2;
        b1 = 1 - cosW0;
        b2 = (1 - cosW0) / 2;
        break;
      case "highpass":
        b0 = (1 + cosW0) / 2;
        b1 = -(1 + cosW0);
        b2 = (1 + cosW0) / 2;
        break;
      case "bandpass":
        b0 = alpha;
        b1 = 0;
        b2 = -alpha;
        break;
      case "notch":
        b0 = 1;
        b1 = -2 * cosW0;
        b2 = 1;
        break;
    }

    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  process(x: number): number {
    const y =
      this.b0 * x +
      this.b1 * this.x1 +
      this.b2 * this.x2 -
      this.a1 * this.y1 -
      this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

function evalEnvelope(t: number, duration: number, env: EnvelopeSpec): number {
  const attack = Math.max(0, env.attack ?? 0.005);
  const decay = Math.max(0, env.decay ?? 0.05);
  const sustain = Math.max(0, Math.min(1, env.sustain ?? 0));
  const release = Math.max(0.002, env.release ?? 0.05);
  const curve = env.curve ?? "exp";

  const releaseStart = Math.max(0, duration - release);

  let level: number;
  if (t < attack && attack > 0) {
    level = t / attack;
  } else if (t < attack + decay && decay > 0) {
    const dProg = (t - attack) / decay;
    if (curve === "exp") {
      // Smooth exponential decay from 1 down to sustain
      level = sustain + (1 - sustain) * Math.exp(-5 * dProg);
    } else {
      level = 1 - (1 - sustain) * dProg;
    }
  } else {
    level = sustain;
  }

  if (t >= releaseStart && release > 0) {
    const rProg = Math.max(0, Math.min(1, (t - releaseStart) / release));
    const fade = curve === "exp" ? Math.exp(-5 * rProg) * (1 - rProg) : 1 - rProg;
    level *= fade;
  }

  // Always apply a tiny 1.5ms tail de-click ramp
  const tailRamp = Math.min(0.0015, duration * 0.25);
  if (duration - t < tailRamp && tailRamp > 0) {
    level *= Math.max(0, (duration - t) / tailRamp);
  }

  return level;
}

export function scaleNumericParam(param: NumericParam, multiplier: number): NumericParam {
  if (typeof param === "number") {
    return Math.max(10, Math.min(22000, param * multiplier));
  }
  return {
    ...param,
    start: Math.max(10, Math.min(22000, param.start * multiplier)),
    end: Math.max(10, Math.min(22000, param.end * multiplier)),
  };
}

export function transposeRecipe(recipe: Recipe, semitones: number): Recipe {
  if (semitones === 0) return recipe;
  const mult = semitonesToRatio(semitones);
  return {
    ...recipe,
    layers: recipe.layers.map((layer) => ({
      ...layer,
      freq: layer.freq !== undefined ? scaleNumericParam(layer.freq, mult) : undefined,
      fm:
        layer.fm && layer.fm.freq !== undefined
          ? { ...layer.fm, freq: layer.fm.freq * mult }
          : layer.fm,
    })),
  };
}

export function renderRecipe(inputRecipe: Recipe): RenderResult {
  const recipe = validateRecipe(inputRecipe);
  const sampleRate = recipe.sampleRate ?? 44100;
  const seed = recipe.seed ?? 1;
  const rng = createRng(seed);
  const variation = Math.max(0, Math.min(1, recipe.variationAmount ?? 0));

  const hasPan = recipe.layers.some((l) => l.pan !== undefined && l.pan !== 0);
  const numChannels: 1 | 2 = recipe.channels ?? (hasPan ? 2 : 1);

  // Compute total duration from layers
  let baseDuration = 0;
  for (const layer of recipe.layers) {
    const end = (layer.offset ?? 0) + layer.duration;
    if (end > baseDuration) baseDuration = end;
  }

  const loop = recipe.loop ?? false;
  const crossfadeSeconds = loop
    ? Math.max(0.02, Math.min(recipe.loopCrossfade ?? Math.min(0.5, baseDuration * 0.25), baseDuration * 0.45))
    : 0;

  // When looping, render extra crossfade duration if layers extend or repeat into the overlap
  const renderDuration = loop ? baseDuration + crossfadeSeconds : baseDuration;
  const renderSamples = Math.max(1, Math.ceil(renderDuration * sampleRate));
  const outSamples = Math.max(1, Math.ceil(baseDuration * sampleRate));

  const mix = Array.from({ length: numChannels }, () => new Float32Array(renderSamples));

  for (let layerIndex = 0; layerIndex < recipe.layers.length; layerIndex++) {
    const layer = recipe.layers[layerIndex];

    // Seeded micro-variation per layer (pitch, filter cutoff, slight timing jitter)
    const pitchJitter =
      variation > 0 ? semitonesToRatio((rng() * 2 - 1) * 1.5 * variation) : 1;
    const filterJitter =
      variation > 0 ? Math.pow(2, (rng() * 2 - 1) * 0.25 * variation) : 1;
    const offsetJitter =
      variation > 0 && (layer.offset ?? 0) > 0
        ? (rng() * 2 - 1) * 0.008 * variation
        : 0;

    const layerOffset = Math.max(0, (layer.offset ?? 0) + offsetJitter);
    const layerDuration = loop
      ? Math.max(layer.duration, baseDuration + crossfadeSeconds - layerOffset)
      : layer.duration;
    const startSample = Math.floor(layerOffset * sampleRate);
    const layerSamples = Math.max(1, Math.ceil(layerDuration * sampleRate));

    const gain =
      layer.gainDb !== undefined ? dbToLinear(layer.gainDb) : (layer.gain ?? 1.0);
    const pan = Math.max(-1, Math.min(1, layer.pan ?? 0));
    const angle = ((pan + 1) * Math.PI) / 4;
    const gainL = numChannels === 2 ? Math.cos(angle) * gain : gain;
    const gainR = numChannels === 2 ? Math.sin(angle) * gain : 0;

    const filter = layer.filter ? new BiquadFilter() : null;
    const filterQ = layer.filter?.q ?? 0.707;

    let phase = 0;
    let modPhase = 0;
    const duty = Math.max(0.05, Math.min(0.95, layer.duty ?? 0.5));

    // Pink noise state (Paul Kellet's refined method)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    // Brown noise state
    let brownLast = 0;
    // Bitcrush state
    let heldSample = 0;
    const holdStep = Math.max(1, Math.round(layer.bitcrush?.hold ?? 1));
    const quantLevels =
      layer.bitcrush?.bits !== undefined
        ? Math.pow(2, Math.max(1, Math.min(16, layer.bitcrush.bits)) - 1)
        : 0;

    const env = layer.envelope ?? { attack: 0.005, decay: 0.05, sustain: 0.5, release: 0.05 };
    const drive = layer.drive && layer.drive > 1 ? layer.drive : 0;
    const driveNorm = drive > 0 ? Math.tanh(drive) : 1;

    for (let i = 0; i < layerSamples; i++) {
      const idx = startSample + i;
      if (idx >= renderSamples) break;

      const t = i / sampleRate;
      const progress = layerSamples > 1 ? i / (layerSamples - 1) : 0;

      let sample: number;
      if (layer.type === "white") {
        sample = rng() * 2 - 1;
      } else if (layer.type === "pink") {
        const white = rng() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      } else if (layer.type === "brown") {
        const white = rng() * 2 - 1;
        brownLast = (brownLast + 0.02 * white) / 1.02;
        sample = Math.max(-1, Math.min(1, brownLast * 3.5));
      } else {
        let freq = evalParam(layer.freq!, progress) * pitchJitter;
        if (layer.vibrato) {
          const lfo = Math.sin(2 * Math.PI * layer.vibrato.rate * t);
          freq *= semitonesToRatio(lfo * layer.vibrato.depthSemitones);
        }

        let phaseOffset = 0;
        if (layer.fm) {
          const modFreq =
            layer.fm.ratio !== undefined
              ? freq * layer.fm.ratio
              : (layer.fm.freq ?? freq * 2) * pitchJitter;
          modPhase += modFreq / sampleRate;
          const modWave = layer.fm.waveform ?? "sine";
          const modIndex =
            layer.fm.indexEnd !== undefined
              ? layer.fm.index + (layer.fm.indexEnd - layer.fm.index) * progress
              : layer.fm.index;
          phaseOffset = (modIndex / (2 * Math.PI)) * sampleOscillator(modWave, modPhase);
        }

        phase += freq / sampleRate;
        sample = sampleOscillator(layer.type, phase + phaseOffset, duty);
      }

      // Filter (update biquad every 16 samples for smooth sweeps with minimal overhead)
      if (filter && layer.filter) {
        if (i % 16 === 0) {
          const cutoff = evalParam(layer.filter.freq, progress) * filterJitter;
          filter.configure(layer.filter.type, cutoff, filterQ, sampleRate);
        }
        sample = filter.process(sample);
      }

      // Soft-clip saturation
      if (drive > 0) {
        sample = Math.tanh(sample * drive) / driveNorm;
      }

      // Bitcrush / sample-rate hold
      if (layer.bitcrush) {
        if (i % holdStep === 0) {
          heldSample = sample;
          if (quantLevels > 0) {
            heldSample = Math.round(heldSample * quantLevels) / quantLevels;
          }
        }
        sample = heldSample;
      }

      // Envelope (when looping, keep full sustain through the crossfade region)
      let envVal = loop
        ? evalLoopEnvelope(t, layerDuration, env)
        : evalEnvelope(t, layerDuration, env);

      if (layer.tremolo) {
        const lfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * layer.tremolo.rate * t);
        envVal *= 1 - layer.tremolo.depth * (1 - lfo);
      }

      sample *= envVal;

      mix[0][idx] += sample * gainL;
      if (numChannels === 2) {
        mix[1][idx] += sample * gainR;
      }
    }
  }

  // Finalize loop crossfade if requested
  let output: Float32Array[];
  if (loop) {
    const cfSamples = Math.min(
      Math.max(1, Math.floor(crossfadeSeconds * sampleRate)),
      Math.floor(outSamples / 2),
      renderSamples - outSamples,
    );
    output = mix.map((ch) => {
      const looped = new Float32Array(outSamples);
      looped.set(ch.subarray(0, outSamples));
      for (let i = 0; i < cfSamples; i++) {
        const alpha = i / cfSamples;
        const fadeIn = Math.sin(alpha * Math.PI * 0.5);
        const fadeOut = Math.cos(alpha * Math.PI * 0.5);
        looped[i] = looped[i] * fadeIn + ch[outSamples + i] * fadeOut;
      }
      return looped;
    });
  } else {
    output = mix;
  }

  // Soft-limit any accidental overshoot & optionally peak-normalize
  const normalizeTarget =
    recipe.normalize === false
      ? null
      : typeof recipe.normalize === "number"
        ? recipe.normalize
        : -1;

  let peak = 0;
  for (const ch of output) {
    for (let i = 0; i < ch.length; i++) {
      const abs = Math.abs(ch[i]);
      if (abs > peak) peak = abs;
    }
  }

  if (normalizeTarget !== null && peak > 1e-6) {
    const targetLinear = dbToLinear(normalizeTarget);
    const scale = targetLinear / peak;
    for (const ch of output) {
      for (let i = 0; i < ch.length; i++) {
        ch[i] = Math.max(-1, Math.min(1, ch[i] * scale));
      }
    }
  } else if (peak > 1) {
    // Gentle safety clamp if normalization is off
    for (const ch of output) {
      for (let i = 0; i < ch.length; i++) {
        ch[i] = Math.tanh(ch[i]);
      }
    }
  }

  return { channels: output, sampleRate };
}

function evalLoopEnvelope(t: number, duration: number, env: EnvelopeSpec): number {
  const attack = Math.max(0, Math.min(env.attack ?? 0.01, duration * 0.1));
  if (attack > 0 && t < attack) {
    return t / attack;
  }
  return 1;
}
