#!/usr/bin/env bun
/**
 * Nano Banana Generator - Generic image generation using Google's Gemini
 *
 * Usage:
 *   bun run generate.ts "your prompt" [options]
 *
 * Examples:
 *   bun run generate.ts "Art Deco logo with city skyline" --output ./logo.png --transparent
 *   bun run generate.ts "game title CITY TYCOON" --width 800 --height 200
 *   bun run generate.ts "minimalist emblem" --output ./logo.svg
 *   bun run generate.ts --upscale --input ./draft.png --width 4096 --output ./draft-4k.png
 */

import { parseArgs } from "util";
import { mkdir, writeFile, readFile } from "fs/promises";
import { dirname } from "path";
import { imageFormat, outputFormatForPath, prepareOutput } from "./image-output";

export const DEFAULT_MODEL = "nano-banana-3";

export const MODEL_MAP: Record<string, string> = {
  "nano-banana-3": "gemini-nano-banana-3",
  "nano-banana-pro": "gemini-3-pro-image",
};

export type ImageSize = "1K" | "2K" | "4K" | "8K";
export type ImageTask = "upscale" | "svg_layering";

export interface GenerateOptions {
  inputImagePath?: string;
  transparent?: boolean;
  task?: ImageTask;
}

const SUPPORTED_ASPECT_RATIOS = [
  "1:8",
  "1:4",
  "9:16",
  "2:3",
  "3:4",
  "4:5",
  "1:1",
  "5:4",
  "4:3",
  "3:2",
  "16:9",
  "21:9",
  "4:1",
  "8:1",
] as const;

function isNanoBanana3(model: string): boolean {
  return model === MODEL_MAP["nano-banana-3"];
}

function nearestAspectRatio(width: number, height: number): string {
  const requestedRatio = width / height;

  return SUPPORTED_ASPECT_RATIOS.reduce((nearest, candidate) => {
    const [candidateWidth, candidateHeight] = candidate.split(":").map(Number);
    const [nearestWidth, nearestHeight] = nearest.split(":").map(Number);
    const candidateDistance = Math.abs(Math.log(requestedRatio / (candidateWidth / candidateHeight)));
    const nearestDistance = Math.abs(Math.log(requestedRatio / (nearestWidth / nearestHeight)));

    return candidateDistance < nearestDistance ? candidate : nearest;
  });
}

export function imageSize(
  width: number,
  height: number,
  model: string = MODEL_MAP[DEFAULT_MODEL],
  task?: ImageTask
): ImageSize {
  const largestDimension = Math.max(width, height);

  if (task === "upscale") {
    if (largestDimension <= 2048) return "2K";
    if (largestDimension <= 4096) return "4K";
    return "8K";
  }

  if (task === "svg_layering") {
    if (largestDimension <= 1024) return "1K";
    return "2K";
  }

  if (largestDimension <= 1024) return "1K";
  if (largestDimension <= 2048) return "2K";
  if (largestDimension <= 4096 || !isNanoBanana3(model)) return "4K";
  return "8K";
}

function decodeBase64(data: string): ArrayBuffer {
  const binaryString = atob(data);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function generateImage(
  prompt: string,
  model: string,
  width: number,
  height: number,
  inputOrOptions?: string | GenerateOptions
): Promise<ArrayBuffer> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY environment variable not set.\n" +
        "Get one at: https://aistudio.google.com/"
    );
  }

  const options: GenerateOptions =
    typeof inputOrOptions === "string"
      ? { inputImagePath: inputOrOptions }
      : (inputOrOptions ?? {});
  const { inputImagePath, transparent = false, task } = options;

  const outputSize = imageSize(width, height, model, task);

  // Interactions uses typed content blocks, not generateContent parts.
  const input: Array<
    { type: "text"; text: string }
    | { type: "image"; mime_type: string; data: string }
  > = [];

  // If input image provided, add it first
  if (inputImagePath) {
    const imageBuffer = await readFile(inputImagePath);
    const base64Image = imageBuffer.toString("base64");
    const mimeType = `image/${imageFormat(imageBuffer)}`;
    input.push({
      type: "image",
      mime_type: mimeType,
      data: base64Image,
    });
  }

  // Upscale preserves the input image without a text prompt.
  if (task !== "upscale") {
    input.push({ type: "text", text: prompt });
  }

  const responseFormat: Record<string, string> = {
    type: "image",
    image_size: outputSize,
  };

  if (task !== "upscale") {
    responseFormat.aspect_ratio = nearestAspectRatio(width, height);
  }

  if (transparent) {
    responseFormat.background = "transparent";
    responseFormat.mime_type = "image/png";
  }

  const requestBody: Record<string, unknown> = {
    model,
    input,
    store: false,
    response_format: responseFormat,
  };

  if (task) {
    requestBody.generation_config = {
      image_config: { task },
    };
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(requestBody),
    }
  );

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`API request failed: ${response.status} - ${error}`);
  }

  const data = await response.json() as {
    status?: string;
    steps?: Array<{
      type: string;
      content?: Array<{ type: string; mime_type?: string; data?: string }>;
    }>;
  };

  if (data.status !== "completed") {
    throw new Error(`Image generation did not complete (status: ${data.status ?? "missing"})`);
  }

  // Ignore thought/tool steps; only model output contains the requested image.
  for (const step of data.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const content of step.content ?? []) {
      if (content.type !== "image" || !content.data) continue;
      const isSvgPart = (content.mime_type ?? "").toLowerCase().includes("svg");
      if (task === "svg_layering") {
        if (isSvgPart) return decodeBase64(content.data);
      } else if (!isSvgPart) {
        return decodeBase64(content.data);
      }
    }
  }

  throw new Error(
    task === "svg_layering" ? "No SVG generated in response" : "No image generated in response"
  );
}

export async function main(args = Bun.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      output: { type: "string", short: "o" },
      input: { type: "string", short: "i" },
      model: { type: "string", short: "m", default: DEFAULT_MODEL },
      width: { type: "string", short: "w" },
      height: { type: "string", short: "h" },
      transparent: { type: "boolean", short: "t", default: false },
      upscale: { type: "boolean", short: "u", default: false },
      style: { type: "string", short: "s" },
      help: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });

  if (values.help || (!values.upscale && positionals.length === 0)) {
    console.log(`
Nano Banana Generator - Create images with Google's Gemini

Usage:
  bun run generate.ts "<prompt>" [options]
  bun run generate.ts --upscale --input <path> [options]

Options:
  -o, --output <path>     Exact output path: .jpg/.jpeg, .png, .webp, or .svg
                          (default: ./output.jpg, or ./output.png with --transparent)
  -i, --input <path>      Input image for editing, SVG conversion, or upscaling
  -m, --model <model>     Model: nano-banana-3 (default) or nano-banana-pro
  -w, --width <px>        Image width (default: 512, or 2048 with --upscale)
  -h, --height <px>       Image height (default: 512, or 2048 with --upscale)
  -t, --transparent       Native RGBA alpha transparency (nano-banana-3, .png/.webp only)
  -u, --upscale           Direct upscale of --input to 2K/4K/8K (nano-banana-3 only)
  -s, --style <desc>      Add style modifier to prompt
      --help              Show this help

Examples:
  bun run generate.ts "Art Deco city logo" --output ./logo.png --transparent
  bun run generate.ts "CITY TYCOON title" --width 800 --height 200
  bun run generate.ts "Minimalist jazz poster" --output ./poster.svg
  bun run generate.ts "game concept" --model nano-banana-pro --width 2048 --height 2048
  bun run generate.ts "add flowers to grass" --input ./grass.png --output ./grass_flowers.png
  bun run generate.ts --upscale --input ./logo.png --width 4096 --output ./logo-4k.png
`);
    return;
  }

  const userPrompt = positionals.join(" ");
  const modelName = values.model || DEFAULT_MODEL;
  const modelId = MODEL_MAP[modelName];

  if (!modelId) {
    throw new Error(
      `Unknown model: ${modelName}. Use 'nano-banana-3' or 'nano-banana-pro'`
    );
  }

  const outputPath = values.output || (values.transparent ? "./output.png" : "./output.jpg");
  const format = outputFormatForPath(outputPath);
  const isSvg = format === "svg";

  if (values.transparent && !isNanoBanana3(modelId)) {
    throw new Error("Transparent backgrounds (--transparent) are only supported with 'nano-banana-3'");
  }
  if (values.transparent && format === "jpeg") {
    throw new Error("Transparent backgrounds require .png or .webp output (JPEG does not support alpha)");
  }
  if (values.transparent && isSvg) {
    throw new Error("Transparent backgrounds (--transparent) cannot be combined with .svg output");
  }
  if (isSvg && !isNanoBanana3(modelId)) {
    throw new Error("Layered SVG output (.svg) is only supported with 'nano-banana-3'");
  }
  if (values.upscale && !isNanoBanana3(modelId)) {
    throw new Error("Upscaling (--upscale) is only supported with 'nano-banana-3'");
  }
  if (values.upscale && !values.input) {
    throw new Error("Upscaling (--upscale) requires an input image (--input <path>)");
  }
  if (values.upscale && isSvg) {
    throw new Error("Upscaling (--upscale) cannot be combined with .svg output");
  }
  if (values.upscale && (positionals.length > 0 || values.style)) {
    throw new Error("Upscaling (--upscale) does not accept a text prompt or --style");
  }

  const rawWidth = values.upscale ? (values.width ?? values.height ?? "2048") : (values.width ?? "512");
  const rawHeight = values.upscale ? (values.height ?? values.width ?? "2048") : (values.height ?? "512");
  const width = parseInt(rawWidth, 10);
  const height = parseInt(rawHeight, 10);

  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error("Width and height must be positive integers");
  }

  const task: ImageTask | undefined = values.upscale
    ? "upscale"
    : isSvg
      ? "svg_layering"
      : undefined;

  // Build full prompt
  let prompt = userPrompt;
  if (values.style) {
    prompt = `${prompt}. Style: ${values.style}`;
  }

  const output = await prepareOutput(outputPath);
  const resolvedSize = imageSize(width, height, modelId, task);

  console.log(values.upscale ? `Upscaling image...` : `Generating image...`);
  if (!values.upscale) {
    console.log(`Prompt: ${userPrompt}`);
  }
  console.log(`Model: ${modelName}`);
  if (task) {
    console.log(`Task: ${task}`);
  }
  if (values.transparent) {
    console.log(`Background: transparent`);
  }
  if (values.upscale) {
    console.log(`Target size: ${resolvedSize}`);
  } else {
    console.log(
      `Requested size: ${width}x${height} (API: ${nearestAspectRatio(width, height)}, ${resolvedSize})`
    );
  }
  console.log(`Output: ${output.path}`);

  if (values.input) {
    console.log(`Input: ${values.input}`);
  }

  const imageData = await generateImage(prompt, modelId, width, height, {
    inputImagePath: values.input,
    transparent: values.transparent,
    task,
  });
  const bytes = await output.encode(imageData);

  // Convert and validate before touching the destination. Never rename the path.
  await mkdir(dirname(output.path), { recursive: true });
  await writeFile(output.path, bytes);
  console.log(`\n✓ Image saved to: ${output.path}`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`\n✗ Error: ${error}`);
    process.exitCode = 1;
  });
}
