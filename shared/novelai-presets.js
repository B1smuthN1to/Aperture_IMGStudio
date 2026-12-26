/**
 * Canonical NovelAI Diffusion V5 & V4.5 Undesired Content Presets & Quality Tags
 * Single source of truth synced verbatim with `docs/prompt-guides/novelai-v5/v5-uc-presets.md`.
 * Shared by Backend (`server/providers/novelai.js`, `server/prompt-composer/`) and Frontend (`public/`).
 */

export const NAI_V5_UC_PRESETS = Object.freeze({
  0: {
    id: 0,
    key: "heavy",
    name: "Heavy",
    tags: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page",
    note: "17 entries. Imposes a noticeable polish; negates logo, multiple views, and negative space.",
  },
  1: {
    id: 1,
    key: "light",
    name: "Light",
    tags: "lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::",
    note: "V5-specific Light list. Safe for comics, multi-view sheets, lettering/logos, and negative space.",
  },
  2: {
    id: 2,
    key: "furry-focus",
    name: "Furry Focus",
    tags: "{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic",
    note: "Furry/e621 vocabulary preset. Negates comic, multiple scenes, and {sequence}.",
  },
  3: {
    id: 3,
    key: "human-focus",
    name: "Human Focus",
    tags: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy",
    note: "Default V5 compiler preset for character art (Heavy V5 + 4 eye/anatomy entries).",
  },
  4: {
    id: 4,
    key: "none",
    name: "None",
    tags: "",
    note: "No default UC. Recommended when fencing custom styles or testing bare V5.",
  },
});

export const NAI_V45_FULL_UC_PRESETS = Object.freeze({
  0: {
    id: 0,
    key: "heavy",
    name: "Heavy",
    tags: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page",
  },
  1: {
    id: 1,
    key: "light",
    name: "Light",
    tags: "lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page",
  },
  2: {
    id: 2,
    key: "furry-focus",
    name: "Furry Focus",
    tags: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page",
  },
  3: {
    id: 3,
    key: "human-focus",
    name: "Human Focus",
    tags: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy",
  },
  4: {
    id: 4,
    key: "none",
    name: "None",
    tags: "",
  },
});

export const NAI_V45_CURATED_UC_PRESETS = Object.freeze({
  0: {
    id: 0,
    key: "heavy",
    name: "Heavy",
    tags: "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page",
  },
  1: {
    id: 1,
    key: "light",
    name: "Light",
    tags: "blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page",
  },
  2: {
    id: 2,
    key: "furry-focus",
    name: "Furry Focus",
    tags: "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page",
  },
  3: {
    id: 3,
    key: "human-focus",
    name: "Human Focus",
    tags: "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, bad anatomy",
  },
  4: {
    id: 4,
    key: "none",
    name: "None",
    tags: "",
  },
});

export const NAI_QUALITY_TAGS = Object.freeze({
  v5Standard: "very aesthetic, masterpiece, no text",
  v5Light: "very aesthetic, amazing quality, no text",
  v45Full: "location, very aesthetic, masterpiece, no text",
  v45Curated: "very aesthetic, masterpiece, no text",
});

export function getNovelAiUcPresetCatalog(modelId = "nai-diffusion-5-full") {
  const id = String(modelId || "").toLowerCase();
  if (id.includes("4-5-curated") || id.includes("4.5-curated")) {
    return NAI_V45_CURATED_UC_PRESETS;
  }
  if (id.includes("4-5") || id.includes("4.5")) {
    return NAI_V45_FULL_UC_PRESETS;
  }
  return NAI_V5_UC_PRESETS;
}

export function getNovelAiUcPresetString(modelId = "nai-diffusion-5-full", ucPreset = 3) {
  const catalog = getNovelAiUcPresetCatalog(modelId);
  const idx = Number.isInteger(Number(ucPreset))
    ? Math.max(0, Math.min(4, Number(ucPreset)))
    : 3;
  return catalog[idx]?.tags ?? "";
}

export function getNovelAiQualityTags(modelId = "nai-diffusion-5-full", variant = "standard") {
  const id = String(modelId || "").toLowerCase();
  if (id.includes("4-5-curated") || id.includes("4.5-curated")) {
    return NAI_QUALITY_TAGS.v45Curated;
  }
  if (id.includes("4-5") || id.includes("4.5")) {
    return NAI_QUALITY_TAGS.v45Full;
  }
  return variant === "light" ? NAI_QUALITY_TAGS.v5Light : NAI_QUALITY_TAGS.v5Standard;
}

/**
 * Clamps normalized spatial coordinate to [0, 1] WITHOUT coercing valid `0` to `0.5`.
 */
export function sanitizeNovelAiCoordinate(value, fallback = 0.5) {
  if (value === "" || value === null || value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

/**
 * Safely appends tags BEFORE any trailing manual `Text:` / `teXt:` block
 * so tags are never rendered literally as image text.
 */
export function appendTagsBeforeTextBlock(rawPrompt, tagsToAppend) {
  const base = String(rawPrompt || "").trim();
  const extra = String(tagsToAppend || "").trim();
  if (!extra) return base;
  if (!base) return extra;

  const textIdx = base.search(/(?:^|[,\n]\s*)te?xt:/i);
  if (textIdx >= 0) {
    const before = base.slice(0, textIdx).replace(/[,\s]+$/, "");
    const after = base.slice(textIdx).replace(/^[\s,]+/, "");
    return before ? `${before}, ${extra}, ${after}` : `${extra}, ${after}`;
  }
  return `${base.replace(/[,\s]+$/, "")}, ${extra}`;
}
