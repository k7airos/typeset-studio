import { existsSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

export type RasterImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

export const ALLOWED_RASTER_EXT_MIME: Record<string, RasterImageMime> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export const RASTER_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
export const UPLOADS_RELATIVE_PATH_RE = /^\/?uploads\/[a-zA-Z0-9._-]+$/;

/**
 * Inspects file magic bytes and returns the detected raster image MIME type,
 * or null if the buffer is not a supported raster format (PNG, JPEG, WebP, GIF).
 */
export function detectRasterImageMime(bytes: Uint8Array): RasterImageMime | null {
  if (!bytes || bytes.length < 3) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Resolves `targetPath` via realpathSync and verifies it resides inside `rootDir`
 * (strictly inside when `allowEqual` is false). Returns the resolved real path, or null.
 */
export function resolveContainedRealPath(
  targetPath: string,
  rootDir: string,
  allowEqual = false,
): string | null {
  try {
    const resolvedRoot = resolve(rootDir);
    const resolvedTarget = resolve(targetPath);
    if (!existsSync(resolvedRoot) || !existsSync(resolvedTarget)) return null;
    const realRoot = realpathSync(resolvedRoot);
    const realTarget = realpathSync(resolvedTarget);
    if (allowEqual && realTarget === realRoot) return realTarget;
    if (realTarget.startsWith(realRoot + sep)) return realTarget;
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates that a `/uploads/*` or `uploads/*` path stays strictly inside `<dataDir>/uploads`
 * lexically (and via realpathSync when the file exists).
 */
export function resolveUploadPath(src: string, dataDir: string): string | null {
  if (!src.startsWith("/uploads/") && !src.startsWith("uploads/")) return null;
  const uploadsRoot = resolve(dataDir, "uploads");
  const candidate = resolve(dataDir, src.replace(/^\/+/, ""));
  if (!candidate.startsWith(uploadsRoot + sep)) return null;
  return resolveContainedRealPath(candidate, uploadsRoot, false);
}

/**
 * Lexical check for whether a `/uploads/*` or `uploads/*` path is structurally safe
 * (even if the target file has not been written yet).
 */
export function isSafeUploadSrc(src: string, dataDir: string): boolean {
  if (!src.startsWith("/uploads/") && !src.startsWith("uploads/")) return false;
  if (src.includes("\0")) return false;
  const uploadsRoot = resolve(dataDir, "uploads");
  const candidate = resolve(dataDir, src.replace(/^\/+/, ""));
  if (!candidate.startsWith(uploadsRoot + sep)) return false;
  if (existsSync(candidate)) {
    return resolveContainedRealPath(candidate, uploadsRoot, false) !== null;
  }
  return true;
}
