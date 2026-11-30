import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CANVAS_PRESETS } from "./canvas-presets";
import { resolveDataDir } from "./data-dir";
import { BUILTIN_PRESETS } from "./presets";
import type { TemplateSlot, TypesetConfig } from "./types";
import { validateTypesetTemplateConfig, type TemplateAssetPolicy } from "./validate-config";

export const VALID_TEMPLATE_SLOTS: readonly TemplateSlot[] = [
  "article_cover",
  "newspic_cover",
  "newspic_content",
];

export const BUILTIN_SLOT_DEFAULTS: Record<TemplateSlot, string> = {
  article_cover: "tpl_wechat_cover_minimal",
  newspic_cover: "tpl_newspic_poster_cover",
  newspic_content: "tpl_longform_paper_sage",
};

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function assertValidTemplateId(id: unknown): string {
  if (typeof id !== "string" || !VALID_ID_RE.test(id) || FORBIDDEN_KEYS.has(id)) {
    throw new RangeError("Invalid template id: must match /^[a-zA-Z0-9_-]{1,64}$/");
  }
  return id;
}

export function assertValidTemplateSlot(slot: unknown): TemplateSlot {
  if (typeof slot !== "string" || !(VALID_TEMPLATE_SLOTS as readonly string[]).includes(slot)) {
    throw new RangeError(`Invalid template slot: must be one of ${VALID_TEMPLATE_SLOTS.join(", ")}`);
  }
  return slot as TemplateSlot;
}

export function assertValidAccount(account: unknown): string {
  if (typeof account !== "string" || !VALID_ID_RE.test(account) || FORBIDDEN_KEYS.has(account)) {
    throw new RangeError("Invalid account: must match /^[a-zA-Z0-9_-]{1,64}$/");
  }
  return account;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  renameSync(tmpPath, filePath);
}

function templatesDir(dataDir: string): string {
  return join(dataDir, "templates");
}

function defaultSettingsPath(dataDir: string): string {
  return join(dataDir, "default-template.json");
}

function templateFilePath(id: string, dataDir: string): string {
  const validId = assertValidTemplateId(id);
  return join(templatesDir(dataDir), `${validId}.json`);
}

function seedDefaultTemplates(dir: string): void {
  if (!existsSync(dir)) return;
  for (const preset of BUILTIN_PRESETS) {
    const filePath = join(dir, `${preset.id}.json`);
    if (!existsSync(filePath)) {
      try {
        atomicWriteJson(filePath, preset);
      } catch {
        // Ignore write failures in read-only directories
      }
    }
  }
}

export function ensureTemplatesDir(dataDir: string = resolveDataDir()): string {
  const dir = templatesDir(dataDir);
  if (!existsSync(dir)) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch {
      // Ignore write errors in read-only environments
    }
  }
  const seedMarker = join(dir, ".initialized");
  if (!existsSync(seedMarker)) {
    seedDefaultTemplates(dir);
    try {
      writeFileSync(seedMarker, "1");
    } catch {
      // Read-only install dir retains read capability
    }
  }
  // 新预设仅补充一次，不覆盖已编辑模板，也不重新生成用户删除的预设。
  const canvasMarker = join(dir, ".canvas-presets-v1");
  if (!existsSync(canvasMarker)) {
    try {
      for (const preset of CANVAS_PRESETS) {
        const path = join(dir, `${preset.id}.json`);
        if (!existsSync(path)) atomicWriteJson(path, preset);
      }
      writeFileSync(canvasMarker, "1");
    } catch {
      // Read-only install dir continues using existing templates
    }
  }
  return dir;
}

export function listTemplates(dataDir: string = resolveDataDir()): TypesetConfig[] {
  const dir = ensureTemplatesDir(dataDir);
  if (!existsSync(dir)) return structuredClone(BUILTIN_PRESETS);

  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const templates: TypesetConfig[] = [];
  for (const file of files) {
    try {
      const content = readFileSync(join(dir, file), "utf-8");
      templates.push(JSON.parse(content) as TypesetConfig);
    } catch {
      // Ignore corrupted files
    }
  }
  return templates;
}

export function getTemplate(id: string, dataDir: string = resolveDataDir()): TypesetConfig | null {
  const filePath = templateFilePath(id, dataDir);
  ensureTemplatesDir(dataDir);
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8")) as TypesetConfig;
  } catch {
    return null;
  }
}

export function findTemplate(key: string, dataDir: string = resolveDataDir()): TypesetConfig | null {
  const lowerKey = key.trim().toLowerCase();
  if (!lowerKey) return null;

  const dir = ensureTemplatesDir(dataDir);
  if (!existsSync(dir)) {
    return (
      BUILTIN_PRESETS.find((p) => p.id?.toLowerCase() === lowerKey || p.name.toLowerCase() === lowerKey) ??
      null
    );
  }

  if (VALID_ID_RE.test(key) && !FORBIDDEN_KEYS.has(key)) {
    const directPath = join(dir, `${key}.json`);
    if (existsSync(directPath)) {
      try {
        return JSON.parse(readFileSync(directPath, "utf-8")) as TypesetConfig;
      } catch {
        // continue
      }
    }
  }

  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const templates: TypesetConfig[] = [];
  for (const file of files) {
    try {
      const tpl = JSON.parse(readFileSync(join(dir, file), "utf-8")) as TypesetConfig;
      if (tpl.id?.toLowerCase() === lowerKey || tpl.name.toLowerCase() === lowerKey) {
        return tpl;
      }
      templates.push(tpl);
    } catch {
      // ignore
    }
  }

  return templates.find((tpl) => tpl.name.toLowerCase().includes(lowerKey)) ?? null;
}

export function saveTemplate(
  config: TypesetConfig,
  options?: {
    dataDir?: string;
    assetPolicy?: TemplateAssetPolicy;
    allowSlotless?: boolean;
  },
): TypesetConfig {
  const dataDir = options?.dataDir ?? resolveDataDir();
  const assetPolicy = options?.assetPolicy ?? "uploads-relative";
  const allowSlotless = options?.allowSlotless ?? false;

  ensureTemplatesDir(dataDir);

  const id = config.id
    ? assertValidTemplateId(config.id)
    : `tpl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  const validated = validateTypesetTemplateConfig(
    { ...config, id },
    { assetPolicy, allowSlotless },
  );

  const filePath = templateFilePath(id, dataDir);
  atomicWriteJson(filePath, validated);
  return validated;
}

export function deleteTemplate(id: string, dataDir: string = resolveDataDir()): boolean {
  const filePath = templateFilePath(id, dataDir);
  ensureTemplatesDir(dataDir);
  if (!existsSync(filePath)) return false;
  unlinkSync(filePath);
  return true;
}

interface DefaultSettingsFile {
  defaultTemplateId?: string;
  slots?: Record<string, string>;
  accounts?: Record<string, Record<string, string>>;
}

function readSettings(dataDir: string): DefaultSettingsFile {
  const settingsPath = defaultSettingsPath(dataDir);
  if (!existsSync(settingsPath)) return {};
  try {
    return JSON.parse(readFileSync(settingsPath, "utf-8")) as DefaultSettingsFile;
  } catch {
    return {};
  }
}

export function getSlotDefault(
  slot: TemplateSlot,
  account = "default",
  dataDir: string = resolveDataDir(),
): string {
  const validSlot = assertValidTemplateSlot(slot);
  const validAccount = assertValidAccount(account || "default");
  const data = readSettings(dataDir);
  if (
    data.accounts &&
    Object.hasOwn(data.accounts, validAccount) &&
    data.accounts[validAccount] &&
    Object.hasOwn(data.accounts[validAccount], validSlot) &&
    data.accounts[validAccount][validSlot]
  ) {
    return data.accounts[validAccount][validSlot];
  }
  if (data.slots && Object.hasOwn(data.slots, validSlot) && data.slots[validSlot]) {
    return data.slots[validSlot];
  }
  return BUILTIN_SLOT_DEFAULTS[validSlot];
}

export function getSlotDefaults(
  account = "default",
  dataDir: string = resolveDataDir(),
): Record<TemplateSlot, string> {
  const validAccount = assertValidAccount(account || "default");
  return {
    article_cover: getSlotDefault("article_cover", validAccount, dataDir),
    newspic_cover: getSlotDefault("newspic_cover", validAccount, dataDir),
    newspic_content: getSlotDefault("newspic_content", validAccount, dataDir),
  };
}

export function setSlotDefault(
  slot: TemplateSlot,
  templateId: string,
  account = "default",
  dataDir: string = resolveDataDir(),
): void {
  const validSlot = assertValidTemplateSlot(slot);
  const validTemplateId = assertValidTemplateId(templateId);
  const validAccount = assertValidAccount(account || "default");

  const current = readSettings(dataDir);
  const slots: Record<string, string> = { ...BUILTIN_SLOT_DEFAULTS, ...(current.slots || {}) };
  const accounts: Record<string, Record<string, string>> = Object.create(null);
  if (current.accounts && typeof current.accounts === "object") {
    for (const [acc, map] of Object.entries(current.accounts)) {
      if (VALID_ID_RE.test(acc) && !FORBIDDEN_KEYS.has(acc) && map && typeof map === "object") {
        accounts[acc] = { ...map };
      }
    }
  }

  if (validAccount === "default") {
    slots[validSlot] = validTemplateId;
  } else {
    if (!Object.hasOwn(accounts, validAccount)) {
      accounts[validAccount] = {};
    }
    accounts[validAccount][validSlot] = validTemplateId;
  }

  atomicWriteJson(defaultSettingsPath(dataDir), {
    ...current,
    slots,
    accounts,
  });
}

export function getDefaultTemplateId(dataDir: string = resolveDataDir()): string | null {
  const settingsPath = defaultSettingsPath(dataDir);
  if (existsSync(settingsPath)) {
    const data = readSettings(dataDir);
    return data.defaultTemplateId || data.slots?.article_cover || null;
  }
  return BUILTIN_SLOT_DEFAULTS.article_cover;
}

export function setDefaultTemplateId(id: string, dataDir: string = resolveDataDir()): void {
  const validId = assertValidTemplateId(id);
  const current = readSettings(dataDir);
  atomicWriteJson(defaultSettingsPath(dataDir), {
    slots: { ...BUILTIN_SLOT_DEFAULTS, ...(current.slots || {}) },
    accounts: current.accounts || {},
    ...current,
    defaultTemplateId: validId,
  });
}
