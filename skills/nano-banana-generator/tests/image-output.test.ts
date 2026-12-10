import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import { imageFormat, prepareOutput, validateSvg } from "../scripts/image-output";
import converterPackage from "../scripts/converter/package.json";
import skillPackage from "../package.json";
import { JPEG, PNG_BYTES, RGBA_PNG_BYTES, SVG_BYTES, WEBP } from "./fixtures";

test("repository and standalone converter manifests pin the same Sharp version", () => {
  expect(converterPackage.dependencies.sharp).toBe(skillPackage.dependencies.sharp);
});

describe("encoded format detection", () => {
  test.each([
    [JPEG, "jpeg"],
    [PNG_BYTES, "png"],
    [WEBP, "webp"],
  ] as const)("detects real image signatures", (bytes, expected) => {
    expect(imageFormat(bytes)).toBe(expected);
  });

  test.each([
    Buffer.alloc(0),
    Buffer.from([0xff, 0xd8]),
    Buffer.from("not an image"),
    Buffer.from("RIFF\x04\x00\x00\x00WAVE", "binary"),
  ])("rejects unrecognized image data", (bytes) => {
    expect(() => imageFormat(bytes)).toThrow("Unrecognized generated image format");
  });
});

describe("SVG validation", () => {
  test.each([
    SVG_BYTES,
    Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n${SVG_BYTES.toString("utf8")}`, "utf8"),
    Buffer.from(`\uFEFF<!-- layered -->\n${SVG_BYTES.toString("utf8")}`, "utf8"),
  ])("accepts valid SVG payloads", (bytes) => {
    expect(validateSvg(bytes)).toEqual(bytes);
  });

  test.each([
    Buffer.alloc(0),
    PNG_BYTES,
    Buffer.from("<html><body>not svg</body></html>"),
    Buffer.from("<svg>unclosed"),
  ])("rejects non-SVG payloads", (bytes) => {
    expect(() => validateSvg(bytes)).toThrow("Unrecognized SVG payload");
  });
});

describe("output encoding", () => {
  for (const [source, bytes] of [["jpeg", JPEG], ["png", PNG_BYTES], ["webp", WEBP]] as const) {
    test.each(["jpeg", "png", "webp"] as const)(`${source} to %s honors the destination format`, async (target) => {
      const path = `assets/logo.${target}`;
      const output = await prepareOutput(path);
      const encoded = await output.encode(Uint8Array.from(bytes).buffer);
      expect(output.path).toBe(path);
      expect(imageFormat(encoded)).toBe(target);
      const metadata = await sharp(encoded).metadata();
      expect(metadata.format).toBe(target);
      expect([metadata.width, metadata.height]).toEqual([3, 2]);
      // Decode the entire output, not just the header.
      const decoded = await sharp(encoded).raw().toBuffer();
      expect(decoded.length).toBe(3 * 2 * 3);
      if (target === source) expect(encoded).toEqual(bytes); // No native recompression.
      if (target === "png") {
        expect(decoded).toEqual(await sharp(bytes).raw().toBuffer()); // Lossless conversion.
      }
    });
  }

  test("preserves alpha transparency for RGBA PNG native and WebP conversion", async () => {
    const pngOut = await prepareOutput("assets/icon.png");
    const pngEncoded = await pngOut.encode(Uint8Array.from(RGBA_PNG_BYTES).buffer);
    expect(pngEncoded).toEqual(RGBA_PNG_BYTES);

    const webpOut = await prepareOutput("assets/icon.webp");
    const webpEncoded = await webpOut.encode(Uint8Array.from(RGBA_PNG_BYTES).buffer);
    const meta = await sharp(webpEncoded).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.hasAlpha).toBe(true);
    expect(meta.channels).toBe(4);
    const raw = await sharp(webpEncoded).raw().toBuffer();
    expect(raw.length).toBe(3 * 2 * 4);
    expect(raw[3]).toBe(0); // Transparent corner pixel stays transparent.
  });

  test("validates and preserves SVG output without raster conversion", async () => {
    const output = await prepareOutput("assets/logo.svg");
    expect(output.format).toBe("svg");
    const encoded = await output.encode(Uint8Array.from(SVG_BYTES).buffer);
    expect(encoded).toEqual(SVG_BYTES);
    await expect(output.encode(Uint8Array.from(PNG_BYTES).buffer))
      .rejects.toThrow("Unrecognized SVG payload");
  });

  test.each([
    "output.jpg", "output.jpeg", "output.JPG", "output.JPEG",
    "output.PNG", "output.webp", "output.svg", "output.SVG",
  ])(
    "preserves the exact requested path %s",
    async (path) => expect((await prepareOutput(path)).path).toBe(path),
  );

  test.each(["output", "output.gif", "output.bmp"])("rejects unsupported destination %s", async (path) => {
    await expect(prepareOutput(path)).rejects.toThrow("Output path must end in");
  });

  test("rejects invalid source bytes before conversion", async () => {
    await expect((await prepareOutput("output.png")).encode(Uint8Array.from([1, 2, 3]).buffer))
      .rejects.toThrow("Unrecognized generated image format");
  });
});
