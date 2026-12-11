# @zcaceres/skill-audio-generator

## 0.2.0

### Minor Changes

- e1a766c: Add optional inspiration and reference search (`scripts/search.ts` and `references/inspiration.md`) supporting zero-API-key SFXMint CC0 search/roles/sets and optional Freesound foley lookup (`FREESOUND_API_KEY`), with progressive disclosure in `SKILL.md` so the core generation workflow stays untouched.

## 0.1.0

### Minor Changes

- 3ede768: Add `audio-generator` skill with ElevenLabs Sound Effects API generation (`scripts/generate.ts`), zero-API-key procedural synthesis (`scripts/synth.ts`), and FFmpeg audio inspection, trimming, normalization, transformation, format conversion, and layering (`scripts/process.ts`).
