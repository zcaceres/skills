import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { join } from "path";
import sharp from "sharp";
import { DEFAULT_MODEL, generateImage, imageSize, main, MODEL_MAP } from "../scripts/generate";
import {
  PNG,
  PNG_BYTES,
  RGBA_PNG_BYTES,
  JPEG,
  WEBP,
  SVG_BYTES,
  completed,
  jpegResponse,
  rgbaPngResponse,
  svgLayeringResponse,
} from "./fixtures";

describe("model selection", () => {
  test("defaults to nano-banana-3 and supports only the two canonical model names", () => {
    expect(DEFAULT_MODEL).toBe("nano-banana-3");
    expect(MODEL_MAP).toEqual({
      "nano-banana-3": "gemini-nano-banana-3",
      "nano-banana-pro": "gemini-3-pro-image",
    });
  });
});

describe("output resolution", () => {
  test.each([
    [256, 256, "gemini-nano-banana-3", undefined, "1K"],
    [512, 512, "gemini-nano-banana-3", undefined, "1K"],
    [1024, 1024, "gemini-nano-banana-3", undefined, "1K"],
    [1025, 512, "gemini-nano-banana-3", undefined, "2K"],
    [512, 2048, "gemini-nano-banana-3", undefined, "2K"],
    [2049, 512, "gemini-nano-banana-3", undefined, "4K"],
    [512, 4096, "gemini-nano-banana-3", undefined, "4K"],
    [4097, 512, "gemini-nano-banana-3", undefined, "8K"],
    [8192, 8192, "gemini-nano-banana-3", undefined, "8K"],
    [8192, 8192, "gemini-3-pro-image", undefined, "4K"],
    [512, 512, "gemini-nano-banana-3", "svg_layering", "1K"],
    [2048, 2048, "gemini-nano-banana-3", "svg_layering", "2K"],
    [4096, 4096, "gemini-nano-banana-3", "svg_layering", "2K"],
    [512, 512, "gemini-nano-banana-3", "upscale", "2K"],
    [2048, 2048, "gemini-nano-banana-3", "upscale", "2K"],
    [4096, 2048, "gemini-nano-banana-3", "upscale", "4K"],
    [8192, 4096, "gemini-nano-banana-3", "upscale", "8K"],
  ] as const)("%ix%i (%s, task=%s) maps to %s", (width, height, model, task, expected) => {
    expect(imageSize(width, height, model, task)).toBe(expected);
  });
});

describe("Interactions API", () => {
  let directory: string;
  let originalKey: string | undefined;
  let fetchMock: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

  beforeEach(async () => {
    originalKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-only-key";
    directory = await mkdtemp(join(process.env.DELTA_SCRATCH_DIR ?? import.meta.dir, ".nano-banana-test-"));
    fetchMock = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(completed));
    spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    mock.restore();
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    await rm(directory, { recursive: true, force: true });
  });

  function request() {
    const [url, init] = fetchMock.mock.calls[0];
    return { url, init, body: JSON.parse(init!.body as string) };
  }

  test("uses typed inputs, image response format, and explicit stateless storage", async () => {
    const result = await generateImage("A banana", MODEL_MAP["nano-banana-3"], 512, 512);
    expect(Buffer.from(result)).toEqual(Buffer.from(PNG, "base64"));
    const { url, init, body } = request();
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(init!.method).toBe("POST");
    expect(init!.headers).toEqual({
      "Content-Type": "application/json",
      "x-goog-api-key": "test-only-key",
    });
    expect(body).toEqual({
      model: "gemini-nano-banana-3",
      input: [{ type: "text", text: "A banana" }],
      store: false,
      response_format: { type: "image", aspect_ratio: "1:1", image_size: "1K" },
    });
  });

  test.each([
    [1024, 1024, "1K", "1:1"],
    [2048, 2048, "2K", "1:1"],
    [4096, 4096, "4K", "1:1"],
    [8192, 8192, "8K", "1:1"],
    [800, 200, "1K", "4:1"],
    [1080, 1920, "2K", "9:16"],
  ] as const)("sends %ix%i as %s, %s on nano-banana-3", async (width, height, size, ratio) => {
    await generateImage("A banana", MODEL_MAP["nano-banana-3"], width, height);
    expect(request().body.response_format).toEqual({
      type: "image", aspect_ratio: ratio, image_size: size,
    });
  });

  test.each([
    ["png", PNG_BYTES, "image/png"],
    ["jpg", JPEG, "image/jpeg"],
    ["webp", WEBP, "image/webp"],
    ["jpg", PNG_BYTES, "image/png"], // Filename does not override the encoded format.
  ] as const)("uploads %s editing input using Interactions content blocks", async (extension, bytes, mimeType) => {
    const path = join(directory, `input.${extension}`);
    await writeFile(path, bytes);
    await generateImage("Add flowers", MODEL_MAP["nano-banana-3"], 1024, 1024, path);
    expect(request().body.input).toEqual([
      { type: "image", mime_type: mimeType, data: bytes.toString("base64") },
      { type: "text", text: "Add flowers" },
    ]);
  });

  test.each([
    [[], "gemini-nano-banana-3"],
    [["--model", "nano-banana-3"], "gemini-nano-banana-3"],
    [["--model", "nano-banana-pro"], "gemini-3-pro-image"],
  ] as const)("CLI model options %j select %s and save the image", async (options, model) => {
    const output = join(directory, "nested", "output.png");
    await main(["A banana", ...options, "--output", output, "--style", "Art Deco"]);
    expect(request().body.model).toBe(model);
    expect(request().body.input[0].text).toBe("A banana. Style: Art Deco");
    expect(await readFile(output)).toEqual(Buffer.from(PNG, "base64"));
  });

  test.each(["nano-banana-2", "nano-banana-2.1", "unknown"])(
    "rejects unsupported model %s before calling Gemini",
    async (model) => {
      await expect(main(["A banana", "--model", model]))
        .rejects.toThrow(`Unknown model: ${model}. Use 'nano-banana-3' or 'nano-banana-pro'`);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  test("requests native alpha transparency with --transparent and preserves RGBA PNG", async () => {
    fetchMock.mockResolvedValue(Response.json(rgbaPngResponse));
    const output = join(directory, "icon.png");
    await main(["Isolated banana icon", "--transparent", "--output", output]);
    expect(request().body).toEqual({
      model: "gemini-nano-banana-3",
      input: [{ type: "text", text: "Isolated banana icon" }],
      store: false,
      response_format: {
        type: "image",
        aspect_ratio: "1:1",
        image_size: "1K",
        background: "transparent",
        mime_type: "image/png",
      },
    });
    expect(await readFile(output)).toEqual(RGBA_PNG_BYTES);
  });

  test("converts transparent RGBA PNG to RGBA WebP with alpha preserved", async () => {
    fetchMock.mockResolvedValue(Response.json(rgbaPngResponse));
    const output = join(directory, "icon.webp");
    await main(["Isolated banana icon", "-t", "-o", output]);
    const saved = await readFile(output);
    const meta = await sharp(saved).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.hasAlpha).toBe(true);
    expect(meta.channels).toBe(4);
  });

  test("rejects --transparent with incompatible models or formats before calling Gemini", async () => {
    await expect(main(["A banana", "--transparent", "--model", "nano-banana-pro", "-o", join(directory, "a.png")]))
      .rejects.toThrow("only supported with 'nano-banana-3'");
    await expect(main(["A banana", "--transparent", "--output", join(directory, "a.jpg")]))
      .rejects.toThrow("JPEG does not support alpha");
    await expect(main(["A banana", "-t", "--output", join(directory, "a.svg")]))
      .rejects.toThrow("cannot be combined with .svg");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("generates layered SVG when output ends in .svg", async () => {
    fetchMock.mockResolvedValue(Response.json(svgLayeringResponse));
    const output = join(directory, "badge.svg");
    await main(["Minimalist badge", "--width", "4096", "--height", "4096", "--output", output]);
    expect(request().body).toEqual({
      model: "gemini-nano-banana-3",
      input: [{ type: "text", text: "Minimalist badge" }],
      store: false,
      generation_config: { image_config: { task: "svg_layering" } },
      response_format: { type: "image", aspect_ratio: "1:1", image_size: "2K" },
    });
    expect(await readFile(output)).toEqual(SVG_BYTES);
  });

  test("rejects .svg with nano-banana-pro before calling Gemini", async () => {
    await expect(main(["Badge", "--model", "nano-banana-pro", "--output", join(directory, "badge.svg")]))
      .rejects.toThrow("only supported with 'nano-banana-3'");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("rejects svg_layering response lacking an image/svg+xml part", async () => {
    fetchMock.mockResolvedValue(Response.json(completed));
    await expect(main(["Badge", "--output", join(directory, "badge.svg")]))
      .rejects.toThrow("No SVG generated in response");
  });

  test("upscales an input image with --upscale, omitting text prompt and aspect_ratio", async () => {
    const source = join(directory, "draft.png");
    const output = join(directory, "draft-4k.png");
    await writeFile(source, PNG_BYTES);
    await main(["--upscale", "--input", source, "--width", "4096", "--output", output]);
    expect(request().body).toEqual({
      model: "gemini-nano-banana-3",
      input: [{ type: "image", mime_type: "image/png", data: PNG }],
      store: false,
      generation_config: { image_config: { task: "upscale" } },
      response_format: { type: "image", image_size: "4K" },
    });
    expect(await readFile(output)).toEqual(PNG_BYTES);
  });

  test("defaults --upscale target resolution to 2K when dimensions are omitted and supports 8K", async () => {
    const source = join(directory, "draft.png");
    await writeFile(source, PNG_BYTES);
    await main(["-u", "-i", source, "-o", join(directory, "up-2k.png")]);
    expect(request().body.response_format).toEqual({ type: "image", image_size: "2K" });

    fetchMock.mockClear();
    await main(["-u", "-i", source, "-w", "8192", "-o", join(directory, "up-8k.png")]);
    expect(request().body.response_format).toEqual({ type: "image", image_size: "8K" });
  });

  test("rejects invalid --upscale combinations before calling Gemini", async () => {
    const source = join(directory, "draft.png");
    await writeFile(source, PNG_BYTES);
    await expect(main(["--upscale", "-o", join(directory, "a.png")]))
      .rejects.toThrow("requires an input image");
    await expect(main(["--upscale", "-i", source, "--model", "nano-banana-pro", "-o", join(directory, "a.png")]))
      .rejects.toThrow("only supported with 'nano-banana-3'");
    await expect(main(["--upscale", "-i", source, "-o", join(directory, "a.svg")]))
      .rejects.toThrow("cannot be combined with .svg");
    await expect(main(["extra prompt", "--upscale", "-i", source, "-o", join(directory, "a.png")]))
      .rejects.toThrow("does not accept a text prompt or --style");
    await expect(main(["--upscale", "-i", source, "--style", "oil", "-o", join(directory, "a.png")]))
      .rejects.toThrow("does not accept a text prompt or --style");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("converts a JPEG response to a valid PNG at the exact requested path", async () => {
    fetchMock.mockResolvedValue(Response.json(jpegResponse));
    const requested = join(directory, "output.png");
    await main(["A banana", "--output", requested]);
    const saved = await readFile(requested);
    expect((await sharp(saved).metadata()).format).toBe("png");
    expect(await sharp(saved).raw().toBuffer()).toEqual(await sharp(JPEG).raw().toBuffer());
    expect(await Bun.file(join(directory, "output.jpg")).exists()).toBe(false);
    expect(console.log).toHaveBeenCalledWith(`\n✓ Image saved to: ${requested}`);
    expect(request().body.response_format).not.toHaveProperty("mime_type");
  });

  test("does not rename a PNG destination or touch a JPEG sibling", async () => {
    fetchMock.mockResolvedValue(Response.json(jpegResponse));
    const requested = join(directory, "output.png");
    const sibling = join(directory, "output.jpg");
    await writeFile(sibling, "existing image");
    await main(["A banana", "--output", requested]);
    expect(await readFile(sibling, "utf8")).toBe("existing image");
    expect((await sharp(await readFile(requested)).metadata()).format).toBe("png");
  });

  test("rejects unsupported output extensions before calling Gemini", async () => {
    await expect(main(["A banana", "--output", join(directory, "output.gif")]))
      .rejects.toThrow("Output path must end in");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("conversion failure does not overwrite the destination", async () => {
    fetchMock.mockResolvedValue(Response.json({
      status: "completed",
      steps: [{ type: "model_output", content: [{ type: "image", data: "/9j/4AAE" }] }],
    }));
    const output = join(directory, "output.png");
    await writeFile(output, "existing image");
    await expect(main(["A banana", "--output", output])).rejects.toThrow();
    expect(await readFile(output, "utf8")).toBe("existing image");
  });

  test("runs the Bun CLI end to end with a mocked HTTP transport", async () => {
    const preload = join(directory, "mock-fetch.ts");
    const captured = join(directory, "request.json");
    const output = join(directory, "cli-output.png");
    await writeFile(preload, `
      import { writeFileSync } from "fs";
      globalThis.fetch = async (url, init) => {
        writeFileSync(${JSON.stringify(captured)}, JSON.stringify({ url, body: JSON.parse(init.body) }));
        return Response.json(${JSON.stringify(rgbaPngResponse)});
      };
    `);
    const child = Bun.spawn([
      process.execPath, "--preload", preload,
      join(import.meta.dir, "../scripts/generate.ts"),
      "A banana", "--transparent", "--output", output,
    ], {
      env: { ...process.env, GEMINI_API_KEY: "test-only-key" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("Image saved to:");
    expect(await readFile(output)).toEqual(RGBA_PNG_BYTES);
    expect(JSON.parse(await readFile(captured, "utf8"))).toMatchObject({
      url: "https://generativelanguage.googleapis.com/v1beta/interactions",
      body: {
        model: "gemini-nano-banana-3",
        store: false,
        response_format: {
          type: "image",
          background: "transparent",
          mime_type: "image/png",
        },
      },
    });
  });

  test("defaults --transparent output path to ./output.png when --output is omitted", async () => {
    const preload = join(directory, "mock-fetch.ts");
    await writeFile(preload, `
      globalThis.fetch = async () => Response.json(${JSON.stringify(rgbaPngResponse)});
    `);
    const child = Bun.spawn([
      process.execPath, "--preload", preload,
      join(import.meta.dir, "../scripts/generate.ts"),
      "Isolated banana icon", "--transparent",
    ], {
      cwd: directory,
      env: { ...process.env, GEMINI_API_KEY: "test-only-key" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    expect(code, stderr).toBe(0);
    expect(stdout).toContain("Image saved to: ./output.png");
    expect(await readFile(join(directory, "output.png"))).toEqual(RGBA_PNG_BYTES);
    expect(await Bun.file(join(directory, "output.jpg")).exists()).toBe(false);
  });

  test("rejects missing credentials without sending a request", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(generateImage("A banana", MODEL_MAP["nano-banana-3"], 512, 512))
      .rejects.toThrow("GEMINI_API_KEY environment variable not set");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("surfaces HTTP API errors", async () => {
    fetchMock.mockResolvedValue(new Response("quota exceeded", { status: 429 }));
    await expect(generateImage("A banana", MODEL_MAP["nano-banana-3"], 512, 512))
      .rejects.toThrow("API request failed: 429 - quota exceeded");
  });

  test.each(["failed", "cancelled", "incomplete", "in_progress", "requires_action", undefined])(
    "does not save partial output when status is %s",
    async (status) => {
      fetchMock.mockResolvedValue(Response.json({ ...completed, status }));
      await expect(generateImage("A banana", MODEL_MAP["nano-banana-3"], 512, 512))
        .rejects.toThrow(`Image generation did not complete (status: ${status ?? "missing"})`);
    },
  );

  test.each([
    { status: "completed" },
    { status: "completed", steps: [] },
    { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "Blocked" }] }] },
    { status: "completed", steps: [{ type: "thought", content: [{ type: "image", data: PNG }] }] },
  ])("rejects a completed response without an output image: %j", async (response) => {
    fetchMock.mockResolvedValue(Response.json(response));
    await expect(generateImage("A banana", MODEL_MAP["nano-banana-3"], 512, 512))
      .rejects.toThrow("No image generated in response");
  });
});
