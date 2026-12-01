import { describe, expect, it } from "bun:test";
import { createArticleCoverConfig } from "./article-cover";
import { renderPageToCanvas } from "./canvas-renderer";
import { getDefaultConfig, runTypeset } from "./engine";
import { registerServerFonts } from "./font-loader";
import type { TypesetConfig } from "./types";

registerServerFonts();

function parseFontSize(font: string | undefined): number {
  const match = font?.match(/(\d+(?:\.\d+)?)px/);
  return match ? Number(match[1]) : 0;
}

function countNonBgPixelsInRightCrop(canvas: Awaited<ReturnType<typeof renderPageToCanvas>>, bgHex: string): number {
  const rBg = parseInt(bgHex.slice(1, 3), 16);
  const gBg = parseInt(bgHex.slice(3, 5), 16);
  const bBg = parseInt(bgHex.slice(5, 7), 16);
  const ctx = canvas.getContext("2d");
  const { data } = ctx.getImageData(2350, 0, 1000, 1000);
  let nonBg = 0;
  for (let i = 0; i < data.length; i += 4) {
    const dr = Math.abs(data[i]! - rBg);
    const dg = Math.abs(data[i + 1]! - gBg);
    const db = Math.abs(data[i + 2]! - bBg);
    if (dr > 12 || dg > 12 || db > 12) {
      nonBg++;
    }
  }
  return nonBg;
}

function createSwissPaperConfig(): TypesetConfig {
  const base = getDefaultConfig("wechat-cover-2.35");
  return {
    ...base,
    id: "tpl_swiss_paper_test",
    name: "Swiss Paper Test",
    slot: "article_cover",
    algorithm: {
      ...base.algorithm,
      baseFontSize: 58,
      scaleRatio: 1.32,
      lineHeightMultiplier: 1.48,
      targetFillRatio: 0.92,
      contentBottomGap: 0,
      textAlign: "left",
      verticalAlign: "center",
      safeArea: { top: 210, right: 1310, bottom: 200, left: 170 },
    },
    theme: {
      ...base.theme,
      bgColor: "#f6f3ec",
      textColor: "#181715",
      headingColor: "#181715",
    },
    typography: {
      headingFont: "Alimama ShuHeiTi",
      bodyFont: "MiSans",
    },
  };
}

describe("cover title-only auto-boost", () => {
  it("boosts title-only swiss-paper cover H1 from 133px to >=175px with 0 bleed into 1:1 crop", async () => {
    const config = createSwissPaperConfig();
    const res = runTypeset({
      markdown: "# 用 Agent 自动化排版与生成配图模板",
      config,
    });

    expect(res.pageCount).toBe(1);
    const h1Size = parseFontSize(res.pages[0]?.lines[0]?.font);
    expect(h1Size).toBeGreaterThanOrEqual(175);
    expect(res.pages[0]!.lines.length).toBeLessThanOrEqual(3);

    const canvas = await renderPageToCanvas(res.pages[0]!, res.canvasSpec, res.config, res.pageCount, {
      allowRemote: false,
    });
    expect(countNonBgPixelsInRightCrop(canvas, "#f6f3ec")).toBe(0);
  });

  it("keeps exact configured font sizes when description text is present", () => {
    const config = createSwissPaperConfig();
    const res = runTypeset({
      markdown: "# 用 Agent 自动化排版与生成配图模板\n告别手工调样式，用声明式配置与双裁切视觉自检一分钟出图",
      config,
    });

    expect(res.pageCount).toBe(1);
    const headingLine = res.pages[0]!.lines.find((line) => line.className.includes("heading"));
    const bodyLine = res.pages[0]!.lines.find((line) => !line.className.includes("heading"));
    expect(parseFontSize(headingLine?.font)).toBe(133);
    expect(parseFontSize(bodyLine?.font)).toBe(58);
  });

  it("handles short and long title-only covers cleanly in 1 page with 0 bleed into 1:1 crop", async () => {
    const config = getDefaultConfig("wechat-cover-2.35");

    for (const title of [
      "# AI 排版实战",
      "# 从零搭建一套零浏览器依赖的公众号自动化排版与双裁切封面系统",
    ]) {
      const res = runTypeset({ markdown: title, config });
      expect(res.pageCount).toBe(1);
      expect(res.pages[0]!.lines.length).toBeGreaterThanOrEqual(1);
      expect(res.pages[0]!.lines.length).toBeLessThanOrEqual(3);

      const canvas = await renderPageToCanvas(res.pages[0]!, res.canvasSpec, res.config, res.pageCount, {
        allowRemote: false,
      });
      expect(countNonBgPixelsInRightCrop(canvas, "#ffffff")).toBe(0);
    }
  });

  it("does not override fixed coverTheme typography", () => {
    const coverThemeConfig = createArticleCoverConfig({
      id: "11111111-1111-4111-8111-111111111111",
      name: "Fixed Cover Theme",
      controls: {
        backgroundColor: "#ffffff",
        titleColor: "#111111",
        fontSize: 120,
        textAlign: "left",
        safePadding: 120,
      },
      assetId: "22222222-2222-4222-8222-222222222222",
    });

    const res = runTypeset({
      markdown: "# 固定主题标题",
      config: coverThemeConfig,
    });

    expect(res.pageCount).toBe(1);
    expect(parseFontSize(res.pages[0]?.lines[0]?.font)).toBe(120);
  });

  it("returns centered, clean poster defaults for getDefaultConfig('longform-3-4', 'newspic_cover')", () => {
    const cfg = getDefaultConfig("longform-3-4", "newspic_cover");
    expect(cfg.algorithm.baseFontSize).toBeGreaterThanOrEqual(56);
    expect(cfg.algorithm.textAlign).toBe("center");
    expect(cfg.algorithm.verticalAlign).toBe("center");
    expect(cfg.chrome?.showHeader).toBe(false);
    expect(cfg.chrome?.showFooter).toBe(false);
    expect(cfg.chrome?.showPageNumber).toBe(false);
  });

  it("boosts title-only 3:4 newspic covers across short/medium/long titles while preserving title+desc and newspic_content", () => {
    const swissNewspic: TypesetConfig = {
      ...getDefaultConfig("longform-3-4", "newspic_cover"),
      id: "tpl_swiss_paper_newspic_test",
      name: "Swiss Newspic Test",
      slot: "newspic_cover",
      algorithm: {
        ...getDefaultConfig("longform-3-4", "newspic_cover").algorithm,
        baseFontSize: 48,
        scaleRatio: 1.28,
        lineHeightMultiplier: 1.48,
        targetFillRatio: 0.92,
        contentBottomGap: 0,
        textAlign: "left",
        verticalAlign: "top",
        safeArea: { top: 360, right: 96, bottom: 260, left: 96 },
      },
      typography: {
        headingFont: "Alimama ShuHeiTi",
        bodyFont: "MiSans",
      },
    };

    const medium = runTypeset({ markdown: "# 用 Agent 自动化排版与生成配图模板", config: swissNewspic });
    expect(medium.pageCount).toBe(1);
    expect(medium.pages[0]!.lines.length).toBeLessThanOrEqual(5);
    expect(parseFontSize(medium.pages[0]?.lines[0]?.font)).toBeGreaterThanOrEqual(140);
    expect(medium.pages[0]!.lines[medium.pages[0]!.lines.length - 1]!.text.trim().length).toBeGreaterThan(1);

    const short = runTypeset({ markdown: "# AI 排版实战", config: swissNewspic });
    expect(short.pageCount).toBe(1);
    expect(short.pages[0]!.lines.length).toBeLessThanOrEqual(5);
    expect(parseFontSize(short.pages[0]?.lines[0]?.font)).toBeGreaterThanOrEqual(195);

    const long = runTypeset({
      markdown: "# 从零搭建一套零浏览器依赖的公众号自动化排版与双裁切封面系统",
      config: swissNewspic,
    });
    expect(long.pageCount).toBe(1);
    expect(long.pages[0]!.lines.length).toBeLessThanOrEqual(5);
    expect(parseFontSize(long.pages[0]?.lines[0]?.font)).toBeGreaterThanOrEqual(108);
    expect(long.pages[0]!.lines[long.pages[0]!.lines.length - 1]!.text.trim().length).toBeGreaterThan(1);

    const withDesc = runTypeset({
      markdown: "# 用 Agent 自动化排版与生成配图模板\n告别手工调样式，用声明式配置与视觉自检一分钟出图",
      config: swissNewspic,
    });
    expect(withDesc.pageCount).toBe(1);
    const headingLine = withDesc.pages[0]!.lines.find((l) => l.className.includes("heading"));
    const bodyLine = withDesc.pages[0]!.lines.find((l) => !l.className.includes("heading"));
    expect(parseFontSize(headingLine?.font)).toBe(101);
    expect(parseFontSize(bodyLine?.font)).toBe(48);

    // newspic_content must NOT auto-boost even when given a single heading
    const contentCfg: TypesetConfig = {
      ...getDefaultConfig("longform-3-4"),
      slot: "newspic_content",
    };
    const contentRes = runTypeset({ markdown: "# 仅标题正文页", config: contentCfg });
    expect(parseFontSize(contentRes.pages[0]?.lines[0]?.font)).toBe(78);
  });
});
