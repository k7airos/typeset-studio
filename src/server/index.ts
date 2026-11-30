import { existsSync, mkdirSync } from "node:fs";
import { extname, join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { authMiddleware, getOrGenerateAdminKey, isLocalRequest, verifyAdminKey } from "./auth";
import { renderRouter } from "./routes/render";
import { templatesRouter } from "./routes/templates";
import { uploadRouter } from "./routes/upload";
import { fontsRouter } from "./routes/fonts";
import { resolveDataDir } from "../core/data-dir";
import { scanLocalFonts } from "../core/font-loader";

export const app = new Hono();

const SAFE_FONT_FILENAME_RE = /^[a-zA-Z0-9._-]+\.(ttf|otf|woff2|woff)$/i;
const FONT_MIME_BY_EXT: Record<string, string> = {
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

// Health check (public)
app.get("/api/health", (c) => {
  return c.json({
    status: "ok",
    name: "Typeset Studio Server",
    version: "0.4.1",
    time: new Date().toISOString(),
  });
});

// Discovered project-local fonts (public read; refresh=1 protected inside router)
app.route("/api/fonts", fontsRouter);

// Verify auth key (public check, constant-time)
app.post("/api/auth/verify", async (c) => {
  const body = await c.req.json<{ key?: string }>();
  const adminKey = getOrGenerateAdminKey();
  const isValid = verifyAdminKey(body?.key, adminKey);
  return c.json({ ok: isValid });
});

// Get active admin key for seamless local development
app.get("/api/auth/current-key", (c) => {
  if (!isLocalRequest(c)) return c.json({ ok: false, isLocal: false }, 403);
  const adminKey = getOrGenerateAdminKey();
  return c.json({
    ok: true,
    key: adminKey,
    isLocal: true,
  });
});

// Protected API routes
app.use("/api/templates*", authMiddleware);
app.use("/api/upload*", authMiddleware);
app.use("/api/render*", authMiddleware);

app.route("/api/templates", templatesRouter);
app.route("/api/upload", uploadRouter);
app.route("/api/render", renderRouter);

// Static uploads serving with strict sandbox CSP + nosniff
const initialUploadDir = join(resolveDataDir(), "uploads");
if (!existsSync(initialUploadDir)) {
  try {
    mkdirSync(initialUploadDir, { recursive: true });
  } catch {
    // Ignore in read-only environments
  }
}
app.use("/uploads/*", async (c, next) => {
  const handler = serveStatic({ root: resolveDataDir() });
  const res = await handler(c, next);
  const target = res ?? c.res;
  if (target) {
    const headers = new Headers(target.headers);
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
    headers.set("X-Content-Type-Options", "nosniff");
    c.res = new Response(target.body, {
      status: target.status,
      statusText: target.statusText,
      headers,
    });
  }
});

// Static local font serving — strict filename allowlist + scanLocalFonts() lookup
app.get("/fonts/:filename", (c) => {
  const filename = c.req.param("filename");
  if (!SAFE_FONT_FILENAME_RE.test(filename) || filename.includes("..")) {
    return c.json({ ok: false, error: "Invalid font filename" }, 400);
  }
  const matched = scanLocalFonts().find((font) => font.filename === filename);
  if (!matched || !existsSync(matched.path)) {
    return c.notFound();
  }
  const file = Bun.file(matched.path);
  const mime = FONT_MIME_BY_EXT[extname(matched.filename).toLowerCase()] || "application/octet-stream";
  return new Response(file, {
    headers: {
      "Content-Type": mime,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
});

// Production: serve built static files from dist/
const DIST_DIR = join(process.cwd(), "dist");
if (existsSync(DIST_DIR)) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("/*", serveStatic({ path: "./dist/index.html" }));
} else {
  app.get("/", (c) => {
    return c.html(`
      <!doctype html>
      <html>
        <head><title>Typeset Studio</title></head>
        <body style="background:#0a0a0a;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
          <div style="text-align:center;">
            <h2>Typeset Studio Server is running!</h2>
            <p style="color:#888;">Web assets are compiling. Run <code>bun run build</code> to produce production assets, or run <code>bun run dev</code> for Vite HMR.</p>
          </div>
        </body>
      </html>
    `);
  });
}

const PORT = Number(process.env.PORT || 4890);
getOrGenerateAdminKey();

console.log(`
┌────────────────────────────────────────────────────────┐
│               ⚡ Typeset Studio Server                 │
├────────────────────────────────────────────────────────┤
│  Web URL:    http://localhost:${PORT}                   │
│  Protected:  X-Admin-Key header required               │
└────────────────────────────────────────────────────────┘
`);

export default {
  hostname: process.env.TYPESET_HOST || "127.0.0.1",
  port: PORT,
  fetch: (request: Request, server: Bun.Server<undefined>) =>
    app.fetch(request, { peerAddress: server.requestIP(request)?.address }),
};
