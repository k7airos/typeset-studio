# Typeset Studio 模板 Schema 与 Agent CLI 契约

本文档面向直接生成、校验、无头渲染并注册 `TypesetConfig` JSON 模板的 AI Agent 与外部脚本。实时画布规格、可用字体与预设列表可通过 `typeset inspect --json`（或源码执行 `bun run src/cli.ts inspect --json`）获取。

---

## 1. Agent CLI 命令契约

| 命令 | 说明 |
| --- | --- |
| `typeset inspect [--data-dir <dir>] [--json]` | 输出 `{ canvasSpecs, slots, builtinPresets, canvasStyleEnums, fonts, dataDir }` |
| `typeset init --out <file> [--preset <id>] [--slot article_cover\|newspic_cover\|newspic_content] [--aspect-ratio wechat-cover-2.35\|longform-3-4\|square-1-1\|wide-16-9] [--id <id>] [--name <name>]` | 从内置预设或默认配置生成 `TypesetConfig` JSON 脚手架 |
| `typeset validate --file <file> [--asset-policy uploads-relative\|host-uuid\|none]` | 校验模板配置与资产引用策略，输出 `{ ok, id, aspectRatio, slot, warnings }` |
| `typeset render --template <id-or-path> (--markdown <file> \| --text <str>) --out-dir <dir> [--highlights <a,b>] [--images <json-file>] [--data-dir <dir>] [--allow-asset-dir <dir>] [--crop-guides]` | 无头原生 Canvas 出图（`cover.png` / `page-01.png`），`wechat-cover-2.35` 加 `--crop-guides` 额外输出 `cover-crop-2.35x1.png`、`cover-crop-1x1.png`、`cover-guides.png`，打印 `{ ok, templateId, aspectRatio, pageCount, pages, cropGuides }` |
| `typeset templates list [--data-dir <dir>]` | 列出数据目录中已保存模板 |
| `typeset templates save --file <file> [--data-dir <dir>] [--asset-policy uploads-relative\|host-uuid\|none]` | 校验并保存模板至数据目录 |
| `typeset templates set-slot --slot <article_cover\|newspic_cover\|newspic_content> --template <id> [--account default] [--data-dir <dir>]` | 将模板绑定为指定账号的用途槽位默认模板 |

---

## 2. 四大画布规格与微信双裁切安全区

| `aspectRatio` | 分辨率 (px) | 比例 | 典型槽位 |
| --- | --- | --- | --- |
| `wechat-cover-2.35` | `3350 × 1000` | `3.35:1` | `article_cover`（左 `2350 × 1000` 大封面 + 右 `1000 × 1000` 小方图） |
| `longform-3-4` | `1080 × 1440` | `3:4` | `newspic_cover`、`newspic_content` |
| `square-1-1` | `1200 × 1200` | `1:1` | 金句卡、社媒方图 |
| `wide-16-9` | `1920 × 1080` | `16:9` | 技术博客 Banner、横版封面 |

**微信双裁切规则（`wechat-cover-2.35`）**：
- `x: 0..2350` 为 2.35:1 头条大图；`x: 2350..3350` 为 1:1 分享/次条小图。
- 为确保标题不越界到右侧 1:1 裁切区，应设置 `algorithm.safeArea.right >= 1000`（建议 `1100–1160`）。
- 渲染时传入 `--crop-guides` 可同时得到 `cover-crop-2.35x1.png`、`cover-crop-1x1.png` 与 `cover-guides.png` 供视觉验收。

---

## 3. `TypesetConfig` 字段规范

```ts
export interface TypesetConfig {
  id?: string;                          // ≤ 100 字符
  name: string;                         // 必填，1–80 字符
  slot?: "article_cover" | "newspic_cover" | "newspic_content";
  aspectRatio: "wechat-cover-2.35" | "longform-3-4" | "wide-16-9" | "square-1-1";
  algorithm: {
    baseFontSize: number;               // 8–300
    scaleRatio: number;                 // 1–2.5
    lineHeightMultiplier: number;       // 0.7–4
    obstacleGap: number;                // 0–400
    targetFillRatio: number;            // 0.35–0.95
    contentBottomGap: number;           // 0–500
    textAlign?: "left" | "center" | "right";
    verticalAlign?: "top" | "center" | "bottom";
    safeArea: { top: number; right: number; bottom: number; left: number }; // 各 0–3350
  };
  theme: {
    bgColor: string;                    // 6 位 hex (#rrggbb)
    textColor: string;                  // 6 位 hex
    headingColor?: string;              // 6 位 hex
    accentColor: string;                // 6 位 hex
    quoteColor: string;                 // 6 位 hex
    captionColor: string;               // 6 位 hex
    watermarkColor: string;             // 6 位 hex
    cardBg?: string;                    // 6 位 hex
    borderSubtle?: string;              // 6 位 hex
  };
  typography: {
    headingFont: string;                // ≤ 100 字符
    bodyFont: string;                   // ≤ 100 字符
  };
  footerText: string;                   // ≤ 255 字符
  watermarkText: string;                // ≤ 255 字符
  chrome?: {
    showHeader?: boolean;
    showWatermark?: boolean;
    showPageNumber?: boolean;
    showFooter?: boolean;
    showFooterDivider?: boolean;
    showFooterText?: boolean;
    showFillRatio?: boolean;
  };
  canvasStyle?: CanvasStyle;
  images?: FlowImage[];                 // 最多 32 项
  coverTheme?: PipelineCoverTheme;
}
```

### 几何与槽位校验规则

- 槽位匹配：`article_cover` 仅允许 `wechat-cover-2.35`；`newspic_cover` / `newspic_content` 允许 `longform-3-4`、`square-1-1`、`wide-16-9`。
- 舞台面积有效：`safeArea.left + safeArea.right < canvasWidth` 且 `safeArea.top + safeArea.bottom + contentBottomGap < canvasHeight`。
- 图片图层：`images` 中 `id` 必须唯一；`templateAssetKey` 唯一且仅含字母/数字/`_`/`-`；`repeatEveryPage: true` 仅允许用于 `isAbsolute: true` 的自由图层；`pageIndex` 为 `1..50` 整数；`layoutPreset` 支持 `auto` | `fill` | `staggered` | `mid-left` | `mid-right` | `center` | `corner-soft` | `custom`。

---

## 4. `canvasStyle` 枚举与取值范围

- **`fill`**：
  - `{ type: "solid", color: "#rrggbb" }`
  - `{ type: "linear", angle: 0..360, stops: Array<{ color: "#rrggbb", offset: 0..100 }> }`（2–8 个节点）
  - `{ type: "radial", position: { x: 0..100, y: 0..100 }, stops: Array<{ color: "#rrggbb", offset: 0..100 }> }`（2–8 个节点）
- **`pattern`**（10 种）：`none`、`lines`、`grid`、`dots`、`diagonal`、`waves`、`rings`、`burst`、`checker`、`grain`；`color` 为 6 位 hex，`opacity` 为 `0..1`，`size` 为 `16..240`。
- **`border`**（6 种）：`none`、`solid`、`dashed`、`double`、`corners`、`gradient`；`color` / `endColor` 为 6 位 hex，`width` 为 `1..24`，`inset` 为 `0..200`，`radius` 为 `0..200`，`opacity` 为 `0..1`。

---

## 5. 内置预设 ID（共 16 套）

- **7 套核心出版预设**：`tpl_wechat_cover_minimal`、`tpl_wechat_cover_editorial`、`tpl_newspic_poster_cover`、`tpl_longform_paper_sage`、`tpl_square_quote_card`、`tpl_wide_tech_banner`、`tpl_longform_vintage_news`。
- **9 套纯程序 3:4 正文画布预设**：`tpl_canvas_sage`、`tpl_canvas_sunset`、`tpl_canvas_blueprint`、`tpl_canvas_eclipse`、`tpl_canvas_paper`、`tpl_canvas_rose`、`tpl_canvas_checker`、`tpl_canvas_burst`、`tpl_canvas_ruled`。
