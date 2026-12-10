import sharp from "sharp";

// Real decodable images, not signature-only stubs: conversion tests exercise codecs.
const pixels = Buffer.from([
  255, 0, 0, 0, 255, 0, 0, 0, 255,
  240, 180, 60, 120, 50, 200, 40, 80, 160,
]);
const rgbaPixels = Buffer.from([
  255, 0, 0, 0, 0, 255, 0, 128, 0, 0, 255, 255,
  240, 180, 60, 255, 120, 50, 200, 64, 40, 80, 160, 0,
]);
const input = () => sharp(pixels, { raw: { width: 3, height: 2, channels: 3 } });
const rgbaInput = () => sharp(rgbaPixels, { raw: { width: 3, height: 2, channels: 4 } });

export const PNG_BYTES = await input().png().toBuffer();
export const PNG = PNG_BYTES.toString("base64");
export const RGBA_PNG_BYTES = await rgbaInput().png().toBuffer();
export const RGBA_PNG = RGBA_PNG_BYTES.toString("base64");
export const JPEG = await input().jpeg({ quality: 95 }).toBuffer();
export const WEBP = await input().webp({ lossless: true }).toBuffer();
export const SVG_TEXT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="badge"><circle cx="50" cy="50" r="40" fill="#d4af37"/><text x="50" y="55">BANANA</text></g></svg>`;
export const SVG_BYTES = Buffer.from(SVG_TEXT, "utf8");
export const SVG_BASE64 = SVG_BYTES.toString("base64");

export const completed = {
  status: "completed",
  steps: [
    { type: "thought", content: [{ type: "image", data: "not-output" }] },
    { type: "model_output", content: [{ type: "text", text: "Here is your image." }] },
    { type: "model_output", content: [{ type: "image", mime_type: "image/png", data: PNG }] },
  ],
};

export const jpegResponse = {
  status: "completed",
  steps: [{
    type: "model_output",
    content: [{ type: "image", mime_type: "image/jpeg", data: JPEG.toString("base64") }],
  }],
};

export const rgbaPngResponse = {
  status: "completed",
  steps: [{
    type: "model_output",
    content: [{ type: "image", mime_type: "image/png", data: RGBA_PNG }],
  }],
};

export const svgLayeringResponse = {
  status: "completed",
  steps: [
    { type: "thought", content: [{ type: "image", mime_type: "image/svg+xml", data: Buffer.from("<svg></svg>").toString("base64") }] },
    {
      type: "model_output",
      content: [
        { type: "image", mime_type: "image/png", data: PNG },
        { type: "image", mime_type: "image/svg+xml", data: SVG_BASE64 },
      ],
    },
  ],
};
