import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { drawPageToContext } from "./canvas-draw";
import { resolveDataDir } from "./data-dir";
import { registerServerFonts } from "./font-loader";
import {
  RASTER_DATA_URL_RE,
  resolveContainedRealPath,
  resolveUploadPath,
} from "./image-magic";
import { CanvasSpec, FlowPage, TypesetConfig, TypesetResult } from "./types";

export { resolveCanvasFont, resolveCanvasFontFamily, drawPageToContext } from "./canvas-draw";
export { registerServerFonts, scanLocalFonts, type LocalFontInfo } from "./font-loader";

export interface RenderImageOptions {
  dataDir?: string;
  allowedAssetDirs?: string[];
  allowRemote?: boolean;
  getImage?: (src: string) => Promise<any | null>;
}

// Preload and register any project-local fonts into Skia at server startup
registerServerFonts();

/**
 * Safely loads an image from a raster data URL, contained `/uploads/*` path,
 * explicitly allowed local asset directory, or remote URL (only when allowed).
 */
export async function safeLoadImage(
  src: string,
  options?: RenderImageOptions,
): Promise<any | null> {
  if (!src || typeof src !== "string") return null;
  if (options?.getImage) {
    return options.getImage(src);
  }

  const dataDir = options?.dataDir ?? resolveDataDir();
  const isStrictMode = options !== undefined;
  const allowRemote = options?.allowRemote ?? !isStrictMode;
  const allowedAssetDirs = options?.allowedAssetDirs;

  try {
    // 1. Raster base64 data URLs only (reject SVG/HTML data URLs)
    if (src.startsWith("data:")) {
      if (!RASTER_DATA_URL_RE.test(src)) {
        console.warn(`[canvas-renderer] Blocked non-raster data URL`);
        return null;
      }
      return await loadImage(src);
    }

    // 2. /uploads/* or uploads/* contained strictly inside <dataDir>/uploads
    if (src.startsWith("/uploads/") || src.startsWith("uploads/")) {
      const realPath = resolveUploadPath(src, dataDir);
      if (!realPath) {
        console.warn(`[canvas-renderer] Blocked or missing upload path "${src}"`);
        return null;
      }
      return await loadImage(realPath);
    }

    // 3. Remote http(s) URLs
    if (/^https?:\/\//i.test(src)) {
      if (!allowRemote) {
        console.warn(`[canvas-renderer] Blocked remote image URL "${src}"`);
        return null;
      }
      return await loadImage(src);
    }

    // 4. Local absolute filesystem paths
    if (isAbsolute(src)) {
      if (allowedAssetDirs !== undefined) {
        if (allowedAssetDirs.length === 0) {
          console.warn(`[canvas-renderer] Blocked absolute image path "${src}"`);
          return null;
        }
        for (const rootDir of allowedAssetDirs) {
          const contained = resolveContainedRealPath(src, rootDir, false);
          if (contained) {
            return await loadImage(contained);
          }
        }
        console.warn(`[canvas-renderer] Blocked absolute path outside allowedAssetDirs "${src}"`);
        return null;
      }
      // Backward-compatible default when no options are passed by internal/library callers
      if (!isStrictMode && existsSync(src)) {
        return await loadImage(src);
      }
      return null;
    }

    // 5. Reject file:// and arbitrary relative/unrecognized schemes in strict mode
    if (isStrictMode || /^file:/i.test(src)) {
      console.warn(`[canvas-renderer] Blocked unsupported image source "${src}"`);
      return null;
    }

    return await loadImage(src);
  } catch (err) {
    console.warn(`[canvas-renderer] Warning: Failed to load image "${src}":`, err);
    return null;
  }
}

export function createSafeLoadImage(options?: RenderImageOptions): (src: string) => Promise<any | null> {
  return (src: string) => safeLoadImage(src, options);
}

/**
 * Renders a single FlowPage onto a canvas using @napi-rs/canvas on the server.
 */
export async function renderPageToCanvas(
  page: FlowPage,
  spec: CanvasSpec,
  config: TypesetConfig,
  totalPageCount: number = 1,
  imageOptions?: RenderImageOptions,
): Promise<Canvas> {
  const canvas = createCanvas(spec.width, spec.height);
  const ctx = canvas.getContext("2d");

  await drawPageToContext(ctx, {
    page,
    spec,
    config,
    totalPageCount,
    getImage: createSafeLoadImage(imageOptions),
    isServer: true,
  });

  return canvas;
}

/**
 * Renders a single FlowPage into a high-resolution PNG Buffer.
 */
export async function renderPageToPng(
  page: FlowPage,
  spec: CanvasSpec,
  config: TypesetConfig,
  totalPageCount: number = 1,
  imageOptions?: RenderImageOptions,
): Promise<Buffer> {
  const canvas = await renderPageToCanvas(page, spec, config, totalPageCount, imageOptions);
  return canvas.toBuffer("image/png");
}

/**
 * Renders an entire TypesetResult into an array of PNG Buffers.
 */
export async function renderTypesetResultToPngs(
  result: TypesetResult,
  imageOptions?: RenderImageOptions,
): Promise<Array<{ pageNumber: number; buffer: Buffer }>> {
  const { pages, canvasSpec, config, pageCount } = result;
  const outputs: Array<{ pageNumber: number; buffer: Buffer }> = [];

  for (const page of pages) {
    const buffer = await renderPageToPng(page, canvasSpec, config, pageCount, imageOptions);
    outputs.push({
      pageNumber: page.pageNumber,
      buffer,
    });
  }

  return outputs;
}
