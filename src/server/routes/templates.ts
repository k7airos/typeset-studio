import { Hono } from "hono";
import type { TemplateSlot, TypesetConfig } from "../../core/types";
import {
  assertValidAccount,
  assertValidTemplateId,
  assertValidTemplateSlot,
  BUILTIN_SLOT_DEFAULTS,
  deleteTemplate,
  findTemplate,
  getDefaultTemplateId as storeGetDefaultTemplateId,
  getSlotDefault,
  getSlotDefaults,
  getTemplate,
  listTemplates,
  saveTemplate,
  setDefaultTemplateId as storeSetDefaultTemplateId,
  setSlotDefault,
} from "../../core/template-store";

export { BUILTIN_PRESETS } from "../../core/presets";
export { resolveDataDir } from "../../core/data-dir";
export { BUILTIN_SLOT_DEFAULTS };

export function getSlotDefaultTemplateId(slot: TemplateSlot, account = "default"): string {
  return getSlotDefault(slot, account);
}

export function setSlotDefaultTemplateId(slot: TemplateSlot, templateId: string, account = "default"): void {
  setSlotDefault(slot, templateId, account);
}

export function getDefaultTemplateId(): string | null {
  return storeGetDefaultTemplateId();
}

export function setDefaultTemplateId(id: string): void {
  storeSetDefaultTemplateId(id);
}

export function findTemplateByKeyOrName(key: string): TypesetConfig | null {
  return findTemplate(key);
}

export const templatesRouter = new Hono();

// List all templates
templatesRouter.get("/", (c) => {
  const templates = listTemplates();
  return c.json({ ok: true, templates });
});

// Get slots configuration (article_cover, newspic_cover, newspic_content)
templatesRouter.get("/slots", (c) => {
  const rawAccount = c.req.query("account") || "default";
  let account: string;
  try {
    account = assertValidAccount(rawAccount);
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : "Invalid account" }, 400);
  }

  const slotIds = getSlotDefaults(account);
  return c.json({
    ok: true,
    account,
    slots: {
      article_cover: {
        id: slotIds.article_cover,
        template: findTemplate(slotIds.article_cover),
      },
      newspic_cover: {
        id: slotIds.newspic_cover,
        template: findTemplate(slotIds.newspic_cover),
      },
      newspic_content: {
        id: slotIds.newspic_content,
        template: findTemplate(slotIds.newspic_content),
      },
    },
  });
});

// Set slot default template
templatesRouter.post("/slots", async (c) => {
  const body = await c.req.json<{
    slot: TemplateSlot;
    templateId: string;
    account?: string;
  }>();
  if (!body.slot || !body.templateId) {
    return c.json({ ok: false, error: "slot and templateId are required" }, 400);
  }

  let slot: TemplateSlot;
  let account: string;
  try {
    slot = assertValidTemplateSlot(body.slot);
    account = assertValidAccount(body.account || "default");
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : "Invalid slot or account" }, 400);
  }

  const tpl = findTemplate(body.templateId);
  if (!tpl) {
    return c.json({ ok: false, error: `Template '${body.templateId}' not found` }, 404);
  }
  const resolvedId = tpl.id || body.templateId;
  try {
    setSlotDefault(slot, resolvedId, account);
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : "Invalid templateId" }, 400);
  }
  return c.json({
    ok: true,
    slot,
    account,
    templateId: resolvedId,
    template: tpl,
  });
});

// Get default template (backwards compatibility)
templatesRouter.get("/default", (c) => {
  const defaultId = storeGetDefaultTemplateId();
  const template = defaultId ? findTemplate(defaultId) : null;
  return c.json({ ok: true, defaultTemplateId: defaultId, template });
});

// Set default template (backwards compatibility)
templatesRouter.post("/default", async (c) => {
  const body = await c.req.json<{ templateId?: string; templateKey?: string }>();
  const id = body.templateId || body.templateKey;
  if (!id) {
    return c.json({ ok: false, error: "templateId is required" }, 400);
  }
  const tpl = findTemplate(id);
  if (!tpl) {
    return c.json({ ok: false, error: "Template not found" }, 404);
  }
  const resolvedId = tpl.id || id;
  try {
    storeSetDefaultTemplateId(resolvedId);
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : "Invalid templateId" }, 400);
  }
  return c.json({ ok: true, defaultTemplateId: resolvedId, template: tpl });
});

// Resolve template by key or name
templatesRouter.get("/resolve/:key", (c) => {
  const key = c.req.param("key");
  const tpl = findTemplate(key);
  if (!tpl) {
    return c.json({ ok: false, error: `Template matching '${key}' not found` }, 404);
  }
  return c.json({ ok: true, template: tpl });
});

// Get a template by id
templatesRouter.get("/:id", (c) => {
  const id = c.req.param("id");
  try {
    assertValidTemplateId(id);
  } catch {
    return c.json({ ok: false, error: "Invalid template id" }, 400);
  }

  const tpl = getTemplate(id);
  if (!tpl) {
    return c.json({ ok: false, error: "Template not found" }, 404);
  }
  return c.json({ ok: true, template: tpl });
});

// Save or update a template
templatesRouter.post("/", async (c) => {
  const body = await c.req.json<TypesetConfig>();

  if (!body || typeof body !== "object" || !body.name) {
    return c.json({ ok: false, error: "Template name is required" }, 400);
  }

  try {
    const saved = saveTemplate(body, {
      assetPolicy: "uploads-relative",
      allowSlotless: true,
    });
    return c.json({ ok: true, template: saved });
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : "无效的模板配置" }, 400);
  }
});

// Delete a template
templatesRouter.delete("/:id", (c) => {
  const id = c.req.param("id");
  try {
    assertValidTemplateId(id);
  } catch {
    return c.json({ ok: false, error: "Invalid template id" }, 400);
  }

  if (deleteTemplate(id)) {
    return c.json({ ok: true, message: "Template deleted" });
  }

  return c.json({ ok: false, error: "Template not found" }, 404);
});
