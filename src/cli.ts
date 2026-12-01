#!/usr/bin/env bun
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { renderPageToCanvas } from "./core/canvas-renderer";
import { BORDER_LABELS, PATTERN_LABELS } from "./core/canvas-style";
import { resolveDataDir } from "./core/data-dir";
import { getDefaultConfig, runTypeset } from "./core/engine";
import { registerServerFonts, scanLocalFonts } from "./core/font-loader";
import { CANVAS_SPECS } from "./core/geometry";
import { BUILTIN_PRESETS } from "./core/presets";
import { applyTemplateImages } from "./core/template";
import {
  assertValidAccount,
  assertValidTemplateId,
  assertValidTemplateSlot,
  findTemplate,
  getSlotDefaults,
  listTemplates,
  saveTemplate,
  setSlotDefault,
  VALID_TEMPLATE_SLOTS,
} from "./core/template-store";
import type { AspectRatioType, FlowImage, TemplateSlot, TypesetConfig } from "./core/types";
import {
  lintTypesetTemplateConfig,
  validateTypesetTemplateConfig,
  type TemplateAssetPolicy,
} from "./core/validate-config";

const VALID_ASPECT_RATIOS: readonly AspectRatioType[] = [
  "wechat-cover-2.35",
  "longform-3-4",
  "square-1-1",
  "wide-16-9",
];

const VALID_ASSET_POLICIES: readonly TemplateAssetPolicy[] = [
  "uploads-relative",
  "host-uuid",
  "none",
];

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string[]>;
  booleans: Set<string>;
}

const BOOLEAN_FLAGS = new Set(["json", "crop-guides", "help", "h"]);

function parseCliArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string[]> = {};
  const booleans = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("-")) {
      positional.push(token);
      continue;
    }
    if (token === "-h" || token === "--help") {
      booleans.add("help");
      continue;
    }
    const stripped = token.replace(/^--?/, "");
    const eqIdx = stripped.indexOf("=");
    if (eqIdx !== -1) {
      const key = stripped.slice(0, eqIdx);
      const val = stripped.slice(eqIdx + 1);
      (flags[key] ??= []).push(val);
      continue;
    }
    if (BOOLEAN_FLAGS.has(stripped)) {
      booleans.add(stripped);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      booleans.add(stripped);
    } else {
      (flags[stripped] ??= []).push(next);
      i++;
    }
  }

  return { positional, flags, booleans };
}

function getFlag(parsed: ParsedArgs, name: string): string | undefined {
  const list = parsed.flags[name];
  return list && list.length > 0 ? list[list.length - 1] : undefined;
}

function getMultiFlag(parsed: ParsedArgs, name: string): string[] {
  return parsed.flags[name] ?? [];
}

function parseAssetPolicy(raw: string | undefined, fallback: TemplateAssetPolicy = "uploads-relative"): TemplateAssetPolicy {
  if (!raw) return fallback;
  if ((VALID_ASSET_POLICIES as readonly string[]).includes(raw)) {
    return raw as TemplateAssetPolicy;
  }
  throw new RangeError(`Invalid --asset-policy '${raw}'. Allowed: ${VALID_ASSET_POLICIES.join(", ")}`);
}

function printJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

function failJson(error: unknown, exitCode = 1): never {
  const message = error instanceof Error ? error.message : String(error);
  printJson({ ok: false, error: message });
  process.exit(exitCode);
}

function generateCropGuides(
  sourceCanvas: Canvas,
  config: TypesetConfig,
  outDir: string,
): { wide: string; square: string; overlay: string } {
  const wideCanvas = createCanvas(2350, 1000);
  const wideCtx = wideCanvas.getContext("2d");
  wideCtx.drawImage(sourceCanvas, 0, 0, 2350, 1000, 0, 0, 2350, 1000);
  const widePath = join(outDir, "cover-crop-2.35x1.png");
  writeFileSync(widePath, wideCanvas.toBuffer("image/png"));

  const squareCanvas = createCanvas(1000, 1000);
  const squareCtx = squareCanvas.getContext("2d");
  squareCtx.drawImage(sourceCanvas, 2350, 0, 1000, 1000, 0, 0, 1000, 1000);
  const squarePath = join(outDir, "cover-crop-1x1.png");
  writeFileSync(squarePath, squareCanvas.toBuffer("image/png"));

  const overlayCanvas = createCanvas(3350, 1000);
  const overlayCtx = overlayCanvas.getContext("2d");
  overlayCtx.drawImage(sourceCanvas, 0, 0);

  // Draw 2.35:1 vs 1:1 vertical crop divider at x = 2350
  overlayCtx.save();
  overlayCtx.strokeStyle = "#ef4444";
  overlayCtx.lineWidth = 4;
  overlayCtx.setLineDash([16, 12]);
  overlayCtx.beginPath();
  overlayCtx.moveTo(2350, 0);
  overlayCtx.lineTo(2350, 1000);
  overlayCtx.stroke();

  // Draw safe-area bounding box
  const { safeArea, contentBottomGap } = config.algorithm;
  const safeW = Math.max(0, 3350 - safeArea.left - safeArea.right);
  const safeH = Math.max(0, 1000 - safeArea.top - safeArea.bottom - contentBottomGap);
  overlayCtx.strokeStyle = "#10b981";
  overlayCtx.lineWidth = 3;
  overlayCtx.setLineDash([10, 8]);
  overlayCtx.strokeRect(safeArea.left, safeArea.top, safeW, safeH);

  // Labels
  overlayCtx.setLineDash([]);
  overlayCtx.fillStyle = "rgba(0, 0, 0, 0.72)";
  overlayCtx.fillRect(24, 24, 340, 44);
  overlayCtx.fillRect(2374, 24, 290, 44);
  overlayCtx.fillStyle = "#ffffff";
  overlayCtx.font = "bold 24px sans-serif";
  overlayCtx.fillText("2.35:1 Wide Crop (2350x1000)", 38, 54);
  overlayCtx.fillText("1:1 Square (1000x1000)", 2388, 54);
  overlayCtx.restore();

  const overlayPath = join(outDir, "cover-guides.png");
  writeFileSync(overlayPath, overlayCanvas.toBuffer("image/png"));

  return { wide: widePath, square: squarePath, overlay: overlayPath };
}

async function cmdInspect(parsed: ParsedArgs): Promise<void> {
  const dataDir = getFlag(parsed, "data-dir") ? resolve(getFlag(parsed, "data-dir")!) : resolveDataDir();
  const fonts = scanLocalFonts().map(({ path: _path, ...publicFont }) => publicFont);

  printJson({
    canvasSpecs: CANVAS_SPECS,
    slots: [...VALID_TEMPLATE_SLOTS],
    builtinPresets: BUILTIN_PRESETS,
    canvasStyleEnums: {
      fillTypes: ["solid", "linear", "radial"],
      patterns: Object.keys(PATTERN_LABELS),
      borders: Object.keys(BORDER_LABELS),
    },
    fonts,
    dataDir,
  });
}

async function cmdInit(parsed: ParsedArgs): Promise<void> {
  const outFlag = getFlag(parsed, "out");
  if (!outFlag) {
    throw new RangeError("Missing required flag: --out <file>");
  }

  const presetId = getFlag(parsed, "preset");
  const slotFlag = getFlag(parsed, "slot");
  const validatedSlot = slotFlag ? assertValidTemplateSlot(slotFlag) : undefined;
  const aspectFlag = getFlag(parsed, "aspect-ratio");
  const idFlag = getFlag(parsed, "id");
  const nameFlag = getFlag(parsed, "name");

  let config: TypesetConfig;

  if (presetId) {
    const preset = BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      throw new RangeError(`Unknown builtin preset '${presetId}'`);
    }
    config = structuredClone(preset);
    // Strip external placeholder images so the scaffold validates under uploads-relative
    if (Array.isArray(config.images)) {
      config.images = config.images.filter((img) => !/^https?:\/\//i.test(img.src));
    }
  } else {
    let aspectRatio: AspectRatioType;
    if (aspectFlag) {
      if (!(VALID_ASPECT_RATIOS as readonly string[]).includes(aspectFlag)) {
        throw new RangeError(`Invalid --aspect-ratio '${aspectFlag}'. Allowed: ${VALID_ASPECT_RATIOS.join(", ")}`);
      }
      aspectRatio = aspectFlag as AspectRatioType;
    } else if (validatedSlot === "article_cover") {
      aspectRatio = "wechat-cover-2.35";
    } else {
      aspectRatio = "longform-3-4";
    }
    config = getDefaultConfig(aspectRatio, validatedSlot);
  }

  if (aspectFlag) {
    if (!(VALID_ASPECT_RATIOS as readonly string[]).includes(aspectFlag)) {
      throw new RangeError(`Invalid --aspect-ratio '${aspectFlag}'. Allowed: ${VALID_ASPECT_RATIOS.join(", ")}`);
    }
    config.aspectRatio = aspectFlag as AspectRatioType;
  }

  if (validatedSlot) {
    config.slot = validatedSlot;
    if (config.slot === "article_cover" && !aspectFlag) {
      config.aspectRatio = "wechat-cover-2.35";
    }
  } else if (!config.slot) {
    if (config.aspectRatio === "wechat-cover-2.35") {
      config.slot = "article_cover";
    } else if (config.aspectRatio === "longform-3-4") {
      config.slot = "newspic_content";
    }
    // For standalone square-1-1 / wide-16-9 without --slot, keep slot omitted
  }

  // Ensure dual-crop safe zone on WeChat 3.35:1 article cover
  if (config.aspectRatio === "wechat-cover-2.35" && config.algorithm.safeArea.right < 1000) {
    config.algorithm.safeArea = {
      ...config.algorithm.safeArea,
      right: 1080,
    };
  }

  const finalId = idFlag
    ? assertValidTemplateId(idFlag)
    : `tpl_custom_${Date.now().toString(36)}`;
  config.id = finalId;
  if (nameFlag) {
    config.name = nameFlag;
  } else if (!config.name || config.name === "默认样式") {
    config.name = `Custom ${config.slot ?? config.aspectRatio} template`;
  }

  // Validate scaffold before writing
  const validated = validateTypesetTemplateConfig(config, {
    assetPolicy: "uploads-relative",
    allowSlotless: config.slot === undefined,
  });
  const warnings = lintTypesetTemplateConfig(validated);

  const outPath = resolve(outFlag);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(validated, null, 2)}\n`, "utf-8");

  printJson({
    ok: true,
    out: outPath,
    id: validated.id,
    name: validated.name,
    slot: validated.slot ?? null,
    aspectRatio: validated.aspectRatio,
    warnings,
  });
}

async function cmdValidate(parsed: ParsedArgs): Promise<void> {
  const fileFlag = getFlag(parsed, "file");
  if (!fileFlag) {
    throw new RangeError("Missing required flag: --file <file>");
  }
  const assetPolicy = parseAssetPolicy(getFlag(parsed, "asset-policy"), "uploads-relative");
  const filePath = resolve(fileFlag);
  if (!existsSync(filePath)) {
    throw new RangeError(`File not found: ${filePath}`);
  }

  const raw = JSON.parse(readFileSync(filePath, "utf-8"));
  if (raw && typeof raw === "object" && "id" in raw && (raw as { id?: unknown }).id !== undefined) {
    assertValidTemplateId((raw as { id?: unknown }).id);
  }
  const validated = validateTypesetTemplateConfig(raw, {
    assetPolicy,
    allowSlotless: assetPolicy !== "host-uuid",
  });
  const warnings = lintTypesetTemplateConfig(validated);

  printJson({
    ok: true,
    id: validated.id ?? null,
    aspectRatio: validated.aspectRatio,
    slot: validated.slot ?? null,
    warnings,
  });
}

async function cmdRender(parsed: ParsedArgs): Promise<void> {
  const templateFlag = getFlag(parsed, "template");
  const markdownFlag = getFlag(parsed, "markdown");
  const textFlag = getFlag(parsed, "text");
  const outDirFlag = getFlag(parsed, "out-dir");

  if (!templateFlag) throw new RangeError("Missing required flag: --template <id-or-path>");
  if (!markdownFlag && textFlag === undefined) {
    throw new RangeError("Provide either --markdown <file> or --text <str>");
  }
  if (!outDirFlag) throw new RangeError("Missing required flag: --out-dir <dir>");

  const dataDir = getFlag(parsed, "data-dir") ? resolve(getFlag(parsed, "data-dir")!) : resolveDataDir();
  const allowedAssetDirs = getMultiFlag(parsed, "allow-asset-dir").map((dir) => resolve(dir));
  const cropGuidesEnabled = parsed.booleans.has("crop-guides");

  // Load template from path or store
  let config: TypesetConfig | null = null;
  const possiblePath = resolve(templateFlag);
  if (existsSync(possiblePath) && templateFlag.endsWith(".json")) {
    config = JSON.parse(readFileSync(possiblePath, "utf-8")) as TypesetConfig;
  } else {
    config = findTemplate(templateFlag, dataDir);
    if (!config && existsSync(possiblePath)) {
      config = JSON.parse(readFileSync(possiblePath, "utf-8")) as TypesetConfig;
    }
  }
  if (!config) {
    throw new RangeError(`Template '${templateFlag}' not found`);
  }

  const markdown = markdownFlag ? readFileSync(resolve(markdownFlag), "utf-8") : textFlag!;
  const highlightsRaw = getFlag(parsed, "highlights");
  const highlightWords = highlightsRaw
    ? highlightsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  let userImages: FlowImage[] = [];
  const imagesFlag = getFlag(parsed, "images");
  if (imagesFlag) {
    const parsedImages = JSON.parse(readFileSync(resolve(imagesFlag), "utf-8"));
    if (!Array.isArray(parsedImages)) {
      throw new RangeError("--images file must contain a JSON array of FlowImage objects");
    }
    userImages = parsedImages as FlowImage[];
  }

  const effectiveImages = applyTemplateImages(userImages, config.images);

  registerServerFonts();

  const result = runTypeset({
    markdown,
    images: effectiveImages,
    config,
    highlightWords,
  });

  const outDir = resolve(outDirFlag);
  mkdirSync(outDir, { recursive: true });

  const imageOptions = {
    dataDir,
    allowedAssetDirs,
    allowRemote: false,
  };

  const renderedPages: Array<{
    pageNumber: number;
    path: string;
    width: number;
    height: number;
    fillRatio: number;
    textBottom: number;
    effectiveHeadingFont: string | null;
  }> = [];

  let firstCanvas: Canvas | null = null;

  for (const page of result.pages) {
    const canvas = await renderPageToCanvas(
      page,
      result.canvasSpec,
      result.config,
      result.pageCount,
      imageOptions,
    );
    if (page.pageNumber === 1) firstCanvas = canvas;

    const filename =
      result.canvasSpec.id === "wechat-cover-2.35" && result.pageCount === 1
        ? "cover.png"
        : `page-${String(page.pageNumber).padStart(2, "0")}.png`;
    const filePath = join(outDir, filename);
    writeFileSync(filePath, canvas.toBuffer("image/png"));

    renderedPages.push({
      pageNumber: page.pageNumber,
      path: filePath,
      width: result.canvasSpec.width,
      height: result.canvasSpec.height,
      fillRatio: page.fillRatio,
      textBottom: page.textBottom,
      effectiveHeadingFont: page.lines[0]?.font ?? null,
    });
  }

  let cropGuides: { wide: string; square: string; overlay: string } | undefined;
  if (cropGuidesEnabled && result.canvasSpec.id === "wechat-cover-2.35" && firstCanvas) {
    cropGuides = generateCropGuides(firstCanvas, result.config, outDir);
  }

  printJson({
    ok: true,
    templateId: config.id ?? null,
    aspectRatio: result.canvasSpec.id,
    pageCount: result.pageCount,
    pages: renderedPages,
    ...(cropGuides ? { cropGuides } : {}),
  });
}

async function cmdTemplates(parsed: ParsedArgs): Promise<void> {
  const sub = parsed.positional[1];
  const dataDir = getFlag(parsed, "data-dir") ? resolve(getFlag(parsed, "data-dir")!) : resolveDataDir();

  if (sub === "list") {
    const templates = listTemplates(dataDir);
    printJson({
      ok: true,
      dataDir,
      count: templates.length,
      slotDefaults: getSlotDefaults("default", dataDir),
      templates: templates.map((t) => ({
        id: t.id ?? null,
        name: t.name,
        slot: t.slot ?? null,
        aspectRatio: t.aspectRatio,
      })),
    });
    return;
  }

  if (sub === "save") {
    const fileFlag = getFlag(parsed, "file");
    if (!fileFlag) throw new RangeError("Missing required flag: --file <file>");
    const assetPolicy = parseAssetPolicy(getFlag(parsed, "asset-policy"), "uploads-relative");
    const filePath = resolve(fileFlag);
    if (!existsSync(filePath)) throw new RangeError(`File not found: ${filePath}`);

    const raw = JSON.parse(readFileSync(filePath, "utf-8")) as TypesetConfig;
    const saved = saveTemplate(raw, {
      dataDir,
      assetPolicy,
      allowSlotless: assetPolicy !== "host-uuid",
    });
    const warnings = lintTypesetTemplateConfig(saved);

    printJson({
      ok: true,
      id: saved.id,
      name: saved.name,
      slot: saved.slot ?? null,
      aspectRatio: saved.aspectRatio,
      dataDir,
      warnings,
    });
    return;
  }

  if (sub === "set-slot") {
    const slotFlag = getFlag(parsed, "slot");
    const templateFlag = getFlag(parsed, "template");
    const accountFlag = getFlag(parsed, "account") || "default";

    if (!slotFlag) throw new RangeError("Missing required flag: --slot <article_cover|newspic_cover|newspic_content>");
    if (!templateFlag) throw new RangeError("Missing required flag: --template <id>");

    const slot: TemplateSlot = assertValidTemplateSlot(slotFlag);
    const account = assertValidAccount(accountFlag);
    const tpl = findTemplate(templateFlag, dataDir);
    if (!tpl) {
      throw new RangeError(`Template '${templateFlag}' not found in ${dataDir}`);
    }
    const resolvedId = tpl.id || templateFlag;
    setSlotDefault(slot, resolvedId, account, dataDir);

    printJson({
      ok: true,
      slot,
      account,
      templateId: resolvedId,
      dataDir,
    });
    return;
  }

  throw new RangeError(
    `Unknown templates subcommand '${sub ?? ""}'. Expected: list | save | set-slot`,
  );
}

function printHelp(): void {
  process.stdout.write(`typeset — Typeset Studio headless CLI

Usage:
  typeset inspect [--data-dir <dir>] [--json]
  typeset init --out <file> [--preset <id>] [--slot <slot>] [--aspect-ratio <ratio>] [--id <id>] [--name <name>]
  typeset validate --file <file> [--asset-policy uploads-relative|host-uuid|none]
  typeset render --template <id-or-path> (--markdown <file> | --text <str>) --out-dir <dir> [--highlights <a,b>] [--images <json-file>] [--data-dir <dir>] [--allow-asset-dir <dir>] [--crop-guides]
  typeset templates list [--data-dir <dir>]
  typeset templates save --file <file> [--data-dir <dir>] [--asset-policy uploads-relative|host-uuid|none]
  typeset templates set-slot --slot <slot> --template <id> [--account default] [--data-dir <dir>]
`);
}

export async function runCli(argv: string[]): Promise<void> {
  const parsed = parseCliArgs(argv);
  const command = parsed.positional[0];

  if (!command || parsed.booleans.has("help")) {
    printHelp();
    return;
  }

  switch (command) {
    case "inspect":
      await cmdInspect(parsed);
      break;
    case "init":
      await cmdInit(parsed);
      break;
    case "validate":
      await cmdValidate(parsed);
      break;
    case "render":
      await cmdRender(parsed);
      break;
    case "templates":
      await cmdTemplates(parsed);
      break;
    default:
      throw new RangeError(`Unknown command '${command}'. Run 'typeset --help' for usage.`);
  }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => failJson(error, 1));
}
