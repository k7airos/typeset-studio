import { existsSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context, Next } from "hono";

const ENV_PATH = resolve(process.cwd(), ".env");

let cachedAdminKey: string | null = null;

export function getOrGenerateAdminKey(): string {
  if (cachedAdminKey) return cachedAdminKey;

  // Check process.env
  if (process.env.TYPESET_ADMIN_KEY && process.env.TYPESET_ADMIN_KEY.trim().length > 0) {
    cachedAdminKey = process.env.TYPESET_ADMIN_KEY.trim();
    return cachedAdminKey;
  }

  // Check .env file
  if (existsSync(ENV_PATH)) {
    const envContent = readFileSync(ENV_PATH, "utf-8");
    const match = envContent.match(/^TYPESET_ADMIN_KEY=(.+)$/m);
    if (match && match[1]?.trim()) {
      cachedAdminKey = match[1].trim();
      return cachedAdminKey;
    }
  }

  // Generate a new secure key
  const randomSuffix = randomBytes(24).toString("hex");
  const newKey = `tsk_${randomSuffix}`;

  try {
    let existingEnv = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf-8") : "";
    if (!existingEnv.endsWith("\n") && existingEnv.length > 0) existingEnv += "\n";
    existingEnv += `TYPESET_ADMIN_KEY=${newKey}\n`;
    writeFileSync(ENV_PATH, existingEnv, "utf-8");
  } catch (err) {
    console.error("Failed to write ADMIN_KEY to .env:", err);
  }

  cachedAdminKey = newKey;
  return newKey;
}

/**
 * Constant-time admin key comparison via SHA-256 digests + crypto.timingSafeEqual.
 */
export function verifyAdminKey(provided: unknown, expected: string = getOrGenerateAdminKey()): boolean {
  if (typeof provided !== "string" || !provided || !expected) return false;
  const providedHash = createHash("sha256").update(provided, "utf8").digest();
  const expectedHash = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedHash, expectedHash);
}

export async function authMiddleware(c: Context, next: Next) {
  const adminKey = getOrGenerateAdminKey();

  // Extract key from header or Bearer auth only (no ?key= query parameter)
  const headerKey = c.req.header("x-admin-key");
  const authHeader = c.req.header("authorization");
  const bearerKey = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

  const providedKey = headerKey || bearerKey;

  if (!verifyAdminKey(providedKey, adminKey)) {
    return c.json(
      {
        ok: false,
        error: "Unauthorized",
        message: "Invalid or missing X-Admin-Key. Please provide the superadmin key in headers or settings.",
      },
      401,
    );
  }

  return next();
}

// 仅真实回环连接且来源为本机网页时允许自动取钥。
export function isLocalRequest(c: Context): boolean {
  if (c.req.header("forwarded") || c.req.header("x-forwarded-for") || c.req.header("x-forwarded-host")) return false;
  const peer = c.env?.peerAddress;
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)) return false;
  const isLoopback = (value: string) => {
    try {
      return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
    } catch {
      return false;
    }
  };
  return isLoopback(c.req.url) && isLoopback(`http://${c.req.header("host") || ""}`) &&
    (!c.req.header("origin") || isLoopback(c.req.header("origin")!));
}
