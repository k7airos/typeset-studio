import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI_PATH = resolve(import.meta.dir, "cli.ts");

function runCliSubprocess(args: string[], env?: Record<string, string>) {
  const proc = Bun.spawnSync(["bun", "run", CLI_PATH, ...args], {
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = new TextDecoder().decode(proc.stdout);
  const stderr = new TextDecoder().decode(proc.stderr);
  return { exitCode: proc.exitCode, stdout, stderr };
}

describe("typeset CLI", () => {
  let workDir: string;
  let dataDir: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "typeset-cli-test-"));
    dataDir = join(workDir, "data");
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("inspect prints specs, slots, presets, style enums, fonts without path, and dataDir", () => {
    const res = runCliSubprocess(["inspect", "--data-dir", dataDir, "--json"]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.canvasSpecs["wechat-cover-2.35"].width).toBe(3350);
    expect(payload.slots).toEqual(["article_cover", "newspic_cover", "newspic_content"]);
    expect(Array.isArray(payload.builtinPresets)).toBe(true);
    expect(payload.canvasStyleEnums.fillTypes).toEqual(["solid", "linear", "radial"]);
    expect(payload.canvasStyleEnums.patterns).toContain("grid");
    expect(payload.canvasStyleEnums.borders).toContain("corners");
    expect(payload.dataDir).toBe(dataDir);
    for (const font of payload.fonts) {
      expect("path" in font).toBe(false);
    }
  });

  it("init scaffolds a valid wechat-cover-2.35 template with safeArea.right >= 1000 and validates cleanly", () => {
    const outFile = join(workDir, "cover-tpl.json");
    const initRes = runCliSubprocess([
      "init",
      "--out",
      outFile,
      "--slot",
      "article_cover",
      "--id",
      "tpl_cli_cover_1",
      "--name",
      "CLI Cover Template",
    ]);
    expect(initRes.exitCode).toBe(0);
    const initJson = JSON.parse(initRes.stdout);
    expect(initJson.ok).toBe(true);
    expect(initJson.id).toBe("tpl_cli_cover_1");
    expect(initJson.aspectRatio).toBe("wechat-cover-2.35");

    const written = JSON.parse(readFileSync(outFile, "utf-8"));
    expect(written.algorithm.safeArea.right).toBeGreaterThanOrEqual(1000);

    const valRes = runCliSubprocess(["validate", "--file", outFile]);
    expect(valRes.exitCode).toBe(0);
    const valJson = JSON.parse(valRes.stdout);
    expect(valJson.ok).toBe(true);
    expect(valJson.id).toBe("tpl_cli_cover_1");
    expect(valJson.warnings).toEqual([]);
  });

  it("validate exits non-zero with JSON error on invalid template", () => {
    const badFile = join(workDir, "bad-tpl.json");
    writeFileSync(badFile, JSON.stringify({ name: "bad", slot: "article_cover", aspectRatio: "longform-3-4" }), "utf-8");
    const res = runCliSubprocess(["validate", "--file", badFile]);
    expect(res.exitCode).toBe(1);
    const payload = JSON.parse(res.stdout);
    expect(payload.ok).toBe(false);
    expect(typeof payload.error).toBe("string");
  });

  it("templates save, list, and set-slot work against isolated --data-dir", () => {
    const tplFile = join(workDir, "cover-tpl.json");
    const saveRes = runCliSubprocess(["templates", "save", "--file", tplFile, "--data-dir", dataDir]);
    expect(saveRes.exitCode).toBe(0);
    expect(JSON.parse(saveRes.stdout).id).toBe("tpl_cli_cover_1");

    const setRes = runCliSubprocess([
      "templates",
      "set-slot",
      "--slot",
      "article_cover",
      "--template",
      "tpl_cli_cover_1",
      "--account",
      "default",
      "--data-dir",
      dataDir,
    ]);
    expect(setRes.exitCode).toBe(0);
    expect(JSON.parse(setRes.stdout).templateId).toBe("tpl_cli_cover_1");

    const listRes = runCliSubprocess(["templates", "list", "--data-dir", dataDir]);
    expect(listRes.exitCode).toBe(0);
    const listJson = JSON.parse(listRes.stdout);
    expect(listJson.ok).toBe(true);
    expect(listJson.slotDefaults.article_cover).toBe("tpl_cli_cover_1");
    expect(listJson.templates.some((t: { id: string }) => t.id === "tpl_cli_cover_1")).toBe(true);
  });

  it("render writes cover.png and --crop-guides (2350x1000, 1000x1000, 3350x1000) headlessly", () => {
    const outDir = join(workDir, "render-cover");
    const res = runCliSubprocess([
      "render",
      "--template",
      "tpl_cli_cover_1",
      "--text",
      "# CLI 无头封面测试\n纯 Skia 渲染",
      "--highlights",
      "无头封面",
      "--out-dir",
      outDir,
      "--data-dir",
      dataDir,
      "--crop-guides",
    ]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.ok).toBe(true);
    expect(payload.aspectRatio).toBe("wechat-cover-2.35");
    expect(payload.pageCount).toBe(1);
    expect(payload.pages[0].path).toBe(join(outDir, "cover.png"));
    expect(existsSync(payload.pages[0].path)).toBe(true);

    // Verify crop guide files exist and have exact PNG dimensions
    expect(payload.cropGuides).toBeDefined();
    const wideBuf = readFileSync(payload.cropGuides.wide);
    const squareBuf = readFileSync(payload.cropGuides.square);
    const overlayBuf = readFileSync(payload.cropGuides.overlay);
    expect(wideBuf.readUInt32BE(16)).toBe(2350);
    expect(wideBuf.readUInt32BE(20)).toBe(1000);
    expect(squareBuf.readUInt32BE(16)).toBe(1000);
    expect(squareBuf.readUInt32BE(20)).toBe(1000);
    expect(overlayBuf.readUInt32BE(16)).toBe(3350);
    expect(overlayBuf.readUInt32BE(20)).toBe(1000);
  });

  it("render writes page-01.png for longform-3-4 templates from file path", () => {
    const lfFile = join(workDir, "longform-tpl.json");
    const initRes = runCliSubprocess([
      "init",
      "--out",
      lfFile,
      "--slot",
      "newspic_content",
      "--aspect-ratio",
      "longform-3-4",
      "--id",
      "tpl_cli_lf_1",
    ]);
    expect(initRes.exitCode).toBe(0);

    const outDir = join(workDir, "render-lf");
    const res = runCliSubprocess([
      "render",
      "--template",
      lfFile,
      "--text",
      "# 长图文第一页\n这里是正文内容。",
      "--out-dir",
      outDir,
      "--data-dir",
      dataDir,
    ]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.ok).toBe(true);
    expect(payload.pages[0].path).toBe(join(outDir, "page-01.png"));
    expect(existsSync(payload.pages[0].path)).toBe(true);
  });

  it("keeps long CJK H1 completely inside the left 2350px wide-crop with zero bleed into 1:1 right crop", async () => {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const outDir = join(workDir, "render-cover-bleed");
    const res = runCliSubprocess([
      "render",
      "--template",
      "tpl_cli_cover_1",
      "--text",
      "# 用 Agent 自动化排版与生成配图模板",
      "--out-dir",
      outDir,
      "--data-dir",
      dataDir,
      "--crop-guides",
    ]);
    expect(res.exitCode).toBe(0);
    const payload = JSON.parse(res.stdout);
    expect(payload.ok).toBe(true);
    expect(payload.cropGuides).toBeDefined();

    // Decode 1000x1000 right crop and verify every pixel equals pure white background (#ffffff)
    const sqImg = await loadImage(payload.cropGuides.square);
    const sqCanvas = createCanvas(sqImg.width, sqImg.height);
    const sqCtx = sqCanvas.getContext("2d");
    sqCtx.drawImage(sqImg, 0, 0);
    const pixels = sqCtx.getImageData(0, 0, sqImg.width, sqImg.height).data;
    let nonBgPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== 255 || pixels[i + 1] !== 255 || pixels[i + 2] !== 255) {
        nonBgPixels++;
      }
    }
    expect(nonBgPixels).toBe(0);
  });

  it("omits slot when init is called for standalone square-1-1 or wide-16-9 without --slot", () => {
    for (const aspect of ["square-1-1", "wide-16-9"] as const) {
      const outFile = join(workDir, `standalone-${aspect}.json`);
      const initRes = runCliSubprocess(["init", "--out", outFile, "--aspect-ratio", aspect]);
      expect(initRes.exitCode).toBe(0);
      const written = JSON.parse(readFileSync(outFile, "utf-8"));
      expect("slot" in written).toBe(false);
      expect(written.aspectRatio).toBe(aspect);

      const valRes = runCliSubprocess(["validate", "--file", outFile]);
      expect(valRes.exitCode).toBe(0);
      expect(JSON.parse(valRes.stdout).ok).toBe(true);
    }
  });

  it("scaffolds centered poster defaults when init is called with --slot newspic_cover", () => {
    const outFile = join(workDir, "newspic-cover-init.json");
    const initRes = runCliSubprocess(["init", "--out", outFile, "--slot", "newspic_cover"]);
    expect(initRes.exitCode).toBe(0);
    const written = JSON.parse(readFileSync(outFile, "utf-8"));
    expect(written.slot).toBe("newspic_cover");
    expect(written.aspectRatio).toBe("longform-3-4");
    expect(written.algorithm.verticalAlign).toBe("center");
    expect(written.algorithm.textAlign).toBe("center");
    expect(written.algorithm.baseFontSize).toBeGreaterThanOrEqual(56);
    expect(written.chrome.showFooter).toBe(false);

    const valRes = runCliSubprocess(["validate", "--file", outFile]);
    expect(valRes.exitCode).toBe(0);
    expect(JSON.parse(valRes.stdout).ok).toBe(true);
  });
});
