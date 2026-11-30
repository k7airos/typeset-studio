import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { Hono } from "hono";
import { resolveDataDir } from "../../core/data-dir";
import { ALLOWED_RASTER_EXT_MIME, detectRasterImageMime } from "../../core/image-magic";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB

function ensureUploadDir(): string {
  const dir = join(resolveDataDir(), "uploads");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export const uploadRouter = new Hono();

uploadRouter.post("/", async (c) => {
  const body = await c.req.parseBody();
  const file = body["file"];

  if (!file || typeof file === "string") {
    return c.json({ ok: false, error: "No file provided" }, 400);
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json({ ok: false, error: "File exceeds maximum upload size of 10 MiB" }, 413);
  }

  const originalName = file.name || "";
  const ext = extname(originalName).toLowerCase();
  const expectedMime = ALLOWED_RASTER_EXT_MIME[ext];
  if (!expectedMime) {
    return c.json(
      { ok: false, error: "Unsupported file extension. Allowed: .png, .jpg, .jpeg, .webp, .gif" },
      400,
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    return c.json({ ok: false, error: "File exceeds maximum upload size of 10 MiB" }, 413);
  }

  const detectedMime = detectRasterImageMime(buffer);
  if (!detectedMime || detectedMime !== expectedMime) {
    return c.json(
      { ok: false, error: "Invalid image file content: magic bytes do not match allowed raster format" },
      400,
    );
  }

  const uploadDir = ensureUploadDir();
  const safeExt = ext.slice(1);
  const safeFilename = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${safeExt}`;
  const filePath = join(uploadDir, safeFilename);

  writeFileSync(filePath, buffer);

  const url = `/uploads/${safeFilename}`;
  return c.json({
    ok: true,
    url,
    filename: safeFilename,
    originalName,
    size: buffer.byteLength,
  });
});
