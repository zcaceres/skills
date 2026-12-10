import type { Recipe } from "./dsp";

export interface PresetOptions {
  duration?: number;
}

export interface PresetDefinition {
  name: string;
  category: string;
  description: string;
  defaultDuration: number;
  build: (options?: PresetOptions) => Recipe;
}

function scaleDuration(base: number, target?: number): number {
  if (!target || target <= 0) return 1;
  return target / base;
}

export const PRESETS: Record<string, PresetDefinition> = {
  click: {
    name: "click",
    category: "UI",
    description: "Crisp tactile button or mechanical switch click",
    defaultDuration: 0.04,
    build: (opts) => {
      const s = scaleDuration(0.04, opts?.duration);
      return {
        name: "click",
        description: "Crisp tactile UI click",
        normalize: -2,
        layers: [
          {
            name: "transient",
            type: "white",
            duration: 0.012 * s,
            gain: 0.7,
            filter: { type: "bandpass", freq: 3200, q: 1.8 },
            envelope: { attack: 0.0005, decay: 0.01 * s, sustain: 0, release: 0.002 },
          },
          {
            name: "body",
            type: "sine",
            duration: 0.04 * s,
            freq: { start: 950, end: 240, curve: "exp" },
            gain: 0.9,
            envelope: { attack: 0.001, decay: 0.03 * s, sustain: 0, release: 0.008 * s },
          },
        ],
      };
    },
  },

  pop: {
    name: "pop",
    category: "UI",
    description: "Soft buoyant bubble pop for UI, tooltips, or pickups",
    defaultDuration: 0.11,
    build: (opts) => {
      const s = scaleDuration(0.11, opts?.duration);
      return {
        name: "pop",
        description: "Soft buoyant pop",
        normalize: -2,
        layers: [
          {
            name: "fundamental",
            type: "sine",
            duration: 0.095 * s,
            freq: { start: 230, end: 720, curve: "exp" },
            gain: 1.0,
            envelope: { attack: 0.004, decay: 0.07 * s, sustain: 0, release: 0.02 * s },
          },
          {
            name: "sparkle",
            type: "sine",
            offset: 0.015 * s,
            duration: 0.095 * s,
            freq: { start: 680, end: 1180, curve: "exp" },
            gain: 0.25,
            envelope: { attack: 0.005, decay: 0.06 * s, sustain: 0, release: 0.02 * s },
          },
        ],
      };
    },
  },

  confirm: {
    name: "confirm",
    category: "UI",
    description: "Warm two-note ascending confirmation chime",
    defaultDuration: 0.42,
    build: (opts) => {
      const s = scaleDuration(0.42, opts?.duration);
      return {
        name: "confirm",
        description: "Two-note harmonic confirmation chime",
        normalize: -2,
        layers: [
          {
            name: "note-1",
            type: "sine",
            offset: 0,
            duration: 0.22 * s,
            freq: 523.25, // C5
            gain: 0.85,
            fm: { ratio: 2, index: 0.8, indexEnd: 0.05 },
            envelope: { attack: 0.006, decay: 0.14 * s, sustain: 0.15, release: 0.07 * s },
          },
          {
            name: "note-2",
            type: "sine",
            offset: 0.085 * s,
            duration: 0.335 * s,
            freq: 783.99, // G5
            gain: 1.0,
            fm: { ratio: 2, index: 1.1, indexEnd: 0.05 },
            envelope: { attack: 0.006, decay: 0.22 * s, sustain: 0.1, release: 0.1 * s },
          },
        ],
      };
    },
  },

  error: {
    name: "error",
    category: "UI",
    description: "Short tactile negative feedback buzz/thud",
    defaultDuration: 0.28,
    build: (opts) => {
      const s = scaleDuration(0.28, opts?.duration);
      return {
        name: "error",
        description: "Tactile two-pulse error tone",
        normalize: -2,
        layers: [
          {
            name: "pulse-1",
            type: "sawtooth",
            offset: 0,
            duration: 0.11 * s,
            freq: { start: 195, end: 175, curve: "linear" },
            gain: 0.75,
            filter: { type: "lowpass", freq: 720, q: 1.2 },
            envelope: { attack: 0.004, decay: 0.07 * s, sustain: 0.3, release: 0.03 * s },
          },
          {
            name: "pulse-2",
            type: "sawtooth",
            offset: 0.12 * s,
            duration: 0.16 * s,
            freq: { start: 155, end: 132, curve: "linear" },
            gain: 0.85,
            filter: { type: "lowpass", freq: 620, q: 1.2 },
            envelope: { attack: 0.004, decay: 0.1 * s, sustain: 0.2, release: 0.05 * s },
          },
          {
            name: "sub",
            type: "triangle",
            offset: 0.12 * s,
            duration: 0.15 * s,
            freq: 92,
            gain: 0.45,
            envelope: { attack: 0.005, decay: 0.1 * s, sustain: 0.1, release: 0.04 * s },
          },
        ],
      };
    },
  },

  notification: {
    name: "notification",
    category: "UI",
    description: "Gentle three-note staggered bell chord with subtle stereo spread",
    defaultDuration: 0.75,
    build: (opts) => {
      const s = scaleDuration(0.75, opts?.duration);
      return {
        name: "notification",
        description: "Three-note staggered bell chord",
        channels: 2,
        normalize: -2,
        layers: [
          {
            name: "c5",
            type: "sine",
            offset: 0,
            duration: 0.55 * s,
            freq: 523.25,
            pan: -0.25,
            gain: 0.75,
            fm: { ratio: 3, index: 0.9, indexEnd: 0.02 },
            envelope: { attack: 0.008, decay: 0.35 * s, sustain: 0.08, release: 0.18 * s },
          },
          {
            name: "e5",
            type: "sine",
            offset: 0.075 * s,
            duration: 0.58 * s,
            freq: 659.25,
            pan: 0,
            gain: 0.8,
            fm: { ratio: 3, index: 0.9, indexEnd: 0.02 },
            envelope: { attack: 0.008, decay: 0.38 * s, sustain: 0.08, release: 0.18 * s },
          },
          {
            name: "b5",
            type: "sine",
            offset: 0.15 * s,
            duration: 0.6 * s,
            freq: 987.77,
            pan: 0.25,
            gain: 0.65,
            fm: { ratio: 2, index: 0.7, indexEnd: 0.02 },
            envelope: { attack: 0.008, decay: 0.4 * s, sustain: 0.06, release: 0.18 * s },
          },
        ],
      };
    },
  },

  whoosh: {
    name: "whoosh",
    category: "Transition",
    description: "Smooth airy swoosh for motion, swings, or UI transitions",
    defaultDuration: 0.48,
    build: (opts) => {
      const s = scaleDuration(0.48, opts?.duration);
      return {
        name: "whoosh",
        description: "Airy bandpass-swept pink noise swoosh",
        normalize: -1.5,
        layers: [
          {
            name: "rise",
            type: "pink",
            offset: 0,
            duration: 0.26 * s,
            gain: 0.9,
            filter: { type: "bandpass", freq: { start: 220, end: 2200, curve: "exp" }, q: 1.4 },
            envelope: { attack: 0.12 * s, decay: 0.08 * s, sustain: 0.5, release: 0.08 * s, curve: "linear" },
          },
          {
            name: "tail",
            type: "pink",
            offset: 0.14 * s,
            duration: 0.34 * s,
            gain: 0.85,
            filter: { type: "bandpass", freq: { start: 2400, end: 280, curve: "exp" }, q: 1.2 },
            envelope: { attack: 0.06 * s, decay: 0.16 * s, sustain: 0.1, release: 0.12 * s },
          },
          {
            name: "air",
            type: "white",
            offset: 0.08 * s,
            duration: 0.22 * s,
            gain: 0.2,
            filter: { type: "highpass", freq: 3500, q: 0.7 },
            envelope: { attack: 0.06 * s, decay: 0.1 * s, sustain: 0, release: 0.06 * s },
          },
        ],
      };
    },
  },

  impact: {
    name: "impact",
    category: "Foley",
    description: "Punchy physical thud/hit with sub-bass drop and transient crack",
    defaultDuration: 0.32,
    build: (opts) => {
      const s = scaleDuration(0.32, opts?.duration);
      return {
        name: "impact",
        description: "Layered physical impact",
        normalize: -1,
        layers: [
          {
            name: "sub-punch",
            type: "sine",
            duration: 0.32 * s,
            freq: { start: 150, end: 36, curve: "exp" },
            gain: 1.0,
            drive: 1.8,
            envelope: { attack: 0.002, decay: 0.22 * s, sustain: 0, release: 0.08 * s },
          },
          {
            name: "mid-body",
            type: "triangle",
            duration: 0.14 * s,
            freq: { start: 280, end: 72, curve: "exp" },
            gain: 0.65,
            drive: 2.2,
            envelope: { attack: 0.001, decay: 0.1 * s, sustain: 0, release: 0.03 * s },
          },
          {
            name: "transient-crack",
            type: "pink",
            duration: 0.065 * s,
            gain: 0.8,
            filter: { type: "bandpass", freq: { start: 2600, end: 600, curve: "exp" }, q: 0.9 },
            envelope: { attack: 0.0005, decay: 0.05 * s, sustain: 0, release: 0.015 * s },
          },
        ],
      };
    },
  },

  metallic: {
    name: "metallic",
    category: "Foley",
    description: "Ringing metallic strike or clang using inharmonic FM synthesis",
    defaultDuration: 0.65,
    build: (opts) => {
      const s = scaleDuration(0.65, opts?.duration);
      return {
        name: "metallic",
        description: "Inharmonic FM metallic ring",
        normalize: -1.5,
        layers: [
          {
            name: "strike-transient",
            type: "white",
            duration: 0.035 * s,
            gain: 0.75,
            filter: { type: "highpass", freq: 2800, q: 1.0 },
            envelope: { attack: 0.0005, decay: 0.025 * s, sustain: 0, release: 0.01 * s },
          },
          {
            name: "clang-body",
            type: "sine",
            duration: 0.65 * s,
            freq: 420,
            gain: 0.9,
            fm: { ratio: 2.756, index: 5.5, indexEnd: 0.35 },
            filter: { type: "bandpass", freq: 1800, q: 0.7 },
            envelope: { attack: 0.001, decay: 0.45 * s, sustain: 0.05, release: 0.18 * s },
          },
          {
            name: "shimmer-overtone",
            type: "sine",
            duration: 0.5 * s,
            freq: 1185,
            gain: 0.45,
            fm: { ratio: 1.414, index: 3.2, indexEnd: 0.1 },
            envelope: { attack: 0.001, decay: 0.35 * s, sustain: 0.02, release: 0.12 * s },
          },
        ],
      };
    },
  },

  laser: {
    name: "laser",
    category: "Sci-Fi",
    description: "Fast sci-fi zap or energy pulse with exponential pitch drop",
    defaultDuration: 0.24,
    build: (opts) => {
      const s = scaleDuration(0.24, opts?.duration);
      return {
        name: "laser",
        description: "Sci-fi zap pulse",
        normalize: -1.5,
        layers: [
          {
            name: "beam",
            type: "sawtooth",
            duration: 0.24 * s,
            freq: { start: 1550, end: 155, curve: "exp" },
            gain: 0.85,
            fm: { ratio: 1.5, index: 2.4, indexEnd: 0.1 },
            filter: { type: "lowpass", freq: { start: 6000, end: 900, curve: "exp" }, q: 2.0 },
            envelope: { attack: 0.002, decay: 0.18 * s, sustain: 0.05, release: 0.05 * s },
          },
          {
            name: "snap",
            type: "white",
            duration: 0.025 * s,
            gain: 0.4,
            filter: { type: "bandpass", freq: 4200, q: 1.5 },
            envelope: { attack: 0.0005, decay: 0.02 * s, sustain: 0, release: 0.005 },
          },
        ],
      };
    },
  },

  coin: {
    name: "coin",
    category: "Retro",
    description: "Bright two-step pickup / reward chime (B5 -> E6)",
    defaultDuration: 0.36,
    build: (opts) => {
      const s = scaleDuration(0.36, opts?.duration);
      return {
        name: "coin",
        description: "Bright pickup chime",
        normalize: -2,
        layers: [
          {
            name: "b5",
            type: "triangle",
            offset: 0,
            duration: 0.09 * s,
            freq: 987.77,
            gain: 0.9,
            fm: { ratio: 2, index: 1.2, indexEnd: 0.2 },
            envelope: { attack: 0.002, decay: 0.06 * s, sustain: 0.4, release: 0.02 * s },
          },
          {
            name: "e6",
            type: "triangle",
            offset: 0.075 * s,
            duration: 0.285 * s,
            freq: 1318.51,
            gain: 1.0,
            fm: { ratio: 2, index: 1.4, indexEnd: 0.05 },
            envelope: { attack: 0.002, decay: 0.2 * s, sustain: 0.08, release: 0.08 * s },
          },
        ],
      };
    },
  },

  jump: {
    name: "jump",
    category: "Retro",
    description: "Springy upward pitch sweep with light harmonic lift",
    defaultDuration: 0.22,
    build: (opts) => {
      const s = scaleDuration(0.22, opts?.duration);
      return {
        name: "jump",
        description: "Upward springy sweep",
        normalize: -2,
        layers: [
          {
            name: "glide",
            type: "triangle",
            duration: 0.22 * s,
            freq: { start: 195, end: 640, curve: "exp" },
            gain: 0.95,
            envelope: { attack: 0.004, decay: 0.14 * s, sustain: 0.15, release: 0.07 * s },
          },
          {
            name: "overtone",
            type: "sine",
            duration: 0.18 * s,
            freq: { start: 390, end: 1280, curve: "exp" },
            gain: 0.3,
            envelope: { attack: 0.005, decay: 0.12 * s, sustain: 0.05, release: 0.05 * s },
          },
        ],
      };
    },
  },

  explosion: {
    name: "explosion",
    category: "Foley",
    description: "Deep rumble and burst explosion with sub-bass drop and filtered noise",
    defaultDuration: 1.15,
    build: (opts) => {
      const s = scaleDuration(1.15, opts?.duration);
      return {
        name: "explosion",
        description: "Layered blast and rumble",
        normalize: -1,
        layers: [
          {
            name: "sub-boom",
            type: "sine",
            duration: 0.55 * s,
            freq: { start: 105, end: 24, curve: "exp" },
            gain: 1.0,
            drive: 2.5,
            envelope: { attack: 0.003, decay: 0.4 * s, sustain: 0.05, release: 0.14 * s },
          },
          {
            name: "blast-crack",
            type: "white",
            duration: 0.28 * s,
            gain: 0.85,
            drive: 2.0,
            filter: { type: "lowpass", freq: { start: 4800, end: 420, curve: "exp" }, q: 0.9 },
            envelope: { attack: 0.002, decay: 0.2 * s, sustain: 0.05, release: 0.07 * s },
          },
          {
            name: "rumble-tail",
            type: "brown",
            offset: 0.03 * s,
            duration: 1.12 * s,
            gain: 0.95,
            drive: 1.6,
            filter: { type: "lowpass", freq: { start: 750, end: 130, curve: "exp" }, q: 1.1 },
            envelope: { attack: 0.02 * s, decay: 0.7 * s, sustain: 0.08, release: 0.35 * s },
          },
        ],
      };
    },
  },

  ambience: {
    name: "ambience",
    category: "Ambience",
    description: "Seamless loopable gentle wind and atmospheric room bed (stereo)",
    defaultDuration: 4.0,
    build: (opts) => {
      const duration = opts?.duration && opts.duration > 0 ? opts.duration : 4.0;
      return {
        name: "ambience",
        description: "Seamless stereo wind/atmosphere loop",
        channels: 2,
        loop: true,
        loopCrossfade: Math.min(0.8, duration * 0.25),
        normalize: -8,
        layers: [
          {
            name: "low-bed",
            type: "brown",
            duration,
            gain: 0.7,
            pan: 0,
            filter: { type: "lowpass", freq: 260, q: 0.7 },
            tremolo: { rate: 0.25, depth: 0.2 },
            envelope: { attack: 0.05, decay: 0.05, sustain: 1, release: 0.05 },
          },
          {
            name: "wind-left",
            type: "pink",
            duration,
            gain: 0.45,
            pan: -0.55,
            filter: { type: "bandpass", freq: 620, q: 1.6 },
            tremolo: { rate: 0.35, depth: 0.35 },
            envelope: { attack: 0.05, decay: 0.05, sustain: 1, release: 0.05 },
          },
          {
            name: "wind-right",
            type: "pink",
            duration,
            gain: 0.42,
            pan: 0.55,
            filter: { type: "bandpass", freq: 780, q: 1.8 },
            tremolo: { rate: 0.28, depth: 0.35 },
            envelope: { attack: 0.05, decay: 0.05, sustain: 1, release: 0.05 },
          },
        ],
      };
    },
  },
};

export function getPreset(name: string): PresetDefinition | undefined {
  return PRESETS[name.toLowerCase()];
}

export function listPresets(): PresetDefinition[] {
  return Object.values(PRESETS);
}
