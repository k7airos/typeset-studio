import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDefaultConfig } from "./engine";
import {
  assertValidAccount,
  assertValidTemplateId,
  assertValidTemplateSlot,
  deleteTemplate,
  findTemplate,
  getSlotDefault,
  getSlotDefaults,
  getTemplate,
  listTemplates,
  saveTemplate,
  setSlotDefault,
} from "./template-store";
import {
  lintTypesetTemplateConfig,
  validateTypesetTemplateConfig,
} from "./validate-config";

describe("template-store & validator/linter", () => {
  let tempDataDir: string;

  beforeAll(() => {
    tempDataDir = mkdtempSync(join(tmpdir(), "typeset-store-test-"));
  });

  afterAll(() => {
    rmSync(tempDataDir, { recursive: true, force: true });
  });

  it("seeds, lists, saves, finds, and deletes templates in an isolated dataDir", () => {
    const initial = listTemplates(tempDataDir);
    expect(initial.length).toBeGreaterThanOrEqual(7);

    const custom = {
      ...getDefaultConfig("longform-3-4"),
      id: "tpl_store_unit_1",
      name: "Store Unit Test",
      slot: "newspic_content" as const,
      images: [
        {
          id: "img_1",
          src: "/uploads/test-bg.png",
          alt: "bg",
          isAbsolute: true,
          zIndex: 0,
        },
      ],
    };

    const saved = saveTemplate(custom, { dataDir: tempDataDir, assetPolicy: "uploads-relative" });
    expect(saved.id).toBe("tpl_store_unit_1");

    const loaded = getTemplate("tpl_store_unit_1", tempDataDir);
    expect(loaded?.name).toBe("Store Unit Test");
    expect(findTemplate("store unit", tempDataDir)?.id).toBe("tpl_store_unit_1");

    expect(deleteTemplate("tpl_store_unit_1", tempDataDir)).toBe(true);
    expect(getTemplate("tpl_store_unit_1", tempDataDir)).toBeNull();
  });

  it("validates template id, slot enum, and blocks prototype pollution account names", () => {
    for (const badId of ["../evil", "a/b", "", "a".repeat(65), "__proto__", "constructor", "prototype", "space id"]) {
      expect(() => assertValidTemplateId(badId)).toThrow(RangeError);
    }
    for (const badSlot of ["invalid_slot", "", "article", "__proto__"]) {
      expect(() => assertValidTemplateSlot(badSlot)).toThrow(RangeError);
    }
    for (const badAcc of ["__proto__", "constructor", "prototype", "../acct", "a/b", "a".repeat(65)]) {
      expect(() => assertValidAccount(badAcc)).toThrow(RangeError);
      expect(() => setSlotDefault("article_cover", "tpl_wechat_cover_minimal", badAcc, tempDataDir)).toThrow(RangeError);
    }

    setSlotDefault("article_cover", "tpl_wechat_cover_editorial", "brand_a", tempDataDir);
    expect(getSlotDefault("article_cover", "brand_a", tempDataDir)).toBe("tpl_wechat_cover_editorial");
    expect(getSlotDefaults("brand_a", tempDataDir).article_cover).toBe("tpl_wechat_cover_editorial");
    expect(getSlotDefault("article_cover", "default", tempDataDir)).toBe("tpl_wechat_cover_minimal");
  });

  it("supports assetPolicy options on validateTypesetTemplateConfig and lints dual-crop safe zone", () => {
    const baseCover = getDefaultConfig("wechat-cover-2.35");
    const cover = {
      ...baseCover,
      id: "tpl_cover_lint",
      name: "Cover Lint",
      slot: "article_cover" as const,
      algorithm: {
        ...baseCover.algorithm,
        safeArea: { top: 100, right: 140, bottom: 100, left: 140 },
      },
      images: [
        { id: "bg", src: "/uploads/cover.png", alt: "cover" },
      ],
    };

    // Strict default (host-uuid) rejects /uploads/...
    expect(() => validateTypesetTemplateConfig(cover)).toThrow(RangeError);
    // uploads-relative accepts /uploads/...
    const validated = validateTypesetTemplateConfig(cover, { assetPolicy: "uploads-relative" });
    expect(validated.id).toBe("tpl_cover_lint");

    // uploads-relative still rejects traversal, remote URLs, and arbitrary absolute paths
    for (const badSrc of ["/uploads/../etc/passwd", "https://example.com/a.png", "/etc/passwd", "data:image/svg+xml;base64,PHN2Zz4="]) {
      const bad = structuredClone(cover);
      bad.images![0]!.src = badSrc;
      expect(() => validateTypesetTemplateConfig(bad, { assetPolicy: "uploads-relative" })).toThrow(RangeError);
    }

    // Dual-crop lint warning when safeArea.right < 1000
    const warnings = lintTypesetTemplateConfig(validated);
    expect(warnings.some((w) => w.includes("1000"))).toBe(true);

    // Setting safeArea.right >= 1000 clears dual-crop warning
    const safeCover = structuredClone(validated);
    safeCover.algorithm.safeArea.right = 1080;
    const safeWarnings = lintTypesetTemplateConfig(safeCover);
    expect(safeWarnings.some((w) => w.includes("Dual-crop"))).toBe(false);
  });
});
