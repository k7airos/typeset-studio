import { validateCanvasStyle } from "./canvas-style";
import { validateTemplateAssets } from "./template";
import { getCanvasSpec } from "./geometry";
import { RASTER_DATA_URL_RE, UPLOADS_RELATIVE_PATH_RE } from "./image-magic";
import type { AspectRatioType, TypesetConfig } from "./types";

export type TemplateAssetPolicy = "host-uuid" | "uploads-relative" | "none";

export interface ValidateTemplateOptions {
  assetPolicy?: TemplateAssetPolicy;
  allowSlotless?: boolean;
}

const HOST_UUID_ASSET_RE = /^asset:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const VALID_ASPECT_RATIOS: AspectRatioType[] = [
  "wechat-cover-2.35",
  "longform-3-4",
  "square-1-1",
  "wide-16-9",
];

// 宿主默认只保存原生配置和素材身份，不允许渲染器读取用户指定路径或远程地址。
export function validateTypesetTemplateConfig(
  value: unknown,
  options?: ValidateTemplateOptions,
): TypesetConfig {
  const assetPolicy: TemplateAssetPolicy = options?.assetPolicy ?? "host-uuid";
  const allowSlotless = options?.allowSlotless ?? false;

  const fail = (reason?: string): never => {
    throw new RangeError(reason ? `Invalid Typeset template config: ${reason}` : "Invalid Typeset template config");
  };
  const object = (input: any, keys: string[]) => {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) fail();
  };
  const text = (input: any, max = 255) => {
    if (typeof input !== "string" || input.length > max) fail();
  };
  const number = (input: any, min: number, max: number) => {
    if (typeof input !== "number" || !Number.isFinite(input) || input < min || input > max) fail();
  };
  const color = (input: any) => {
    if (typeof input !== "string" || !/^#[a-f\d]{6}$/i.test(input)) fail();
  };
  const source = (input: any) => {
    if (typeof input !== "string" || !input.trim()) fail("empty image src");
    if (assetPolicy === "host-uuid") {
      if (!HOST_UUID_ASSET_RE.test(input)) fail("src must match asset:<uuid>");
      return;
    }
    if (assetPolicy === "uploads-relative") {
      if (
        HOST_UUID_ASSET_RE.test(input) ||
        (UPLOADS_RELATIVE_PATH_RE.test(input) && !input.includes("..")) ||
        RASTER_DATA_URL_RE.test(input)
      ) {
        return;
      }
      fail("src must be /uploads/<file>, asset:<uuid>, or raster base64 data URL");
    }
    // assetPolicy === "none": allow non-empty string (still reject javascript: and non-raster data URLs)
    if (/^javascript:/i.test(input.trim())) fail("unsafe javascript: src");
    if (/^data:/i.test(input) && !RASTER_DATA_URL_RE.test(input)) fail("only raster base64 data URLs are allowed");
  };
  const safe = (input: any) => {
    object(input, ["top", "right", "bottom", "left"]);
    for (const key of ["top", "right", "bottom", "left"]) number(input[key], 0, 3350);
  };
  const alignment = (input: any) => {
    if (input.textAlign !== undefined && !["left", "center", "right"].includes(input.textAlign)) fail();
    if (input.verticalAlign !== undefined && !["top", "center", "bottom"].includes(input.verticalAlign)) fail();
  };
  const image = (input: any) => {
    object(input, ["src", "fit", "position", "opacity"]);
    source(input.src);
    if (!["cover", "contain", "fill"].includes(input.fit)) fail();
    object(input.position, ["x", "y"]);
    number(input.position.x, 0, 100);
    number(input.position.y, 0, 100);
    number(input.opacity, 0, 1);
  };

  const input = value as any;
  object(input, ["id", "name", "slot", "aspectRatio", "algorithm", "theme", "typography", "footerText", "watermarkText", "chrome", "images", "coverTheme", "canvasStyle"]);
  text(input.name, 80);
  if (!input.name.trim()) fail();
  if (input.id !== undefined) text(input.id, 100);

  if (input.slot === undefined) {
    if (!allowSlotless) fail("slot is required");
    if (!VALID_ASPECT_RATIOS.includes(input.aspectRatio)) fail("invalid aspectRatio");
  } else {
    if (!["article_cover", "newspic_cover", "newspic_content"].includes(input.slot)) fail("invalid slot");
    if (input.slot === "article_cover" ? input.aspectRatio !== "wechat-cover-2.35" : !["longform-3-4", "square-1-1", "wide-16-9"].includes(input.aspectRatio)) {
      fail("aspectRatio does not match slot");
    }
  }

  const algorithm = input.algorithm;
  object(algorithm, ["baseFontSize", "scaleRatio", "lineHeightMultiplier", "obstacleGap", "targetFillRatio", "contentBottomGap", "textAlign", "verticalAlign", "safeArea"]);
  number(algorithm.baseFontSize, 8, 300);
  number(algorithm.scaleRatio, 1, 2.5);
  number(algorithm.lineHeightMultiplier, 0.7, 4);
  number(algorithm.obstacleGap, 0, 400);
  number(algorithm.targetFillRatio, 0.35, 0.95);
  number(algorithm.contentBottomGap, 0, 500);
  safe(algorithm.safeArea);
  alignment(algorithm);

  const { width, height } = getCanvasSpec(input.aspectRatio);
  if (algorithm.safeArea.left + algorithm.safeArea.right >= width || algorithm.safeArea.top + algorithm.safeArea.bottom + algorithm.contentBottomGap >= height) fail();

  object(input.theme, ["bgColor", "textColor", "headingColor", "accentColor", "quoteColor", "captionColor", "watermarkColor", "cardBg", "borderSubtle"]);
  for (const key of ["bgColor", "textColor", "accentColor", "quoteColor", "captionColor", "watermarkColor"]) color(input.theme[key]);
  for (const value of Object.values(input.theme)) color(value);

  object(input.typography, ["headingFont", "bodyFont"]);
  text(input.typography.headingFont, 100);
  text(input.typography.bodyFont, 100);
  text(input.footerText);
  text(input.watermarkText);

  if (input.chrome !== undefined) {
    object(input.chrome, ["showHeader", "showWatermark", "showPageNumber", "showFooter", "showFooterDivider", "showFooterText", "showFillRatio"]);
    if (Object.values(input.chrome).some(value => typeof value !== "boolean")) fail();
  }

  if (input.images !== undefined) {
    if (!Array.isArray(input.images) || input.images.length > 32) fail();
    const ids = new Set<string>();
    for (const item of input.images) {
      object(item, ["id", "src", "alt", "caption", "templateAssetKey", "repeatEveryPage", "x", "y", "width", "height", "captionHeight", "layoutPreset", "pageIndex", "isAbsolute", "zIndex", "rotate", "opacity", "borderRadius", "fit"]);
      text(item.id, 100);
      if (!item.id || ids.has(item.id)) fail();
      ids.add(item.id);
      source(item.src);
      text(item.alt);
      if (item.caption !== undefined) text(item.caption);
      if (item.templateAssetKey !== undefined) text(item.templateAssetKey, 100);
      for (const key of ["isAbsolute", "repeatEveryPage"]) if (item[key] !== undefined && typeof item[key] !== "boolean") fail();
      for (const key of ["x", "y", "zIndex"]) if (item[key] !== undefined) number(item[key], -3350, 6700);
      for (const key of ["width", "height"]) if (item[key] !== undefined) number(item[key], 1, 6700);
      for (const key of ["captionHeight", "borderRadius"]) if (item[key] !== undefined) number(item[key], 0, 1000);
      if (item.rotate !== undefined) number(item.rotate, -360, 360);
      if (item.opacity !== undefined) number(item.opacity, 0, 1);
      if (item.pageIndex !== undefined && (!Number.isInteger(item.pageIndex) || item.pageIndex < 1 || item.pageIndex > 50)) fail();
      if (item.fit !== undefined && item.fit !== "cover") fail();
      if (item.layoutPreset !== undefined && !["auto", "fill", "staggered", "mid-left", "mid-right", "center", "corner-soft", "custom"].includes(item.layoutPreset)) fail();
    }
    validateTemplateAssets(input.images);
  }

  if (input.canvasStyle !== undefined) {
    object(input.canvasStyle, ["fill", "pattern", "border"]);
    if (input.canvasStyle.fill) {
      const fill = input.canvasStyle.fill;
      object(fill, fill.type === "solid" ? ["type", "color"] : fill.type === "linear" ? ["type", "angle", "stops"] : ["type", "position", "stops"]);
      if (fill.position) object(fill.position, ["x", "y"]);
      if (Array.isArray(fill.stops)) for (const stop of fill.stops) object(stop, ["color", "offset"]);
    }
    if (input.canvasStyle.pattern) object(input.canvasStyle.pattern, ["pattern", "color", "opacity", "size"]);
    if (input.canvasStyle.border) object(input.canvasStyle.border, ["style", "color", "endColor", "width", "inset", "radius", "opacity"]);
  }
  validateCanvasStyle(input.canvasStyle);

  if (input.coverTheme !== undefined) {
    const cover = input.coverTheme;
    object(cover, ["id", "format", "typography", "colors", "background", "decoration", "layout"]);
    text(cover.id, 100);
    const expectedFormat = (input.slot === "article_cover" || (!input.slot && input.aspectRatio === "wechat-cover-2.35"))
      ? "wechat-cover-split"
      : "poster-3-4";
    if (cover.format !== expectedFormat) fail();
    object(cover.typography, ["title", "subtitle", "footer"]);
    for (const key of ["title", "subtitle", "footer"]) {
      const font = cover.typography[key];
      object(font, ["fontFamily", "fontSize", "minFontSize", "fontWeight", "lineHeight", "letterSpacing"]);
      text(font.fontFamily, 100);
      number(font.fontSize, 1, 500);
      number(font.minFontSize, 1, font.fontSize);
      number(font.fontWeight, 100, 900);
      number(font.lineHeight, 0.7, 4);
      number(font.letterSpacing, -20, 100);
    }
    object(cover.colors, ["text", "accent", "muted"]);
    Object.values(cover.colors).forEach(color);
    object(cover.background, ["fill", "image", "overlay"]);
    validateCanvasStyle({ fill: cover.background.fill });
    if (cover.background.image !== null) image(cover.background.image);
    if (cover.background.overlay !== null) {
      object(cover.background.overlay, ["color", "opacity"]);
      color(cover.background.overlay.color);
      number(cover.background.overlay.opacity, 0, 1);
    }
    object(cover.decoration, ["pattern", "color", "opacity", "size", "image"]);
    if (!["none", "lines", "grid", "dots", "rings", "burst"].includes(cover.decoration.pattern)) fail();
    validateCanvasStyle({ pattern: cover.decoration });
    if (cover.decoration.image !== null) image(cover.decoration.image);
    object(cover.layout, ["textAlign", "verticalAlign", "safeArea"]);
    alignment(cover.layout);
    safe(cover.layout.safeArea);
    if (cover.layout.safeArea.left + cover.layout.safeArea.right >= width || cover.layout.safeArea.top + cover.layout.safeArea.bottom + algorithm.contentBottomGap >= height) fail();
  }

  return structuredClone(input) as TypesetConfig;
}

/**
 * Non-fatal static lint warnings for template geometry, dual-crop safe zone, and fill ratio sanity.
 */
export function lintTypesetTemplateConfig(config: TypesetConfig): string[] {
  const warnings: string[] = [];
  const spec = getCanvasSpec(config.aspectRatio);
  const { safeArea, targetFillRatio, contentBottomGap } = config.algorithm;

  // Dual-crop safe zone check for WeChat 3.35:1 article cover (2350x1000 left + 1000x1000 right)
  if (config.aspectRatio === "wechat-cover-2.35") {
    if (safeArea.right < 1000) {
      warnings.push(
        `Dual-crop safe zone warning: wechat-cover-2.35 safeArea.right (${safeArea.right}px) < 1000px may cause text to overlap the right 1000x1000 1:1 thumbnail crop.`,
      );
    }
    if (config.coverTheme && config.coverTheme.layout.safeArea.right < 1000) {
      warnings.push(
        `Dual-crop safe zone warning: coverTheme.layout.safeArea.right (${config.coverTheme.layout.safeArea.right}px) < 1000px may overlap the right 1000x1000 1:1 thumbnail crop.`,
      );
    }
  }

  // Fill ratio sanity
  if (targetFillRatio < 0.45) {
    warnings.push(`Low targetFillRatio (${targetFillRatio}) may produce sparse pages with excessive whitespace.`);
  } else if (targetFillRatio > 0.92) {
    warnings.push(`High targetFillRatio (${targetFillRatio}) may crowd text close to the bottom safe area.`);
  }

  // Safe area sanity
  const stageWidth = spec.width - safeArea.left - safeArea.right;
  const stageHeight = spec.height - safeArea.top - safeArea.bottom - contentBottomGap;
  if (stageWidth < spec.width * 0.35) {
    warnings.push(`Narrow usable stage width (${stageWidth}px of ${spec.width}px); consider reducing safeArea.left/right.`);
  }
  if (stageHeight < spec.height * 0.35) {
    warnings.push(`Short usable stage height (${stageHeight}px of ${spec.height}px); consider reducing safeArea.top/bottom or contentBottomGap.`);
  }
  if (safeArea.top < 24 || safeArea.bottom < 24 || safeArea.left < 24 || safeArea.right < 24) {
    warnings.push("One or more safeArea margins are under 24px; content may appear too close to the canvas edge.");
  }

  return warnings;
}
