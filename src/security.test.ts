import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeLoadImage } from "./core/canvas-renderer";
import { getDefaultConfig, runTypeset } from "./core/engine";
import { scanLocalFonts } from "./core/font-loader";
import { getOrGenerateAdminKey, verifyAdminKey } from "./server/auth";
import { app } from "./server/index";
import { typesetStudioAdapter } from "./adapter";

describe("Security hardening regressions", () => {
  const adminKey = getOrGenerateAdminKey();
  const authHeaders = {
    "Content-Type": "application/json",
    "x-admin-key": adminKey,
  };

  let tempDir: string;
  let validPngBytes: Buffer;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), "typeset-sec-test-"));
    validPngBytes = createCanvas(8, 8).toBuffer("image/png");
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("safeLoadImage enforces upload containment, blocks symlinks/traversal/remote/SVG data URLs", async () => {
    const fakeDataDir = join(tempDir, "data-dir");
    const uploadsDir = join(fakeDataDir, "uploads");
    const outsideDir = join(tempDir, "outside");
    mkdirSync(uploadsDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const validUpload = join(uploadsDir, "ok.png");
    const outsidePng = join(outsideDir, "secret.png");
    writeFileSync(validUpload, validPngBytes);
    writeFileSync(outsidePng, validPngBytes);
    symlinkSync(outsidePng, join(uploadsDir, "escaped.png"));

    const strictOpts = { dataDir: fakeDataDir, allowRemote: false, allowedAssetDirs: [] as string[] };

    // Valid upload loads
    expect(await safeLoadImage("/uploads/ok.png", strictOpts)).not.toBeNull();
    // Valid raster data URL loads
    const pngDataUrl = `data:image/png;base64,${validPngBytes.toString("base64")}`;
    expect(await safeLoadImage(pngDataUrl, strictOpts)).not.toBeNull();

    // Blocked: SVG data URL, traversal, symlink escape, absolute path, remote URL, file://
    expect(await safeLoadImage("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", strictOpts)).toBeNull();
    expect(await safeLoadImage("/uploads/../outside/secret.png", strictOpts)).toBeNull();
    expect(await safeLoadImage("/uploads/escaped.png", strictOpts)).toBeNull();
    expect(await safeLoadImage(outsidePng, strictOpts)).toBeNull();
    expect(await safeLoadImage("http://169.254.169.254/latest/meta-data/", strictOpts)).toBeNull();
    expect(await safeLoadImage(`file://${outsidePng}`, strictOpts)).toBeNull();

    // Explicit allowedAssetDirs allows only files inside that dir
    expect(
      await safeLoadImage(outsidePng, { dataDir: fakeDataDir, allowRemote: false, allowedAssetDirs: [outsideDir] }),
    ).not.toBeNull();
  });

  it("rejects untrusted image src values inside body.result on /api/render/png and /api/render/export", async () => {
    const baseResult = runTypeset({ markdown: "# Test", config: getDefaultConfig() });
    baseResult.pages[0]!.images = [
      {
        id: "evil",
        src: "/etc/passwd",
        alt: "evil",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      },
    ];

    for (const endpoint of ["/api/render/png", "/api/render/export"]) {
      const res = await app.request(endpoint, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ result: baseResult }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("Untrusted image source");
    }
  });

  it("enforces upload extension allowlist, magic bytes, and size limits", async () => {
    // Reject .svg
    const svgForm = new FormData();
    svgForm.append("file", new File(["<svg onload=alert(1)></svg>"], "xss.svg", { type: "image/svg+xml" }));
    const svgRes = await app.request("/api/upload", { method: "POST", headers: { "x-admin-key": adminKey }, body: svgForm });
    expect(svgRes.status).toBe(400);

    // Reject .html
    const htmlForm = new FormData();
    htmlForm.append("file", new File(["<html><body>hi</body></html>"], "page.html", { type: "text/html" }));
    const htmlRes = await app.request("/api/upload", { method: "POST", headers: { "x-admin-key": adminKey }, body: htmlForm });
    expect(htmlRes.status).toBe(400);

    // Reject non-PNG bytes disguised as .png
    const fakePngForm = new FormData();
    fakePngForm.append("file", new File(["<script>alert(1)</script>"], "fake.png", { type: "image/png" }));
    const fakeRes = await app.request("/api/upload", { method: "POST", headers: { "x-admin-key": adminKey }, body: fakePngForm });
    expect(fakeRes.status).toBe(400);
  });

  it("hardens /fonts/:filename and font-loader symlink containment", async () => {
    const traversal = await app.request("/fonts/..%2Fpackage.json");
    expect(traversal.status).toBe(400);

    const nonFont = await app.request("/fonts/fonts.json");
    expect(nonFont.status).toBe(400);

    // Symlink escape inside public/fonts is skipped by scanLocalFonts
    const fakeCwd = join(tempDir, "font-cwd");
    const fontDir = join(fakeCwd, "public", "fonts");
    mkdirSync(fontDir, { recursive: true });
    const outsideFont = join(tempDir, "outside.ttf");
    writeFileSync(outsideFont, Buffer.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    symlinkSync(outsideFont, join(fontDir, "escaped.ttf"));

    const scanned = scanLocalFonts({ refresh: true, cwd: fakeCwd });
    expect(scanned.some((f) => f.filename === "escaped.ttf")).toBe(false);
    // Restore cache to real cwd
    scanLocalFonts({ refresh: true });
  });

  it("uses timing-safe admin key comparison, removes ?key= auth, and protects /api/fonts?refresh=1", async () => {
    expect(verifyAdminKey(adminKey, adminKey)).toBe(true);
    expect(verifyAdminKey("wrong-key", adminKey)).toBe(false);
    expect(verifyAdminKey("", adminKey)).toBe(false);

    // ?key= query parameter must NOT authenticate
    const queryAuthRes = await app.request(`/api/templates?key=${encodeURIComponent(adminKey)}`);
    expect(queryAuthRes.status).toBe(401);

    // Public /api/fonts omits raw path
    const publicFonts = await app.request("/api/fonts");
    expect(publicFonts.status).toBe(200);
    const fontsJson = await publicFonts.json();
    for (const font of fontsJson.fonts) {
      expect("path" in font).toBe(false);
    }

    // /api/fonts?refresh=1 requires auth
    const unauthRefresh = await app.request("/api/fonts?refresh=1");
    expect(unauthRefresh.status).toBe(401);

    const authRefresh = await app.request("/api/fonts?refresh=1", { headers: { "x-admin-key": adminKey } });
    expect(authRefresh.status).toBe(200);
  });

  it("renderRemoteBatch rejects files outside allowed roots and non-raster files", async () => {
    const outDir = join(tempDir, "remote-out");
    mkdirSync(outDir, { recursive: true });
    const textFileInOut = join(outDir, "not-an-image.png");
    writeFileSync(textFileInOut, "plain text not png", "utf-8");

    const previousUrl = process.env.TYPESET_STUDIO_URL;
    const previousKey = process.env.TYPESET_ADMIN_KEY;
    process.env.TYPESET_STUDIO_URL = "http://127.0.0.1:9";
    process.env.TYPESET_ADMIN_KEY = adminKey;
    try {
      // Out-of-root path (e.g. /etc/hosts) must be rejected before fetch
      await expect(
        typesetStudioAdapter.render({
          route: "wechat-article",
          outputDir: outDir,
          title: "Test",
          bodyText: "",
          bodyImages: [{ marker: "m1", path: "/etc/hosts" }],
          state: { route: {} },
        }),
      ).rejects.toThrow("outside allowed asset directories");

      // Non-raster magic bytes inside outputDir must be rejected before fetch
      await expect(
        typesetStudioAdapter.render({
          route: "wechat-article",
          outputDir: outDir,
          title: "Test",
          bodyText: "",
          bodyImages: [{ marker: "m1", path: textFileInOut }],
          state: { route: {} },
        }),
      ).rejects.toThrow("raster image bytes");
    } finally {
      if (previousUrl === undefined) delete process.env.TYPESET_STUDIO_URL;
      else process.env.TYPESET_STUDIO_URL = previousUrl;
      if (previousKey === undefined) delete process.env.TYPESET_ADMIN_KEY;
      else process.env.TYPESET_ADMIN_KEY = previousKey;
    }
  });
});
