import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildFreesoundSearchUrl,
  buildSfxmintSearchUrl,
  cleanDescription,
  formatLicenseLabel,
  isCc0License,
  normalizeFreesoundSound,
  normalizeSfxmintSound,
  parseSearchArgs,
  parseSoundRef,
  resolveDownloadUrl,
} from "../scripts/search";

const SEARCH_SCRIPT = resolve(import.meta.dir, "../scripts/search.ts");

async function runSearch(
  args: string[],
  opts?: { cwd?: string; env?: Record<string, string | undefined>; preload?: string },
) {
  const cmd = opts?.preload
    ? [process.execPath, "--preload", opts.preload, SEARCH_SCRIPT, ...args]
    : [process.execPath, SEARCH_SCRIPT, ...args];
  const env: Record<string, string | undefined> = { ...process.env, ...opts?.env };
  const proc = Bun.spawn(cmd, {
    cwd: opts?.cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

test("parseSearchArgs, parseSoundRef, license helpers, and URL builders work cleanly", () => {
  const parsed = parseSearchArgs([
    "wooden",
    "door",
    "knock",
    "--source",
    "all",
    "--limit",
    "7",
    "--cc0",
    "--max-duration",
    "2.5",
    "--loop",
    "--json",
  ]);
  expect(parsed.mode).toBe("search");
  expect(parsed.query).toBe("wooden door knock");
  expect(parsed.source).toBe("all");
  expect(parsed.limit).toBe(7);
  expect(parsed.cc0Only).toBe(true);
  expect(parsed.maxDuration).toBe(2.5);
  expect(parsed.loop).toBe(true);
  expect(parsed.json).toBe(true);

  expect(parseSearchArgs(["--roles"]).mode).toBe("roles");
  expect(parseSearchArgs(["--roles", "click"]).roleName).toBe("click");
  expect(parseSearchArgs(["--sets"]).mode).toBe("sets");
  expect(parseSearchArgs(["--sets", "ui-crisp"]).setName).toBe("ui-crisp");

  expect(parseSoundRef("sfxmint:impact-sword-03", "sfxmint")).toEqual({
    source: "sfxmint",
    id: "impact-sword-03",
  });
  expect(parseSoundRef("freesound:12345", "sfxmint")).toEqual({
    source: "freesound",
    id: "12345",
  });
  expect(parseSoundRef("12345", "freesound")).toEqual({
    source: "freesound",
    id: "12345",
  });
  expect(() => parseSoundRef("freesound:not-a-number", "sfxmint")).toThrow(/numeric/);
  expect(() => parseSoundRef("sfxmint:../etc/passwd", "sfxmint")).toThrow(/Invalid/);

  expect(isCc0License("CC0")).toBe(true);
  expect(isCc0License("CC0-1.0")).toBe(true);
  expect(isCc0License("https://creativecommons.org/publicdomain/zero/1.0/")).toBe(true);
  expect(isCc0License("https://creativecommons.org/licenses/by/4.0/")).toBe(false);

  expect(formatLicenseLabel("https://creativecommons.org/publicdomain/zero/1.0/")).toBe("CC0");
  expect(formatLicenseLabel("https://creativecommons.org/licenses/by/4.0/")).toBe("CC-BY 4.0");
  expect(formatLicenseLabel("https://creativecommons.org/licenses/by-nc/3.0/")).toBe("CC-BY-NC 3.0");

  expect(cleanDescription("<p>Close &amp; dry<br/>oak   knock</p>")).toBe("Close & dry oak knock");
  expect(cleanDescription("&amp;lt;tag&amp;gt;")).toBe("&lt;tag&gt;");
  expect(cleanDescription("abcdefghij", 6)).toBe("abcde…");

  const sfxUrl = new URL(
    buildSfxmintSearchUrl({ query: "sword clash", limit: 4, maxDuration: 1.5, loop: true }),
  );
  expect(sfxUrl.searchParams.get("q")).toBe("sword clash");
  expect(sfxUrl.searchParams.get("limit")).toBe("4");
  expect(sfxUrl.searchParams.get("max_duration_ms")).toBe("1500");
  expect(sfxUrl.searchParams.get("loop")).toBe("true");

  const fsUrl = new URL(
    buildFreesoundSearchUrl({
      query: "rain cabin",
      limit: 3,
      cc0Only: true,
      maxDuration: 10,
      loop: true,
    }),
  );
  expect(fsUrl.searchParams.get("query")).toBe("rain cabin");
  expect(fsUrl.searchParams.get("page_size")).toBe("3");
  expect(fsUrl.searchParams.get("filter")).toBe(
    'license:"Creative Commons 0" duration:[0 TO 10] tag:loop',
  );
});

test("resolveDownloadUrl maps extensions and rejects unsupported ones", () => {
  const sfx = normalizeSfxmintSound({
    slug: "impact-sword-03",
    title: "Sword",
    duration_ms: 1400,
    wav_url: "https://sfxmint.com/dl/impact-sword-03.wav",
    trimmed_wav_url: "https://sfxmint.com/dl/impact-sword-03.wav?trim=1",
    mp3_url: "https://sfxmint.com/dl/impact-sword-03.mp3",
    ogg_url: "https://sfxmint.com/dl/impact-sword-03.ogg",
  });
  expect(resolveDownloadUrl(sfx, "/tmp/out.wav", false).url).toBe(
    "https://sfxmint.com/dl/impact-sword-03.wav",
  );
  expect(resolveDownloadUrl(sfx, "/tmp/out.wav", true).url).toBe(
    "https://sfxmint.com/dl/impact-sword-03.wav?trim=1",
  );
  expect(() => resolveDownloadUrl(sfx, "/tmp/out.flac", false)).toThrow(/Unsupported SFXMint/);

  const fs = normalizeFreesoundSound({
    id: 42,
    name: "Knock",
    duration: 1.2,
    license: "https://creativecommons.org/publicdomain/zero/1.0/",
    previews: {
      "preview-hq-mp3": "https://cdn.freesound.org/previews/0/42-hq.mp3",
      "preview-hq-ogg": "https://cdn.freesound.org/previews/0/42-hq.ogg",
    },
  });
  expect(resolveDownloadUrl(fs, "/tmp/out.mp3", false).url).toBe(
    "https://cdn.freesound.org/previews/0/42-hq.mp3",
  );
  expect(() => resolveDownloadUrl(fs, "/tmp/out.wav", false)).toThrow(/\.mp3 or \.ogg/);
});

test("search CLI preflights invalid args and missing FREESOUND_API_KEY without network calls", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audio-search-preflight-"));
  const marker = join(dir, "network-called");
  const preload = join(dir, "no-net.ts");
  await writeFile(
    preload,
    `import { writeFileSync } from "node:fs";
globalThis.fetch = async () => { writeFileSync(${JSON.stringify(marker)}, "called"); throw new Error("unexpected fetch"); };`,
  );

  try {
    const noQuery = await runSearch([], { preload });
    expect(noQuery.code).toBe(1);
    expect(noQuery.stderr).toContain("Search query is required");

    const noOut = await runSearch(["--download", "sfxmint:impact-sword-03"], { preload });
    expect(noOut.code).toBe(1);
    expect(noOut.stderr).toContain("--download requires -o/--output");

    const missingKey = await runSearch(["door knock", "--source", "freesound"], {
      preload,
      env: { FREESOUND_API_KEY: "" },
    });
    expect(missingKey.code).toBe(1);
    expect(missingKey.stderr).toContain("FREESOUND_API_KEY");

    expect(await Bun.file(marker).exists()).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("search CLI handles SFXMint search/roles/sets, Freesound search, source=all, and CC0 download guardrails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "audio-search-mock-"));
  const preload = join(dir, "mock-fetch.ts");
  const fakeAudio = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);

  await writeFile(
    preload,
    `const audioBytes = new Uint8Array(${JSON.stringify(Array.from(fakeAudio))});
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const headers = new Headers(init?.headers);

  if (url.startsWith("https://sfxmint.com/api/v1/search")) {
    return Response.json([
      {
        slug: "impact-sword-03",
        title: "Sharp Sword Slash With Metal Ring 03",
        duration_ms: 2000,
        audible_ms: 440,
        loopable: false,
        tags: ["impact", "sharp", "sword"],
        category: "impact",
        license: "CC0",
        description: "A sword makes a sharp slash with a metallic ring.",
        acoustics: { attack_ms: 140, tail_ms: 330, centroid_hz: 6041, character: ["bright", "short decay"] },
        mp3_url: "https://sfxmint.com/dl/impact-sword-03.mp3",
        wav_url: "https://sfxmint.com/dl/impact-sword-03.wav",
        trimmed_wav_url: "https://sfxmint.com/dl/impact-sword-03.wav?trim=1",
        ogg_url: "https://sfxmint.com/dl/impact-sword-03.ogg",
      },
    ]);
  }
  if (url === "https://sfxmint.com/api/v1/roles") {
    return Response.json([{ role: "click", label: "Button click / tap", audiences: ["apps", "games"] }]);
  }
  if (url === "https://sfxmint.com/api/v1/roles/click") {
    return Response.json({
      role: "click",
      label: "Button click / tap",
      slug: "ui-click-08",
      title: "Wooden UI Click 08",
      duration_ms: 1000,
      audible_ms: 290,
      license: "CC0-1.0",
      alternates: [{ slug: "ui-click-30", title: "UI Click 30", duration_ms: 120, license: "CC0-1.0" }],
    });
  }
  if (url === "https://sfxmint.com/api/v1/sets") {
    return Response.json([
      { id: "ui-crisp", name: "Crisp UI sound set", tagline: "Dry, tight and bright", use_for: "desktop apps", roles: ["click", "hover"] },
    ]);
  }
  if (url === "https://sfxmint.com/api/v1/sets/ui-crisp") {
    return Response.json({
      id: "ui-crisp",
      name: "Crisp UI sound set",
      style: "crisp",
      license: "CC0-1.0",
      download_urls: { click: "https://sfxmint.com/dl/ready-click-05.wav" },
    });
  }
  if (url === "https://sfxmint.com/api/v1/sounds/impact-sword-03") {
    return Response.json({
      slug: "impact-sword-03",
      title: "Sharp Sword Slash With Metal Ring 03",
      duration_ms: 2000,
      license: "CC0",
      page_url: "https://sfxmint.com/sounds/impact-sword-03",
      wav_url: "https://sfxmint.com/dl/impact-sword-03.wav",
      trimmed_wav_url: "https://sfxmint.com/dl/impact-sword-03.wav?trim=1",
    });
  }
  if (url.startsWith("https://sfxmint.com/dl/")) {
    if (headers.get("Authorization") !== "Bearer test-sfxmint-key") {
      return Response.json({ error: "download_limit" }, { status: 429 });
    }
    return new Response(audioBytes, { status: 200, headers: { "Content-Type": "audio/wav" } });
  }
  if (url.startsWith("https://freesound.org/apiv2/search/text/")) {
    if (headers.get("Authorization") !== "Token test-fs-key") {
      return new Response(JSON.stringify({ detail: "Invalid token" }), { status: 401 });
    }
    return Response.json({
      results: [
        {
          id: 991,
          name: "Heavy Oak Door Knock",
          duration: 1.42,
          username: "foleyartist",
          tags: ["door", "wood", "dry", "close-mic"],
          license: "https://creativecommons.org/publicdomain/zero/1.0/",
          description: "<p>Recorded close-miked on solid oak.</p>",
          previews: { "preview-hq-mp3": "https://cdn.freesound.org/previews/0/991-hq.mp3" },
        },
      ],
    });
  }
  if (url.startsWith("https://freesound.org/apiv2/sounds/992/")) {
    return Response.json({
      id: 992,
      name: "Attributed Clang",
      duration: 0.9,
      license: "https://creativecommons.org/licenses/by/4.0/",
      previews: { "preview-hq-mp3": "https://cdn.freesound.org/previews/0/992-hq.mp3" },
    });
  }
  if (url.startsWith("https://cdn.freesound.org/previews/")) {
    return new Response(audioBytes, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  }
  return new Response("Not found: " + url, { status: 404 });
};`,
  );

  try {
    // 1. Default SFXMint search
    const sfxRes = await runSearch(["sword clash"], { preload });
    expect(sfxRes.code, sfxRes.stderr).toBe(0);
    expect(sfxRes.stdout).toContain("[sfxmint:impact-sword-03]");
    expect(sfxRes.stdout).toContain("bright, short decay");
    expect(sfxRes.stdout).toContain("audible 0.44s");

    // 2. Roles & sets
    const rolesRes = await runSearch(["--roles"], { preload });
    expect(rolesRes.code, rolesRes.stderr).toBe(0);
    expect(rolesRes.stdout).toContain("click");

    const roleOne = await runSearch(["--roles", "click"], { preload });
    expect(roleOne.code, roleOne.stderr).toBe(0);
    expect(roleOne.stdout).toContain("sfxmint:ui-click-08");
    expect(roleOne.stdout).toContain("sfxmint:ui-click-30");

    const setsRes = await runSearch(["--sets"], { preload });
    expect(setsRes.code, setsRes.stderr).toBe(0);
    expect(setsRes.stdout).toContain("[ui-crisp]");

    const setOne = await runSearch(["--sets", "ui-crisp"], { preload });
    expect(setOne.code, setOne.stderr).toBe(0);
    expect(setOne.stdout).toContain("sfxmint:ready-click-05");

    // 3. --source all gracefully skips Freesound when key unset
    const allNoKey = await runSearch(["sword", "--source", "all"], {
      preload,
      env: { FREESOUND_API_KEY: "" },
    });
    expect(allNoKey.code, allNoKey.stderr).toBe(0);
    expect(allNoKey.stdout).toContain("[sfxmint:impact-sword-03]");
    expect(allNoKey.stdout).toContain("Skipped Freesound");

    // 4. --source all combines both when key is set
    const allWithKey = await runSearch(["door", "--source", "all", "--json"], {
      preload,
      env: { FREESOUND_API_KEY: "test-fs-key" },
    });
    expect(allWithKey.code, allWithKey.stderr).toBe(0);
    const parsed = JSON.parse(allWithKey.stdout);
    expect(parsed.results.map((r: { ref: string }) => r.ref)).toEqual([
      "sfxmint:impact-sword-03",
      "freesound:991",
    ]);
    expect(parsed.results[1].description).toBe("Recorded close-miked on solid oak.");

    // 5. SFXMint download surfaces clear 429 guidance without key, succeeds with SFXMINT_API_KEY
    const sfxOut = join(dir, "ref-sword.wav");
    const dlSfxNoKey = await runSearch(
      ["--download", "sfxmint:impact-sword-03", "--trimmed", "-o", sfxOut],
      { preload, env: { SFXMINT_API_KEY: "" } },
    );
    expect(dlSfxNoKey.code).toBe(1);
    expect(dlSfxNoKey.stderr).toContain("SFXMINT_API_KEY");
    expect(dlSfxNoKey.stderr).toContain("https://sfxmint.com/sounds/impact-sword-03");

    const dlSfx = await runSearch(
      ["--download", "sfxmint:impact-sword-03", "--trimmed", "-o", sfxOut],
      { preload, env: { SFXMINT_API_KEY: "test-sfxmint-key" } },
    );
    expect(dlSfx.code, dlSfx.stderr).toBe(0);
    expect(dlSfx.stdout).toContain("sfxmint:impact-sword-03");
    expect(new Uint8Array(await readFile(sfxOut))).toEqual(fakeAudio);

    // 6. Freesound non-CC0 download refused by default, allowed with --allow-non-cc0
    const fsOut = join(dir, "ref-clang.mp3");
    const dlBlocked = await runSearch(["--download", "freesound:992", "-o", fsOut], {
      preload,
      env: { FREESOUND_API_KEY: "test-fs-key" },
    });
    expect(dlBlocked.code).toBe(1);
    expect(dlBlocked.stderr).toContain("Refusing to download non-CC0");
    expect(await Bun.file(fsOut).exists()).toBe(false);

    const dlAllowed = await runSearch(
      ["--download", "freesound:992", "--allow-non-cc0", "-o", fsOut],
      { preload, env: { FREESOUND_API_KEY: "test-fs-key" } },
    );
    expect(dlAllowed.code, dlAllowed.stderr).toBe(0);
    expect(dlAllowed.stdout).toContain("NON-CC0: local audition/inspiration only");
    expect(new Uint8Array(await readFile(fsOut))).toEqual(fakeAudio);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
