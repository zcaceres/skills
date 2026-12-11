#!/usr/bin/env bun

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

export const SFXMINT_BASE_URL = "https://sfxmint.com/api/v1";
export const FREESOUND_BASE_URL = "https://freesound.org/apiv2";
export const FREESOUND_FIELDS = "id,name,duration,description,tags,license,username,previews,url";

export type SearchSource = "sfxmint" | "freesound" | "all";

export interface SearchCliOptions {
  mode: "search" | "roles" | "sets" | "download";
  query: string;
  roleName?: string;
  setName?: string;
  downloadRef?: string;
  output?: string;
  source: SearchSource;
  limit: number;
  cc0Only: boolean;
  allowNonCc0: boolean;
  maxDuration?: number;
  loop: boolean;
  trimmed: boolean;
  json: boolean;
  help: boolean;
}

export interface NormalizedSound {
  ref: string;
  source: "sfxmint" | "freesound";
  id: string;
  title: string;
  durationSec: number;
  audibleSec?: number;
  license: string;
  isCc0: boolean;
  loopable?: boolean;
  author?: string;
  category?: string;
  tags: string[];
  description: string;
  character?: string[];
  acousticsSummary?: string;
  pageUrl?: string;
  downloads: {
    wav?: string;
    trimmedWav?: string;
    mp3?: string;
    trimmedMp3?: string;
    ogg?: string;
  };
}

export interface ParsedSoundRef {
  source: "sfxmint" | "freesound";
  id: string;
}

interface SfxmintAcoustics {
  attack_ms?: number;
  tail_ms?: number;
  centroid_hz?: number;
  character?: string[];
}

interface SfxmintSoundRaw {
  slug?: string;
  title?: string;
  description?: string;
  duration_ms?: number;
  audible_ms?: number;
  loopable?: boolean;
  tags?: string[];
  category?: string;
  license?: string;
  acoustics?: SfxmintAcoustics;
  mp3_url?: string;
  wav_url?: string;
  ogg_url?: string;
  trimmed_mp3_url?: string;
  trimmed_wav_url?: string;
  page_url?: string;
}

interface SfxmintRoleListItem {
  role: string;
  label?: string;
  aliases?: string[];
  audiences?: string[];
}

interface SfxmintRoleDetail extends SfxmintSoundRaw {
  role: string;
  label?: string;
  style?: string;
  alternates?: SfxmintSoundRaw[];
}

interface SfxmintSetListItem {
  id: string;
  name?: string;
  tagline?: string;
  use_for?: string;
  style?: string;
  roles?: string[];
  page_url?: string;
}

interface SfxmintSetDetail {
  id: string;
  name?: string;
  tagline?: string;
  use_for?: string;
  style?: string;
  license?: string;
  page_url?: string;
  download_urls?: Record<string, string>;
  sounds?: Record<string, SfxmintSoundRaw & { role?: string }>;
}

interface FreesoundSoundRaw {
  id: number;
  name?: string;
  duration?: number;
  description?: string;
  tags?: string[];
  license?: string;
  username?: string;
  url?: string;
  previews?: Record<string, string>;
}

function showHelp(): void {
  console.log(`Audio Search — Optional reference & inspiration search (SFXMint + Freesound)

Usage:
  bun scripts/search.ts "<query>" [options]       Search sounds by keyword/description
  bun scripts/search.ts --roles [role]            List SFXMint event roles, or inspect one role
  bun scripts/search.ts --sets [set]              List SFXMint curated sound sets, or inspect one set
  bun scripts/search.ts --download <ref> -o <out> Download a sound/preview by ref

Sources:
  sfxmint    Default. Zero-API-key CC0 library (search, roles, curated sets, acoustics).
  freesound  Real-world foley archive with recording notes (requires FREESOUND_API_KEY).
  all        Query SFXMint, plus Freesound when FREESOUND_API_KEY is set.

Options:
  -s, --source <name>    sfxmint (default), freesound, or all
  -l, --limit <n>        Max results per source (1–25, default: 5)
      --cc0              Only return CC0-licensed sounds (SFXMint is always CC0)
      --max-duration <s> Filter results to duration <= seconds
      --loop             Prefer loopable sounds (SFXMint) or loop-tagged sounds (Freesound)
      --trimmed          Prefer trimmed SFXMint audio URL when downloading
  -o, --output <path>    Output file path for --download (.wav, .mp3, .ogg)
      --allow-non-cc0    Allow downloading non-CC0 Freesound previews (for local audition only)
      --json             Emit structured JSON output
  -h, --help             Show this help

Environment:
  SFXMINT_API_KEY        Optional. Needed only for SFXMint --download (search/roles/sets are keyless).
  FREESOUND_API_KEY      Optional. Required only for --source freesound (read from env only).

Examples:
  bun scripts/search.ts "wooden door knock" --limit 5
  bun scripts/search.ts --sets
  bun scripts/search.ts --sets ui-crisp
  bun scripts/search.ts "sword clash" --source all --cc0
  bun scripts/search.ts --download sfxmint:impact-sword-03 --trimmed -o /tmp/ref-sword.wav
`);
}

function parseFinite(flag: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`${flag} requires a numeric value.`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${flag} expects a finite number, got "${value}".`);
  return n;
}

function assertSafeSlug(label: string, value: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(value)) {
    throw new Error(`Invalid ${label} "${value}". Expected letters, numbers, ".", "_" or "-".`);
  }
  return value;
}

export function isCc0License(license: string | undefined): boolean {
  if (!license) return false;
  const lower = license.trim().toLowerCase();
  return (
    lower === "cc0" ||
    lower === "cc0-1.0" ||
    lower.includes("publicdomain/zero") ||
    lower.includes("creative commons 0")
  );
}

export function formatLicenseLabel(license: string | undefined): string {
  if (!license) return "Unknown";
  if (isCc0License(license)) return "CC0";
  const lower = license.toLowerCase();
  const byNcMatch = lower.match(/licenses\/(by-nc(?:-[a-z]+)?)\/([0-9.]+)/);
  if (byNcMatch) return `CC-${byNcMatch[1].toUpperCase()} ${byNcMatch[2]}`;
  const byMatch = lower.match(/licenses\/(by(?:-[a-z]+)?)\/([0-9.]+)/);
  if (byMatch) return `CC-${byMatch[1].toUpperCase()} ${byMatch[2]}`;
  if (lower.includes("sampling+")) return "CC Sampling+";
  return license.trim();
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

export function cleanDescription(raw: string | undefined, maxLen?: number): string {
  if (!raw) return "";
  let stripped = raw;
  let prev = "";
  while (stripped !== prev) {
    prev = stripped;
    stripped = stripped.replace(/<[^>]*>/g, " ");
  }
  const decoded = stripped
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();
  if (maxLen && decoded.length > maxLen) {
    return `${decoded.slice(0, maxLen - 1).trimEnd()}…`;
  }
  return decoded;
}

export function parseSoundRef(ref: string, defaultSource: SearchSource): ParsedSoundRef {
  const trimmed = ref.trim();
  if (!trimmed) throw new Error("Download ref cannot be empty.");

  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const prefix = trimmed.slice(0, colonIdx).toLowerCase();
    const id = trimmed.slice(colonIdx + 1).trim();
    if (prefix === "sfxmint") {
      return { source: "sfxmint", id: assertSafeSlug("SFXMint slug", id) };
    }
    if (prefix === "freesound") {
      if (!/^\d+$/.test(id)) {
        throw new Error(`Invalid Freesound ID "${id}". Expected a numeric sound ID.`);
      }
      return { source: "freesound", id };
    }
    throw new Error(`Unknown ref prefix "${prefix}". Use "sfxmint:<slug>" or "freesound:<id>".`);
  }

  if (defaultSource === "freesound") {
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`Invalid Freesound ID "${trimmed}". Expected a numeric sound ID.`);
    }
    return { source: "freesound", id: trimmed };
  }

  return { source: "sfxmint", id: assertSafeSlug("SFXMint slug", trimmed) };
}

export function parseSearchArgs(argv: string[]): SearchCliOptions {
  const opts: SearchCliOptions = {
    mode: "search",
    query: "",
    source: "sfxmint",
    limit: 5,
    cc0Only: false,
    allowNonCc0: false,
    loop: false,
    trimmed: false,
    json: false,
    help: false,
  };

  let explicitModes = 0;
  const queryParts: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "-s":
      case "--source": {
        const val = argv[++i]?.toLowerCase();
        if (val !== "sfxmint" && val !== "freesound" && val !== "all") {
          throw new Error(`Invalid --source "${val ?? ""}". Use sfxmint, freesound, or all.`);
        }
        opts.source = val;
        break;
      }
      case "-l":
      case "--limit": {
        const n = parseFinite(arg, argv[++i]);
        if (!Number.isInteger(n) || n < 1 || n > 25) {
          throw new Error("--limit must be an integer between 1 and 25.");
        }
        opts.limit = n;
        break;
      }
      case "--cc0":
        opts.cc0Only = true;
        break;
      case "--allow-non-cc0":
        opts.allowNonCc0 = true;
        break;
      case "--max-duration": {
        const d = parseFinite(arg, argv[++i]);
        if (d <= 0) throw new Error("--max-duration must be > 0 seconds.");
        opts.maxDuration = d;
        break;
      }
      case "--loop":
        opts.loop = true;
        break;
      case "--trimmed":
        opts.trimmed = true;
        break;
      case "--json":
        opts.json = true;
        break;
      case "-o":
      case "--output": {
        const out = argv[++i];
        if (!out) throw new Error(`${arg} requires a file path.`);
        opts.output = out;
        break;
      }
      case "--roles": {
        opts.mode = "roles";
        explicitModes++;
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          opts.roleName = assertSafeSlug("role name", next);
          i++;
        }
        break;
      }
      case "--sets": {
        opts.mode = "sets";
        explicitModes++;
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          opts.setName = assertSafeSlug("set name", next);
          i++;
        }
        break;
      }
      case "--download": {
        opts.mode = "download";
        explicitModes++;
        const ref = argv[++i];
        if (!ref) throw new Error("--download requires a sound ref (e.g. sfxmint:<slug> or freesound:<id>).");
        opts.downloadRef = ref;
        break;
      }
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown option: ${arg}`);
        }
        queryParts.push(arg);
    }
  }

  if (opts.help) return opts;

  if (explicitModes > 1) {
    throw new Error("Choose only one of --roles, --sets, or --download.");
  }

  opts.query = queryParts.join(" ").trim();

  if (opts.mode === "search" && !opts.query) {
    throw new Error("Search query is required (or pass --roles, --sets, or --download).");
  }

  if (opts.mode === "download" && !opts.output) {
    throw new Error("--download requires -o/--output <path>.");
  }

  return opts;
}

export function buildSfxmintSearchUrl(opts: {
  query: string;
  limit: number;
  maxDuration?: number;
  loop?: boolean;
}): string {
  const url = new URL(`${SFXMINT_BASE_URL}/search`);
  url.searchParams.set("q", opts.query);
  url.searchParams.set("limit", String(opts.limit));
  if (opts.maxDuration !== undefined) {
    url.searchParams.set("max_duration_ms", String(Math.round(opts.maxDuration * 1000)));
  }
  if (opts.loop) {
    url.searchParams.set("loop", "true");
  }
  return url.toString();
}

export function buildFreesoundSearchUrl(opts: {
  query: string;
  limit: number;
  cc0Only?: boolean;
  maxDuration?: number;
  loop?: boolean;
}): string {
  const url = new URL(`${FREESOUND_BASE_URL}/search/text/`);
  url.searchParams.set("query", opts.query);
  url.searchParams.set("page_size", String(opts.limit));
  url.searchParams.set("fields", FREESOUND_FIELDS);

  const filters: string[] = [];
  if (opts.cc0Only) {
    filters.push('license:"Creative Commons 0"');
  }
  if (opts.maxDuration !== undefined) {
    filters.push(`duration:[0 TO ${opts.maxDuration}]`);
  }
  if (opts.loop) {
    filters.push("tag:loop");
  }
  if (filters.length > 0) {
    url.searchParams.set("filter", filters.join(" "));
  }
  return url.toString();
}

function summarizeAcoustics(acoustics: SfxmintAcoustics | undefined): string | undefined {
  if (!acoustics) return undefined;
  const parts: string[] = [];
  if (acoustics.character && acoustics.character.length > 0) {
    parts.push(acoustics.character.join(", "));
  }
  const metrics: string[] = [];
  if (typeof acoustics.attack_ms === "number") metrics.push(`attack ${acoustics.attack_ms}ms`);
  if (typeof acoustics.tail_ms === "number") metrics.push(`tail ${acoustics.tail_ms}ms`);
  if (typeof acoustics.centroid_hz === "number") {
    metrics.push(`centroid ${Math.round(acoustics.centroid_hz)}Hz`);
  }
  if (metrics.length > 0) {
    parts.push(`(${metrics.join(", ")})`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function normalizeSfxmintSound(raw: SfxmintSoundRaw): NormalizedSound {
  const slug = raw.slug ?? "unknown";
  const license = formatLicenseLabel(raw.license ?? "CC0");
  return {
    ref: `sfxmint:${slug}`,
    source: "sfxmint",
    id: slug,
    title: raw.title ?? slug,
    durationSec: typeof raw.duration_ms === "number" ? raw.duration_ms / 1000 : 0,
    audibleSec: typeof raw.audible_ms === "number" ? raw.audible_ms / 1000 : undefined,
    license,
    isCc0: isCc0License(raw.license ?? "CC0"),
    loopable: raw.loopable,
    category: raw.category,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    description: cleanDescription(raw.description),
    character: raw.acoustics?.character,
    acousticsSummary: summarizeAcoustics(raw.acoustics),
    pageUrl: raw.page_url,
    downloads: {
      wav: raw.wav_url,
      trimmedWav: raw.trimmed_wav_url,
      mp3: raw.mp3_url,
      trimmedMp3: raw.trimmed_mp3_url,
      ogg: raw.ogg_url,
    },
  };
}

export function normalizeFreesoundSound(raw: FreesoundSoundRaw): NormalizedSound {
  const id = String(raw.id);
  return {
    ref: `freesound:${id}`,
    source: "freesound",
    id,
    title: raw.name ?? `Freesound #${id}`,
    durationSec: typeof raw.duration === "number" ? raw.duration : 0,
    license: formatLicenseLabel(raw.license),
    isCc0: isCc0License(raw.license),
    author: raw.username,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    description: cleanDescription(raw.description),
    pageUrl: raw.url,
    downloads: {
      mp3: raw.previews?.["preview-hq-mp3"] ?? raw.previews?.["preview-lq-mp3"],
      ogg: raw.previews?.["preview-hq-ogg"] ?? raw.previews?.["preview-lq-ogg"],
    },
  };
}

async function fetchJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      ...headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let detail = body.trim().slice(0, 200);
    try {
      const parsed = JSON.parse(body) as { detail?: string; error?: string; message?: string };
      detail = parsed.detail ?? parsed.error ?? parsed.message ?? detail;
    } catch {
      // plain text or HTML body
    }
    throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}: ${detail || res.statusText}`);
  }
  return (await res.json()) as T;
}

export function formatSearchResults(sounds: NormalizedSound[], notes: string[] = []): string {
  const lines: string[] = [];
  if (sounds.length === 0) {
    lines.push("No matching sounds found.");
  } else {
    for (const s of sounds) {
      const authorSuffix = s.author ? ` (by ${s.author})` : "";
      lines.push(`[${s.ref}] ${s.title}${authorSuffix}`);
      const meta: string[] = [];
      const durStr =
        s.audibleSec !== undefined && Math.abs(s.audibleSec - s.durationSec) > 0.05
          ? `${s.durationSec.toFixed(2)}s (audible ${s.audibleSec.toFixed(2)}s)`
          : `${s.durationSec.toFixed(2)}s`;
      meta.push(`Duration: ${durStr}`);
      meta.push(`License: ${s.license}`);
      if (s.loopable !== undefined) meta.push(`Loop: ${s.loopable ? "yes" : "no"}`);
      lines.push(`  ${meta.join(" | ")}`);
      if (s.acousticsSummary) {
        lines.push(`  Character: ${s.acousticsSummary}`);
      }
      if (s.tags.length > 0) {
        lines.push(`  Tags: ${s.tags.slice(0, 12).join(", ")}`);
      }
      if (s.description) {
        lines.push(`  Description: ${cleanDescription(s.description, 220)}`);
      }
      if (s.pageUrl) {
        lines.push(`  Page: ${s.pageUrl}`);
      }
    }
  }
  for (const note of notes) {
    lines.push(`Note: ${note}`);
  }
  return lines.join("\n");
}

async function runSearch(opts: SearchCliOptions): Promise<void> {
  const results: NormalizedSound[] = [];
  const notes: string[] = [];
  const freesoundKey = process.env.FREESOUND_API_KEY?.trim();

  if (opts.source === "freesound" && !freesoundKey) {
    throw new Error(
      "FREESOUND_API_KEY is not set. Export FREESOUND_API_KEY (or inject via 1Password `op run`), or use --source sfxmint (no API key required).",
    );
  }

  if (opts.source === "sfxmint" || opts.source === "all") {
    const fetchLimit =
      opts.maxDuration !== undefined || opts.loop ? Math.min(25, opts.limit * 3) : opts.limit;
    const url = buildSfxmintSearchUrl({
      query: opts.query,
      limit: fetchLimit,
      maxDuration: opts.maxDuration,
      loop: opts.loop,
    });
    const raw = await fetchJson<SfxmintSoundRaw[]>(url);
    const list = Array.isArray(raw) ? raw : [];
    for (const item of list) {
      const normalized = normalizeSfxmintSound(item);
      if (opts.maxDuration !== undefined && normalized.durationSec > opts.maxDuration) continue;
      if (opts.loop && normalized.loopable === false) continue;
      results.push(normalized);
      if (results.length >= opts.limit) break;
    }
  }

  if (opts.source === "freesound" || opts.source === "all") {
    if (!freesoundKey) {
      notes.push("Skipped Freesound (FREESOUND_API_KEY not set). Showing SFXMint results only.");
    } else {
      const url = buildFreesoundSearchUrl({
        query: opts.query,
        limit: opts.limit,
        cc0Only: opts.cc0Only,
        maxDuration: opts.maxDuration,
        loop: opts.loop,
      });
      const raw = await fetchJson<{ results?: FreesoundSoundRaw[] }>(url, {
        Authorization: `Token ${freesoundKey}`,
      });
      for (const item of raw.results ?? []) {
        results.push(normalizeFreesoundSound(item));
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({ query: opts.query, source: opts.source, results, notes }, null, 2));
    return;
  }

  console.log(formatSearchResults(results, notes));
}

async function runRoles(opts: SearchCliOptions): Promise<void> {
  if (!opts.roleName) {
    const roles = await fetchJson<SfxmintRoleListItem[]>(`${SFXMINT_BASE_URL}/roles`);
    if (opts.json) {
      console.log(JSON.stringify(roles, null, 2));
      return;
    }
    for (const r of roles) {
      const aud = r.audiences?.length ? ` [${r.audiences.join(", ")}]` : "";
      console.log(`${r.role.padEnd(18)} ${r.label ?? ""}${aud}`);
    }
    return;
  }

  const detail = await fetchJson<SfxmintRoleDetail>(
    `${SFXMINT_BASE_URL}/roles/${encodeURIComponent(opts.roleName)}`,
  );
  const sounds = [normalizeSfxmintSound(detail)];
  for (const alt of detail.alternates ?? []) {
    sounds.push(normalizeSfxmintSound(alt));
  }
  const sliced = sounds.slice(0, opts.limit);
  if (opts.json) {
    console.log(
      JSON.stringify({ role: detail.role, label: detail.label, results: sliced }, null, 2),
    );
    return;
  }
  console.log(`Role: ${detail.role}${detail.label ? ` — ${detail.label}` : ""}`);
  console.log(formatSearchResults(sliced));
}

async function runSets(opts: SearchCliOptions): Promise<void> {
  if (!opts.setName) {
    const sets = await fetchJson<SfxmintSetListItem[]>(`${SFXMINT_BASE_URL}/sets`);
    if (opts.json) {
      console.log(JSON.stringify(sets, null, 2));
      return;
    }
    for (const s of sets) {
      console.log(`[${s.id}] ${s.name ?? s.id}`);
      if (s.tagline) console.log(`  ${s.tagline}`);
      if (s.use_for) console.log(`  Use for: ${s.use_for}`);
      if (s.roles?.length) console.log(`  Roles (${s.roles.length}): ${s.roles.join(", ")}`);
    }
    return;
  }

  const detail = await fetchJson<SfxmintSetDetail>(
    `${SFXMINT_BASE_URL}/sets/${encodeURIComponent(opts.setName)}`,
  );
  if (opts.json) {
    console.log(JSON.stringify(detail, null, 2));
    return;
  }
  console.log(`[${detail.id}] ${detail.name ?? detail.id} (style: ${detail.style ?? "default"})`);
  if (detail.tagline) console.log(`  ${detail.tagline}`);
  if (detail.use_for) console.log(`  Use for: ${detail.use_for}`);
  console.log(`  License: ${formatLicenseLabel(detail.license ?? "CC0")}`);
  const entries = Object.entries(detail.download_urls ?? {});
  if (entries.length > 0) {
    console.log("  Included roles:");
    for (const [role, dlUrl] of entries) {
      const slugMatch = dlUrl.match(/\/dl\/([^/?#.]+)\./);
      const ref = slugMatch ? `sfxmint:${slugMatch[1]}` : dlUrl;
      console.log(`    - ${role.padEnd(14)} ${ref}`);
    }
  }
}

export function resolveDownloadUrl(
  sound: NormalizedSound,
  outputPath: string,
  trimmed: boolean,
): { url: string; ext: string } {
  const ext = extname(outputPath).toLowerCase();
  if (sound.source === "sfxmint") {
    if (ext === ".wav") {
      const url = (trimmed ? sound.downloads.trimmedWav : undefined) ?? sound.downloads.wav;
      if (url) return { url, ext };
    } else if (ext === ".mp3") {
      const url = (trimmed ? sound.downloads.trimmedMp3 : undefined) ?? sound.downloads.mp3;
      if (url) return { url, ext };
    } else if (ext === ".ogg") {
      if (sound.downloads.ogg) return { url: sound.downloads.ogg, ext };
    } else {
      throw new Error(
        `Unsupported SFXMint output extension "${ext || "(none)"}". Use .wav, .mp3, or .ogg (or convert afterward with process.ts convert).`,
      );
    }
    throw new Error(`SFXMint sound "${sound.id}" does not provide a ${ext} download URL.`);
  }

  // Freesound previews are MP3 or OGG (no OAuth required)
  if (ext === ".mp3" && sound.downloads.mp3) {
    return { url: sound.downloads.mp3, ext };
  }
  if (ext === ".ogg" && sound.downloads.ogg) {
    return { url: sound.downloads.ogg, ext };
  }
  throw new Error(
    `Freesound previews support .mp3 or .ogg output (got "${ext || "(none)"}"). Save as .mp3/.ogg and convert with process.ts convert if needed.`,
  );
}

async function runDownload(opts: SearchCliOptions): Promise<void> {
  const ref = parseSoundRef(opts.downloadRef!, opts.source);
  const outPath = resolve(opts.output!);

  let sound: NormalizedSound;
  if (ref.source === "sfxmint") {
    const raw = await fetchJson<SfxmintSoundRaw>(
      `${SFXMINT_BASE_URL}/sounds/${encodeURIComponent(ref.id)}`,
    );
    sound = normalizeSfxmintSound({
      ...raw,
      slug: raw.slug ?? ref.id,
      page_url: raw.page_url ?? `https://sfxmint.com/sounds/${encodeURIComponent(ref.id)}`,
      wav_url: raw.wav_url ?? `https://sfxmint.com/dl/${encodeURIComponent(ref.id)}.wav`,
      mp3_url: raw.mp3_url ?? `https://sfxmint.com/dl/${encodeURIComponent(ref.id)}.mp3`,
      ogg_url: raw.ogg_url ?? `https://sfxmint.com/dl/${encodeURIComponent(ref.id)}.ogg`,
      trimmed_wav_url:
        raw.trimmed_wav_url ?? `https://sfxmint.com/dl/${encodeURIComponent(ref.id)}.wav?trim=1`,
      trimmed_mp3_url:
        raw.trimmed_mp3_url ?? `https://sfxmint.com/dl/${encodeURIComponent(ref.id)}.mp3?trim=1`,
    });
  } else {
    const freesoundKey = process.env.FREESOUND_API_KEY?.trim();
    if (!freesoundKey) {
      throw new Error(
        "FREESOUND_API_KEY is not set. Export FREESOUND_API_KEY (or inject via 1Password `op run`) to download Freesound previews.",
      );
    }
    const url = `${FREESOUND_BASE_URL}/sounds/${encodeURIComponent(ref.id)}/?fields=${encodeURIComponent(FREESOUND_FIELDS)}`;
    const raw = await fetchJson<FreesoundSoundRaw>(url, {
      Authorization: `Token ${freesoundKey}`,
    });
    sound = normalizeFreesoundSound(raw);
    if (!sound.isCc0 && !opts.allowNonCc0) {
      throw new Error(
        `Refusing to download non-CC0 Freesound clip [${sound.ref}] (${sound.license}). Pass --allow-non-cc0 if you are only downloading a temporary preview for local audition/inspiration.`,
      );
    }
  }

  const { url: dlUrl } = resolveDownloadUrl(sound, outPath, opts.trimmed);
  const dlHeaders: Record<string, string> = {};
  if (ref.source === "sfxmint") {
    const sfxmintKey = process.env.SFXMINT_API_KEY?.trim();
    if (sfxmintKey) {
      dlHeaders.Authorization = `Bearer ${sfxmintKey}`;
    }
  }
  const res = await fetch(dlUrl, { headers: dlHeaders });
  if (!res.ok) {
    if (ref.source === "sfxmint" && res.status === 429) {
      const pageHint = sound.pageUrl ? ` or audition in a browser: ${sound.pageUrl}` : "";
      const keyHint = dlHeaders.Authorization
        ? "SFXMint download quota exceeded for SFXMINT_API_KEY"
        : "SFXMint audio downloads require a free SFXMINT_API_KEY (search/roles/sets are keyless). Export SFXMINT_API_KEY";
      throw new Error(`${keyHint}${pageHint}`);
    }
    throw new Error(`Failed to download audio (HTTP ${res.status}) from ${dlUrl}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error(`Downloaded audio from ${dlUrl} was empty.`);
  }

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, bytes);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          savedTo: outPath,
          bytes: bytes.byteLength,
          ref: sound.ref,
          title: sound.title,
          license: sound.license,
          isCc0: sound.isCc0,
          sourceUrl: dlUrl,
        },
        null,
        2,
      ),
    );
    return;
  }

  const note = !sound.isCc0 ? " — NON-CC0: local audition/inspiration only" : "";
  console.log(
    `Reference saved to: ${outPath} (${(bytes.byteLength / 1024).toFixed(1)} KB, ${sound.ref}, ${sound.license}${note})`,
  );
}

async function main(): Promise<void> {
  const opts = parseSearchArgs(process.argv.slice(2));
  if (opts.help) {
    showHelp();
    return;
  }

  switch (opts.mode) {
    case "search":
      await runSearch(opts);
      break;
    case "roles":
      await runRoles(opts);
      break;
    case "sets":
      await runSets(opts);
      break;
    case "download":
      await runDownload(opts);
      break;
  }
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
