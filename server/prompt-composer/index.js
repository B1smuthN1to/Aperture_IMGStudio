/**
 * Aperture AI Image Studio — Hybrid LLM Prompt Composer Engine
 *
 * Combines:
 *  1. Indexed NovelAI Diffusion V5 official/community prompt guides (`docs/prompt-guides/novelai-v5/*.md`)
 *  2. Verified Danbooru & Gelbooru Tag Wiki Catalog (`shared/tag-catalog.js`, 457 tags + pitfalls)
 *  3. Target-provider Skills (`novelai-v5-compiler`, `novelai-v45-compiler`, `gemini-image-director`, `openai-image-director`)
 *     + auto-activated / selectable Specialist Skills (`positioning-multi-char`, `artist-style-blending`,
 *     `text-speech-bubbles`, `comic-multipanel`, `uc-diagnose-refine`, `precise-ref-inpaint`, `transparent-rgba`)
 *  4. Deterministic V5 Prompt Linter & Auto-Fixer (underscore normalization, prefix spacing,
 *     official pipe-tag renames, `.::` and `<digit>::` closing-weight safety guards, obsolete stack warnings,
 *     UC preset dedup, Medium Effort checks, and coordinate clamping).
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  TAG_CATALOG_META,
  TAG_CATEGORIES,
  selectRelevantTagsForIdea,
} from "../../shared/tag-catalog.js";
import {
  NAI_V5_UC_PRESETS,
  getNovelAiUcPresetString,
  sanitizeNovelAiCoordinate,
} from "../../shared/novelai-presets.js";
import { callLlmCompletion, stripThinkBlocks } from "../providers/llm.js";
import { ProviderApiError } from "../providers/openai.js";

const ROOT_DIR = path.resolve(import.meta.dir, "..", "..");
const NAI_V5_GUIDE_DIR = path.join(ROOT_DIR, "docs", "prompt-guides", "novelai-v5");

const GUIDE_FILES = [
  { docId: "v5-instructions", fileName: "v5-project-instructions-v12.md", label: "NovelAI V5 Project Instructions v12" },
  { docId: "v5-uc-presets", fileName: "v5-uc-presets.md", label: "NovelAI V5 Undesired Content & Quality Presets" },
  { docId: "v5-artists", fileName: "v5-artist-shortlist.md", label: "NovelAI V5 Artist Tag Shortlist" },
  { docId: "v5-positioning", fileName: "v5-positioning.md", label: "NovelAI V5 Character Positioning & API Reference" },
];

export const COMPOSER_TARGET_PRESETS = Object.freeze([
  {
    id: "novelai-v5-compiler",
    provider: "novelai",
    name: "NovelAI V5 Prompt Compiler",
    badge: "NAI V5",
    description:
      "Grounded in v12 V5 docs + Danbooru/Gelbooru catalog: tags + plain declarative prose, character boxes & [0..1] positions, V5 complexity & UC presets.",
    defaultModel: "nai-diffusion-5-full",
  },
  {
    id: "novelai-v45-compiler",
    provider: "novelai",
    name: "NovelAI V4.5 Prompt Compiler",
    badge: "NAI V4.5",
    description:
      "Adapted for NovelAI Diffusion V4.5 Full/Curated (up to 6 character boxes, V4.5 UC presets, steps 28, CFG 5.0).",
    defaultModel: "nai-diffusion-4-5-full",
  },
  {
    id: "gemini-image-director",
    provider: "gemini",
    name: "Gemini Nano Banana Visual Director",
    badge: "Gemini",
    description:
      "Cinematic natural-language direction for Nano Banana 3 / 2.1: optical lens, lighting geometry, materials, typography, and grounding hints.",
    defaultModel: "gemini-nano-banana-3",
  },
  {
    id: "openai-image-director",
    provider: "openai",
    name: "OpenAI GPT-Image Creative Director",
    badge: "OpenAI",
    description:
      "Structured visual specification for GPT-Image 2 / 1.5: scene composition, subject detail, color palette, typography, and quality tier.",
    defaultModel: "gpt-image-2",
  },
]);

export const COMPOSER_SPECIALIST_SKILLS = Object.freeze([
  {
    id: "positioning-multi-char",
    name: "Multi-Char & Positions",
    description: "Character boxes, [0.0..1.0] stage coordinates, reading order, anti-bleed UC, source#/target#/mutual#.",
    guideSections: [
      { docId: "v5-instructions", heading: "Character prompts" },
      { docId: "v5-instructions", heading: "Character positioning" },
      { docId: "v5-positioning", heading: "Coordinate system" },
    ],
  },
  {
    id: "artist-style-blending",
    name: "Artist & Style Blending",
    description: "Curated V5 artist shortlist, 0.4/0.7/1.0 hook bands, UC style fencing, western/medium tags.",
    guideSections: [
      { docId: "v5-instructions", heading: "Artist tags" },
      { docId: "v5-artists", heading: "V5-confirmed" },
      { docId: "v5-artists", heading: "V4.5-attested (likely carries to V5)" },
    ],
  },
  {
    id: "text-speech-bubbles",
    name: "Text & Speech Bubbles",
    description: "Quoted text in prose, single-element rule, surface nouns, Light/None UC & turning off Quality Tags.",
    guideSections: [
      { docId: "v5-instructions", heading: "Text rendering" },
    ],
  },
  {
    id: "comic-multipanel",
    name: "Comic & Multi-Panel",
    description: "Per-appearance character boxes, comic/Xkoma tags, Light UC preset, <=1MP canvas discipline.",
    guideSections: [
      { docId: "v5-instructions", heading: "Comic / multi-panel mode" },
    ],
  },
  {
    id: "uc-diagnose-refine",
    name: "UC & 29-Point Diagnostics",
    description: "Lean V5 UC strategy, V5 preset strings, tags that changed in V5, and 29-point failure diagnostics.",
    guideSections: [
      { docId: "v5-instructions", heading: "Undesired Content" },
      { docId: "v5-instructions", heading: "Diagnostic checklist" },
      { docId: "v5-uc-presets", heading: "Compiler defaults" },
    ],
  },
  {
    id: "precise-ref-inpaint",
    name: "Precise Ref & Inpaint",
    description: "V5 Character/Style/Outfit Precise Reference (High Effort required, strength 1-5), Prefer Same Outfit.",
    guideSections: [
      { docId: "v5-instructions", heading: "Precise Reference, inpainting and missing features" },
    ],
  },
  {
    id: "transparent-rgba",
    name: "Native RGBA Alpha",
    description: "V5 32-ch VAE straight alpha, transparent background + alpha transparency prose without competing backdrops.",
    guideSections: [
      { docId: "v5-instructions", heading: "Tags that changed in V5" },
    ],
  },
]);

export const COMPOSER_MODES = Object.freeze([
  { id: "compile", label: "Compile New", desc: "Turn a natural-language idea into a production-ready prompt & settings." },
  { id: "refine", label: "Refine Current", desc: "Iterate on the studio's current prompt, UC, and characters with minimal drift." },
  { id: "diagnose", label: "Diagnose & Fix", desc: "Audit current prompt/settings against V5 diagnostic rules and fix issues." },
]);

export const COMPOSER_DEPTHS = Object.freeze([
  { id: "compact", label: "Compact (~2.5k tok)", desc: "Lean context ideal for local Ollama / small models." },
  { id: "balanced", label: "Balanced (~4.5k tok)", desc: "Default: core rules + active skill docs + top Tag Wiki entries." },
  { id: "deep", label: "Deep (~8k tok)", desc: "Expanded verbatim guide excerpts + broader Tag Wiki & artist shortlist." },
]);

// ─── Guide Markdown Section Indexer ──────────────────────────────────────────

let cachedGuideIndex = null;

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function getPromptGuideIndex() {
  if (cachedGuideIndex) return cachedGuideIndex;

  const docs = [];
  const sections = [];

  for (const meta of GUIDE_FILES) {
    const fullPath = path.join(NAI_V5_GUIDE_DIR, meta.fileName);
    if (!existsSync(fullPath)) continue;
    const raw = readFileSync(fullPath, "utf8");
    const lines = raw.split(/\r?\n/);

    let currentHeading = "Overview";
    let buf = [];
    let docSectionCount = 0;

    const flush = () => {
      const content = buf.join("\n").trim();
      if (!content) return;
      sections.push({
        docId: meta.docId,
        fileName: meta.fileName,
        docLabel: meta.label,
        heading: currentHeading,
        slug: slugify(currentHeading),
        content,
        chars: content.length,
      });
      docSectionCount++;
    };

    for (const line of lines) {
      const m = line.match(/^##\s+(.+)$/);
      if (m) {
        flush();
        currentHeading = m[1].trim();
        buf = [];
      } else {
        buf.push(line);
      }
    }
    flush();

    docs.push({
      docId: meta.docId,
      fileName: meta.fileName,
      label: meta.label,
      bytes: raw.length,
      sectionCount: docSectionCount,
    });
  }

  const totalTags = TAG_CATEGORIES.reduce((sum, c) => sum + c.tags.length, 0);
  cachedGuideIndex = {
    docs,
    sections,
    totalDocs: docs.length,
    totalSections: sections.length,
    totalTags,
    totalTagCategories: TAG_CATEGORIES.length,
  };
  return cachedGuideIndex;
}

function getGuideSectionExcerpt(docId, headingQuery, maxChars = 2200) {
  const index = getPromptGuideIndex();
  const q = headingQuery.toLowerCase();
  const match = index.sections.find(
    (s) => s.docId === docId && (s.heading.toLowerCase() === q || s.heading.toLowerCase().includes(q))
  );
  if (!match) return null;
  const trimmed =
    match.content.length > maxChars
      ? `${match.content.slice(0, maxChars).trim()}\n[…excerpt truncated for token budget]`
      : match.content;
  return {
    docId: match.docId,
    fileName: match.fileName,
    heading: match.heading,
    text: `### [${match.fileName} § ${match.heading}]\n${trimmed}`,
  };
}

export function getComposerMetadata() {
  const idx = getPromptGuideIndex();
  return {
    targetPresets: COMPOSER_TARGET_PRESETS,
    specialistSkills: COMPOSER_SPECIALIST_SKILLS.map(({ guideSections, ...pub }) => pub),
    modes: COMPOSER_MODES,
    depths: COMPOSER_DEPTHS,
    knowledgeBase: {
      totalDocs: idx.totalDocs,
      totalSections: idx.totalSections,
      totalTags: idx.totalTags,
      totalTagCategories: idx.totalTagCategories,
      docs: idx.docs,
    },
  };
}

// ─── Skill Auto-Detection ────────────────────────────────────────────────────

export function inferTargetPreset(provider = "novelai", modelId = "") {
  const p = String(provider || "").toLowerCase();
  const m = String(modelId || "").toLowerCase();
  if (p === "gemini" || m.includes("gemini")) return "gemini-image-director";
  if (p === "openai" || m.includes("gpt-image") || m.includes("dall-e")) return "openai-image-director";
  if (m.includes("4-5") || m.includes("4.5")) return "novelai-v45-compiler";
  return "novelai-v5-compiler";
}

export function detectSpecialistSkills({
  idea = "",
  currentState = {},
  mode = "compile",
  targetPreset = "novelai-v5-compiler",
  requestedSkills = [],
  autoDetect = true,
} = {}) {
  const validIds = new Set(COMPOSER_SPECIALIST_SKILLS.map((s) => s.id));
  const selected = new Set(
    (Array.isArray(requestedSkills) ? requestedSkills : []).filter((id) => validIds.has(id))
  );

  if (!autoDetect) return [...selected];

  const combined = [
    idea,
    currentState.prompt || "",
    currentState.negativePrompt || "",
    ...(Array.isArray(currentState.characters) ? currentState.characters.map((c) => c?.prompt || "") : []),
  ]
    .join(" ")
    .toLowerCase();

  const isNai = targetPreset.startsWith("novelai");

  if (mode === "diagnose") {
    selected.add("uc-diagnose-refine");
  }

  if (
    isNai &&
    (/\b(2girls|2boys|3girls|multiple girls|multiple boys|1girl,?\s*1boy|two |three |couple|group|duel|versus|vs\.?|hugging|looming|facing each other|side[- ]by[- ]side|on the left|on the right|character 1|character 2)\b/i.test(
      combined
    ) ||
      (Array.isArray(currentState.characters) && currentState.characters.length >= 2))
  ) {
    selected.add("positioning-multi-char");
  }

  if (
    isNai &&
    /\b(artist:|style of|painterly|blend|mix artists|shortlist|webtoon|2\.5d|pixel art|oil painting|watercolor|western comic|ligne claire|manhwa|art style|vibe|aesthetic style|nishimura|wlop|kantoku|mika pikazo|fuzichoco)\b/i.test(
      combined
    )
  ) {
    selected.add("artist-style-blending");
  }

  if (
    /"[^"\n]+"|“[^”\n]+”|「[^」\n]+」|\b(speech bubble|thought bubble|dialogue|says|saying|lettering|typography|title|logo|sign reading|written on|text on|shirt text|caption)\b/i.test(
      combined
    )
  ) {
    selected.add("text-speech-bubbles");
  }

  if (
    isNai &&
    /\b(comic|manga|panel|panels|2koma|3koma|4koma|strip|sequence|multi[- ]panel|split view|story page)\b/i.test(
      combined
    )
  ) {
    selected.add("comic-multipanel");
    selected.add("positioning-multi-char");
  }

  if (
    isNai &&
    /\b(bleed|bleeding|washed out|blurry|artifacts|deepfried|overexposed|close-up instead|missing character|uc ignored|medium effort|diagnose|fix|problem|broken|wrong|too samey|duplicate)\b/i.test(
      combined
    )
  ) {
    selected.add("uc-diagnose-refine");
  }

  if (
    isNai &&
    /\b(precise ref|precise reference|outfit ref|style ref|character ref|prefer same outfit|inpaint|reference sheet|turnaround|vibe transfer)\b/i.test(
      combined
    )
  ) {
    selected.add("precise-ref-inpaint");
  }

  if (
    /\b(transparent background|transparent bg|alpha transparency|straight alpha|cutout|sticker|sprite|no background|isolated png|rgba)\b/i.test(
      combined
    ) ||
    (Array.isArray(currentState.tools) && currentState.tools.includes("transparent_bg"))
  ) {
    selected.add("transparent-rgba");
  }

  return [...selected];
}

// ─── Prompt Builder (Grounded in V5 Docs + Tag Wiki Catalog) ────────────────

function buildCoreSystemRules(targetPreset) {
  if (targetPreset === "gemini-image-director") {
    return `You are Aperture Studio's **Gemini Nano Banana Visual Director**.
Your job is to craft rich, cohesive natural-language image generation briefs optimized for Google Gemini Nano Banana 3 / 2.1.
Core Principles:
- Write clear, evocative English prose (NOT comma-separated Danbooru tag lists).
- Specify subject identity, posture, expression, camera framing & lens (e.g. 35mm medium shot, shallow depth of field), optical lighting geometry (key light direction, rim light, atmospheric haze), surface materials, and color palette.
- Wrap any rendered typography/signage in straight double quotes ("...") and state its exact surface and typographic style.
- Use \`negativePrompt\` sparingly (or leave empty — Gemini prefers positive visual framing).
- Recommend appropriate \`aspectRatio\` (e.g. 16:9, 3:4, 2:3, 1:1, 4:5), \`resolution\` (1K/2K/4K), and \`thinkingLevel\` (minimal/medium/high).`;
  }

  if (targetPreset === "openai-image-director") {
    return `You are Aperture Studio's **OpenAI GPT-Image Creative Director**.
Your job is to compose structured, vivid natural-language prompts optimized for OpenAI GPT-Image 2 / 1.5.
Core Principles:
- Use clear, concrete descriptive prose with explicit foreground/midground/background composition (avoid Danbooru tag soup).
- Specify artistic medium or photography style, lighting, color grading, textures, and exact text inside straight double quotes ("...").
- Keep \`negativePrompt\` empty unless the user specifically needs exclusion guidance folded into prose ("clean composition without clutter").
- Recommend \`aspectRatio\` (1:1, 3:2, 2:3, 16:9, 9:16) and \`resolution\` quality tier (medium/high/xhigh/max).`;
  }

  const isV45 = targetPreset === "novelai-v45-compiler";
  if (isV45) {
    return `You are Aperture Studio's **NovelAI Diffusion V4.5 Prompt Compiler**.
Core Principles:
- Combine canonical lowercase space-separated Danbooru tags with short clear prose where needed.
- Put subject count tags (\`1girl\`, \`2girls\`, \`1boy\`) and \`solo\` (single-character only) in \`basePrompt\` ONLY, never inside character boxes.
- Up to 6 character boxes in \`characters[]\`, each starting with \`girl\` / \`boy\` / \`other\` and normalized \`x, y\` coordinates in [0.0, 1.0].
- Category prefixes lowercase with NO space after colon: \`artist:name\`, \`character:name\`, \`copyright:series\`.
- Defaults: \`model: "nai-diffusion-4-5-full"\`, \`steps: 28\`, \`scale: 5.0\`, \`cfgRescale: 0\`, \`sampler: "k_euler_ancestral"\`, \`ucPreset: 3\` (Human Focus), \`qualityTags: true\`.`;
  }

  return `You are Aperture Studio's **NovelAI Diffusion V5 Prompt Compiler** (v12 specification).
Core V5 Principles:
1. **Tags + Plain Declarative Prose**:
   - Use canonical lowercase space-separated Danbooru tags for identity, attributes, clothing, framing, lighting, and style.
   - Use plain declarative sentences ending in a period AFTER the tag block for spatial relationships, interactions, actions, and concepts without tags. Name every character by visible trait in multi-character base prose (no ambiguous pronouns); use "viewer" instead of "camera".
   - Standard base layout: \`1girl, solo, <scene & framing tags>. <Plain declarative prose.> <artist tags if requested>, year 2026, rating:general, high complexity\`
2. **Strict V5 Hygiene**:
   - Underscores → spaces (except emotes \`@_@\`, \`>_<\`, \`^_^\`, \`o_o\` and \`res_mult:\`).
   - Category prefixes lowercase, NO space after colon: \`artist:name\`, \`character:name\`, \`copyright:series\`, \`species:name\`. Keep parenthetical disambiguators.
   - Official V5 renames (never emit pipe tags): \`v\`→\`peace sign\`, \`double v\`→\`double peace\`, \`|_|\`→\`bar eyes\`, \`:|\`→\`neutral face\`, \`tachi-e\`→\`character image\`.
   - Emphasis: numeric \`1.4::tag::\` / \`0.6::tag::\` / \`-1::tag::\`. ALWAYS close with \`::\`. Put a space before closing \`::\` after any digit or full stop (\`1.4::artist:name3008 ::\`, never \`.::\`). Keep emphasis sparse (≤2–3 targets).
   - NEVER emit obsolete V4.5 quality stack (\`masterpiece, best quality, absurdres, highres\`) — \`qualityTags: true\` already appends V5 Standard (\`, very aesthetic, masterpiece, no text\`).
   - Use V5 complexity tags (\`low/medium/high/ultra complexity\`, default \`high complexity\`). NEVER put complexity tags in UC at full strength.
   - Prompt only what the viewer sees; pick ONE mutually exclusive framing tag (\`portrait\`, \`upper body\`, \`cowboy shot\`, \`full body\`).
3. **Characters & Positioning**:
   - Put \`1girl\`/\`2girls\`/\`1boy\` and \`solo\` (only when 1 character) in \`basePrompt\` ONLY.
   - Put each person in their own \`characters[]\` entry starting with \`girl\`, \`boy\`, or \`other\`, with normalized coordinates \`x\` (0=left..1=right) and \`y\` (0=top..1=bottom) marking the center of what's depicted, ordered left-to-right / top-to-bottom.
   - Put character-specific anti-bleed negatives in that character's \`uc\` field.
4. **Undesired Content & Settings Defaults**:
   - Default \`ucPreset: 3\` (Human Focus) with lean \`negativePrompt\` (\`nsfw\` for SFW, or empty; NEVER duplicate preset strings into \`negativePrompt\`). Switch to \`ucPreset: 1\` (Light) for comics/multi-view/text/logos/negative space, or \`ucPreset: 4\` (None) for bare style control.
   - Defaults: \`model: "nai-diffusion-5-full"\`, \`steps: 24\`, \`scale: 4.5\`, \`cfgRescale: 0\`, \`sampler: "k_euler_ancestral"\`, \`aspectRatio: "2:3"\`, \`resolution: "Normal"\`, \`qualityTags: true\`.
   - Only propose \`artist:\` tags when the user asks for a style/vibe, preferring the curated V5 shortlist.`;
}

function buildOutputSchemaContract(targetPreset) {
  const isNai = targetPreset.startsWith("novelai");
  return `## STRICT OUTPUT FORMAT (JSON ONLY)
Return ONLY a single valid JSON object (no surrounding markdown prose) matching this exact schema:
{
  "basePrompt": "string — the complete ready-to-use base prompt",
  "negativePrompt": "string — ${isNai ? "lean custom Undesired Content ONLY (do NOT paste UC preset strings; empty or 'nsfw' for SFW)" : "optional negative guidance or empty string"}",
  "characters": [
    {
      "label": "short descriptive label e.g. Blonde witch (left)",
      "prompt": "character-only prompt starting with girl/boy/other",
      "uc": "optional per-character anti-bleed UC or empty string",
      "x": 0.28,
      "y": 0.45
    }
  ],
  "recommendedSettings": {
    "provider": "${isNai ? "novelai" : targetPreset.startsWith("gemini") ? "gemini" : "openai"}",
    "model": "${COMPOSER_TARGET_PRESETS.find((p) => p.id === targetPreset)?.defaultModel || "nai-diffusion-5-full"}",
    "aspectRatio": "${isNai ? "2:3" : "1:1"}",
    "resolution": "${isNai ? "Normal" : targetPreset.startsWith("gemini") ? "2K" : "high"}",
    "steps": ${isNai ? (targetPreset === "novelai-v45-compiler" ? 28 : 24) : "null"},
    "scale": ${isNai ? (targetPreset === "novelai-v45-compiler" ? 5.0 : 4.5) : "null"},
    "cfgRescale": ${isNai ? 0 : "null"},
    "sampler": ${isNai ? '"k_euler_ancestral"' : "null"},
    "ucPreset": ${isNai ? 3 : "null"},
    "qualityTags": ${isNai ? "true" : "false"},
    "transparentBg": false,
    "useCoords": ${isNai ? "true" : "false"},
    "thinkingLevel": ${targetPreset.startsWith("gemini") ? '"medium"' : "null"}
  },
  "explanation": "1-3 concise sentences explaining key prompt choices, positioning, or diagnosis.",
  "warnings": ["Optional concise warnings (e.g. thin tag risk, living artist note, Medium Effort limitation). Empty array if none."]
}
${!isNai ? 'Set "characters": [] for non-NovelAI providers.' : 'Set "characters": [] if there are no characters (e.g. scenery-only).'}`;
}

export function buildComposerPrompts({
  idea = "",
  mode = "compile",
  targetPreset = "novelai-v5-compiler",
  depth = "balanced",
  requestedSkills = [],
  autoDetectSkills = true,
  currentState = {},
} = {}) {
  const activeSkills = detectSpecialistSkills({
    idea,
    currentState,
    mode,
    targetPreset,
    requestedSkills,
    autoDetect: autoDetectSkills,
  });

  const maxCharsPerSection = depth === "compact" ? 900 : depth === "deep" ? 3600 : 1900;
  const maxTagCats = depth === "compact" ? 3 : depth === "deep" ? 8 : 5;
  const tagsPerCat = depth === "compact" ? 8 : depth === "deep" ? 16 : 12;

  const docsUsed = [];
  const docExcerpts = [];
  const seenExcerpts = new Set();

  if (targetPreset.startsWith("novelai")) {
    // Always include a targeted core excerpt on balanced/deep
    if (depth !== "compact") {
      const coreEx = getGuideSectionExcerpt("v5-instructions", "Tags vs natural language", Math.min(1400, maxCharsPerSection));
      if (coreEx) {
        seenExcerpts.add(`${coreEx.docId}:${coreEx.heading}`);
        docsUsed.push(`${coreEx.fileName} § ${coreEx.heading}`);
        docExcerpts.push(coreEx.text);
      }
    }

    for (const skillId of activeSkills) {
      const skill = COMPOSER_SPECIALIST_SKILLS.find((s) => s.id === skillId);
      if (!skill) continue;
      for (const ref of skill.guideSections) {
        const key = `${ref.docId}:${ref.heading}`;
        if (seenExcerpts.has(key)) continue;
        const ex = getGuideSectionExcerpt(ref.docId, ref.heading, maxCharsPerSection);
        if (ex) {
          seenExcerpts.add(key);
          docsUsed.push(`${ex.fileName} § ${ex.heading}`);
          docExcerpts.push(ex.text);
        }
      }
    }
  }

  // Retrieve verified Danbooru/Gelbooru canonical tags matching the idea + current prompt
  const queryText = [idea, currentState.prompt || ""].filter(Boolean).join(" ");
  const tagGroups = selectRelevantTagsForIdea(queryText, {
    maxCategories: maxTagCats,
    tagsPerCategory: tagsPerCat,
  });
  const tagsInjected = tagGroups.reduce((sum, g) => sum + g.tags.length, 0);

  const systemParts = [buildCoreSystemRules(targetPreset)];

  if (docExcerpts.length > 0) {
    systemParts.push(`## RETRIEVED NOVELAI V5 DOCUMENTATION EXCERPTS\n${docExcerpts.join("\n\n")}`);
  }

  if (targetPreset.startsWith("novelai") && tagGroups.length > 0) {
    const tagBlock = tagGroups
      .map((g) => `- **${g.name}**: ${g.tags.join(", ")}`)
      .join("\n");
    const pitfallSlice =
      depth === "compact" ? TAG_CATALOG_META.pitfalls.slice(0, 8) : TAG_CATALOG_META.pitfalls;
    const pitfallBlock = pitfallSlice
      .map((p) => `- Avoid \`${p.avoid}\` → use \`${p.use}\` (${p.reason})`)
      .join("\n");
    systemParts.push(
      `## VERIFIED DANBOORU & GELBOORU TAG CATALOG (Prefer these canonical tags)\n${tagBlock}\n\n### Known Tag Pitfalls to Avoid\n${pitfallBlock}`
    );
  }

  systemParts.push(buildOutputSchemaContract(targetPreset));
  const systemPrompt = systemParts.join("\n\n");

  // Build user prompt based on mode
  const userParts = [];
  userParts.push(`Mode: ${mode.toUpperCase()}`);
  userParts.push(`Active Target Preset: ${targetPreset}`);
  if (activeSkills.length > 0) {
    userParts.push(`Active Specialist Skills: ${activeSkills.join(", ")}`);
  }

  if (mode === "refine" || mode === "diagnose") {
    const snapshot = {
      provider: currentState.provider || "",
      model: currentState.model || "",
      aspectRatio: currentState.aspectRatio || "",
      resolution: currentState.resolution || "",
      tools: Array.isArray(currentState.tools) ? currentState.tools : [],
      prompt: currentState.prompt || "",
      negativePrompt: currentState.negativePrompt || "",
      ucPreset: currentState.ucPreset ?? null,
      steps: currentState.steps ?? null,
      scale: currentState.scale ?? null,
      cfgRescale: currentState.cfgRescale ?? null,
      sampler: currentState.sampler || "",
      seed: currentState.seed ?? null,
      useCoords: Boolean(currentState.useCoords),
      characters: Array.isArray(currentState.characters) ? currentState.characters : [],
      referenceCount: Number(currentState.referenceCount) || 0,
      referenceMode: currentState.referenceMode || "",
    };
    userParts.push(`Current Studio State:\n\`\`\`json\n${JSON.stringify(snapshot, null, 2)}\n\`\`\``);
  }

  if (mode === "compile") {
    userParts.push(`User Image Idea:\n${idea.trim()}`);
  } else if (mode === "refine") {
    userParts.push(
      `Requested Refinement (preserve unaffected fields & keep single-variable iteration discipline):\n${idea.trim()}`
    );
  } else {
    userParts.push(
      `Reported Issue / Diagnostic Request (audit against the V5 29-point Diagnostic Checklist, explain root causes in "explanation", and output the fixed prompt & settings):\n${
        idea.trim() || "Audit the current prompt and settings for V5 pitfalls, conflicts, and optimization opportunities."
      }`
    );
  }

  return {
    systemPrompt,
    userPrompt: userParts.join("\n\n"),
    skillsUsed: activeSkills,
    docsUsed,
    tagsInjected,
  };
}

// ─── Deterministic V5 Prompt Linter & Auto-Fixer ─────────────────────────────

const PRESERVED_UNDERSCORE_TOKENS = new Set([
  "@_@",
  ">_<",
  "^_^",
  "o_o",
  "0_0",
  "t_t",
  "=_=",
  "-_-",
  ";_;",
  "x_x",
  "u_u",
  "q_q",
  "d_b",
  "+_+",
  "$_$",
  "*_*",
]);

const NAI_V5_EXACT_RENAMES = Object.freeze({
  v: "peace sign",
  "double v": "double peace",
  "|_|": "bar eyes",
  "\\||/": "open \\m/",
  ":|": "neutral face",
  ";|": "neutral face",
  "<|> <|>": "neco-arc eyes",
  "eyepatch bikini": "square bikini",
  "tachi-e": "character image",
});

/**
 * Normalizes emphasis closing boundaries so `.::` and `<word+digit>::` never misparse as 0-weight or 500 error.
 * Walks tokens tracking whether we are inside a numeric weight span (`num:: ... ::`).
 */
function guardNovelAiWeightClosings(text, fixes, warnings) {
  let out = String(text || "");
  if (!out.includes("::")) return out;

  // 1. Fix `.::` -> `. ::` (per v12 docs: `.::` is parsed as weight 0!)
  if (/\.::/.test(out)) {
    out = out.replace(/\.::/g, ". ::");
    fixes.push('Inserted safety space before closing "::" after full stop (prevents V5 0-weight drop).');
  }

  // 2. Scan numeric emphasis spans: open on `(-?\d+(?:\.\d+)?|-)::` and close on next `::`
  // If the text immediately before a closing `::` ends with a digit (e.g. `1.4::artist:name3008::`),
  // insert a space before `::` -> `1.4::artist:name3008 ::`.
  const re = /(-?(?:\d+(?:\.\d+)?|\.\d+)?)::/g;
  let result = "";
  let lastIdx = 0;
  let inWeight = false;
  let m;
  let fixedDigitClose = false;

  while ((m = re.exec(out)) !== null) {
    const full = m[0];
    const numPrefix = m[1];
    const start = m.index;
    const prevChar = start > 0 ? out[start - 1] : "";

    if (!inWeight) {
      // Check if this is a legitimate weight opener (`1.4::`, `0.6::`, `-1::`, `-::`)
      if (numPrefix && (start === 0 || /[\s,|{\[\(]/.test(prevChar))) {
        inWeight = true;
        result += out.slice(lastIdx, start + full.length);
        lastIdx = start + full.length;
        continue;
      }
      // Bare `::` outside an open span (e.g., closing curly brackets `{{rain::`) — leave as-is
      result += out.slice(lastIdx, start + full.length);
      lastIdx = start + full.length;
    } else {
      // Inside a weighted span: encountering `::` closes it!
      if (numPrefix && /\d$/.test(numPrefix) && start > lastIdx && /[a-zA-Z0-9_)\]]/.test(prevChar)) {
        // e.g. `1.4::artist:shion1350::` -> regex matched `1350::`! Keep `1350` inside the tag and add space before `::`
        result += out.slice(lastIdx, start) + numPrefix + " ::";
        fixedDigitClose = true;
      } else if (numPrefix && numPrefix !== "-") {
        // Rare case: a standalone number right before `::` like `1.2::year 2026::`
        result += out.slice(lastIdx, start) + numPrefix + " ::";
        fixedDigitClose = true;
      } else {
        result += out.slice(lastIdx, start + full.length);
      }
      inWeight = false;
      lastIdx = start + full.length;
    }
  }
  result += out.slice(lastIdx);

  if (fixedDigitClose) {
    fixes.push('Inserted safety space before closing "::" after trailing digits (prevents V5 misparsed weight / HTTP 500).');
  }
  if (inWeight) {
    warnings.push('Detected an unclosed numeric emphasis span (missing closing "::").');
  }

  return result;
}

function normalizeTagSegment(segment, fixes) {
  let s = String(segment || "");
  if (!s.trim()) return s;

  // Fix spaces right after category prefixes: `artist: foo` -> `artist:foo`
  const prefixFixed = s.replace(/\b(artist|character|copyright|species):\s+/gi, (_, p) => `${p.toLowerCase()}:`);
  if (prefixFixed !== s) {
    fixes.push("Removed space after category prefix (V5 requires no space after artist:/character:/copyright:/species:).");
    s = prefixFixed;
  }

  // Convert underscores to spaces in Danbooru-style tag words while preserving emotes, res_mult:, and quoted text
  const leadingWs = s.match(/^\s*/)?.[0] || "";
  const trailingWs = s.match(/\s*$/)?.[0] || "";
  const core = s.trim();

  // Do not alter prose sentences (heuristic: >= 5 words with sentence punctuation or quotes)
  const looksLikeProse = /["“”「」]/.test(core) || /\bte?xt:/i.test(core) || core.split(/\s+/).length >= 6;
  if (!looksLikeProse) {
    const lowerCore = core.toLowerCase();
    // Exact V5 pipe-rename check
    if (Object.prototype.hasOwnProperty.call(NAI_V5_EXACT_RENAMES, lowerCore)) {
      const replacement = NAI_V5_EXACT_RENAMES[lowerCore];
      fixes.push(`Renamed "${core}" → "${replacement}" per NovelAI V5 official rename list.`);
      return `${leadingWs}${replacement}${trailingWs}`;
    }

    // Replace underscores inside tag tokens unless preserved emote or res_mult
    if (
      core.includes("_") &&
      !PRESERVED_UNDERSCORE_TOKENS.has(lowerCore) &&
      !/^res_mult:/i.test(core) &&
      !/^[><@^*oO0tT=;_$-]+$/.test(core)
    ) {
      const replaced = core.replace(/(?<=[a-zA-Z0-9)])_(?=[a-zA-Z0-9(])/g, " ");
      if (replaced !== core) {
        fixes.push(`Converted underscore(s) to space in tag "${core}" → "${replaced}".`);
        s = `${leadingWs}${replaced}${trailingWs}`;
      }
    }
  }

  return s;
}

function lintTagListString(rawText, fixes, warnings) {
  let text = String(rawText || "").trim();
  if (!text) return "";

  // Preserve trailing `Text:` / `teXt:` verbatim
  let textTail = "";
  const textIdx = text.search(/(?:^|[,\n]\s*)te?xt:/i);
  if (textIdx >= 0) {
    textTail = text.slice(textIdx);
    text = text.slice(0, textIdx).trim();
  }

  // Split cautiously by commas outside double quotes
  const segments = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === "," && !inQuotes) {
      segments.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur) segments.push(cur);

  const normalized = segments.map((seg) => normalizeTagSegment(seg, fixes)).join(",");
  let combined = textTail ? `${normalized.replace(/,\s*$/, "")}${textTail.startsWith(",") || textTail.startsWith("\n") ? "" : ", "}${textTail}` : normalized;

  // Guard `.::` and `<digit>::`
  combined = guardNovelAiWeightClosings(combined, fixes, warnings);

  // Clean double commas / excess spacing
  combined = combined.replace(/,\s*,+/g, ", ").replace(/\s{2,}/g, " ").trim();
  return combined;
}

export function lintAndFixPromptDraft(
  draft = {},
  { targetPreset = "novelai-v5-compiler", modelId = "" } = {}
) {
  const isNai = targetPreset.startsWith("novelai");
  const isV5 = targetPreset === "novelai-v5-compiler" || String(modelId || "").startsWith("nai-diffusion-5");
  const isV5Medium = String(modelId || draft.recommendedSettings?.model || "") === "nai-diffusion-5-full-medium";

  const fixes = [];
  const warnings = Array.isArray(draft.warnings) ? [...draft.warnings] : [];
  const addFix = (msg) => {
    if (msg && !fixes.includes(msg)) fixes.push(msg);
  };
  const addWarn = (msg) => {
    if (msg && !warnings.includes(msg)) warnings.push(msg);
  };

  let basePrompt = String(draft.basePrompt ?? draft.prompt ?? "").trim();
  let negativePrompt = String(draft.negativePrompt ?? draft.uc ?? "").trim();
  const rawChars = Array.isArray(draft.characters) ? draft.characters : [];
  const rec = draft.recommendedSettings && typeof draft.recommendedSettings === "object"
    ? { ...draft.recommendedSettings }
    : {};

  if (!isNai) {
    return {
      result: {
        basePrompt,
        negativePrompt,
        characters: [],
        recommendedSettings: rec,
        explanation: String(draft.explanation || "").trim(),
        warnings,
      },
      lintFixes: fixes,
      lintWarnings: warnings,
    };
  }

  // Lint base prompt & negative prompt
  const baseFixes = [];
  basePrompt = lintTagListString(basePrompt, baseFixes, warnings);
  for (const f of baseFixes) addFix(f);

  const ucFixes = [];
  negativePrompt = lintTagListString(negativePrompt, ucFixes, warnings);
  for (const f of ucFixes) addFix(f);

  // Clean & validate characters
  const maxChars = isV5 ? 22 : 6;
  const characters = rawChars.slice(0, maxChars).map((c, idx) => {
    const cFixes = [];
    let cPrompt = lintTagListString(c?.prompt || "", cFixes, warnings);
    let cUc = lintTagListString(c?.uc || "", cFixes, warnings);
    for (const f of cFixes) addFix(f);

    // Strip `solo` if placed inside a character box (suppresses other characters!)
    if (/(?:^|,\s*)solo(?:\s*,|$)/i.test(cPrompt)) {
      cPrompt = cPrompt
        .replace(/(?:^|,\s*)solo(?=\s*,|$)/gi, "")
        .replace(/^,\s*|\s*,\s*$/g, "")
        .replace(/,\s*,+/g, ", ")
        .trim();
      addFix(`Removed "solo" from Character ${idx + 1} box ("solo" belongs only in Base Prompt for single-character images).`);
    }

    return {
      label: String(c?.label || `Character ${idx + 1}`).trim(),
      prompt: cPrompt,
      uc: cUc,
      x: sanitizeNovelAiCoordinate(c?.x, 0.5),
      y: sanitizeNovelAiCoordinate(c?.y, 0.5),
    };
  });

  // If multi-character, strip `solo` from basePrompt
  if (characters.length >= 2 && /(?:^|,\s*)solo(?:\s*,|$)/i.test(basePrompt)) {
    basePrompt = basePrompt
      .replace(/(?:^|,\s*)solo(?=\s*,|$)/gi, "")
      .replace(/^,\s*|\s*,\s*$/g, "")
      .replace(/,\s*,+/g, ", ")
      .trim();
    addFix('Removed "solo" from multi-character Base Prompt.');
  }

  // V5-specific checks
  if (isV5) {
    // Obsolete V4.5 quality stack check
    const obsoleteHits = [];
    for (const bad of ["absurdres", "incredibly absurdres", "highres", "best quality"]) {
      const re = new RegExp(`(?:^|,\\s*)${bad.replace(/\s+/g, "\\s+")}(?:\\s*,|$)`, "i");
      if (re.test(basePrompt)) obsoleteHits.push(bad);
    }
    if (obsoleteHits.length > 0) {
      addWarn(
        `Obsolete V4.5 quality/meta tag(s) detected in V5 prompt (${obsoleteHits.join(", ")}). On V5, absurdres/highres cause white outlines and best quality washes out color.`
      );
    }

    // Complexity tag inside UC at full weight
    if (/(?:^|,\s*)(?:low|medium|high|ultra)\s+complexity(?:\s*,|$)/i.test(negativePrompt)) {
      addWarn("Full-weight complexity tag detected in Undesired Content — on V5 this breaks output; weaken to <=0.5 or remove.");
    }

    // Duplicated UC preset string inside negativePrompt
    const activeUcPreset = Number.isInteger(Number(rec.ucPreset)) ? Number(rec.ucPreset) : 3;
    const presetStr = getNovelAiUcPresetString(rec.model || "nai-diffusion-5-full", activeUcPreset);
    if (presetStr && negativePrompt) {
      const normP = presetStr.toLowerCase().replace(/\s+/g, " ");
      const normN = negativePrompt.toLowerCase().replace(/\s+/g, " ");
      if (normN.includes(normP)) {
        negativePrompt = negativePrompt
          .replace(new RegExp(presetStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "")
          .replace(/^[\s,]+|[\s,]+$/g, "")
          .replace(/,\s*,+/g, ", ");
        addFix("Stripped duplicated UC preset string from custom Undesired Content (presets already stack automatically).");
      }
    }

    // Pitfall warnings
    const lowerBase = basePrompt.toLowerCase();
    if (/(?:^|,\s*)anime screenshot(?:\s*,|$)/i.test(lowerBase)) {
      addWarn('`anime screenshot` is degraded in V5; prefer `anime coloring` unless targeting retro flat cel frames.');
    }
    if (/(?:^|,\s*)elf ears(?:\s*,|$)/i.test(lowerBase)) {
      addWarn('`elf ears` aliases to both `pointy ears` and `elf`; prefer `pointy ears` to avoid elf style baggage.');
    }
    if (/(?:^|,\s*)glare(?:\s*,|$)/i.test(lowerBase) || /(?:^|,\s*)glare(?:\s*,|$)/i.test(negativePrompt.toLowerCase())) {
      addWarn('`glare` aliases to `glaring` (facial expression); use `lens flare`, `bloom`, or `overexposure` for lighting.');
    }
    if (/(?:^|,\s*)(?:white skin|black skin)(?:\s*,|$)/i.test(lowerBase)) {
      addWarn('`white skin` / `black skin` are unnatural colored-skin tags on Danbooru; use `pale skin` or `dark skin` for natural tones.');
    }
    if (/\bno (?:glasses|eyeglass|hat|hats|background)\b/i.test(lowerBase)) {
      addWarn('Avoid phrase negations like "no glasses" in positive prompt — move the unwanted item into Undesired Content instead.');
    }

    // Check text + Quality Tags / Heavy UC conflict
    if (/"[^"\n]+"/.test(basePrompt) && rec.qualityTags === true) {
      addWarn('Quoted text detected while Quality Tags are enabled (appends `no text`). If short text fails to render, disable Quality Tags and switch UC Preset to Light.');
    }

    if (isV5Medium) {
      rec.steps = 14;
      rec.sampler = "k_euler_ancestral";
      rec.cfgRescale = 0;
      if (negativePrompt) {
        addWarn("V5 Medium Effort locks UC implicitly to Heavy and ignores custom UC. Switch to V5 Full (High Effort) or convert essential exclusions to negative emphasis (-2::tag::).");
      }
    }
  }

  return {
    result: {
      basePrompt,
      negativePrompt,
      characters,
      recommendedSettings: rec,
      explanation: String(draft.explanation || "").trim(),
      warnings,
    },
    lintFixes: fixes,
    lintWarnings: warnings,
  };
}

// ─── Dual JSON + NovelAI v12 Fenced Markdown Parser ──────────────────────────

function extractFirstJsonObject(raw) {
  const cleaned = stripThinkBlocks(raw)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();

  // Direct parse
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Try balanced brace extraction
  }

  const start = cleaned.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(cleaned.slice(start, i + 1));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed;
          }
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseV12MarkdownFallback(raw) {
  const text = stripThinkBlocks(raw);
  const blockRe = /\*\*([^*]+)\*\*([^\n]*)\n+```[^\n]*\n([\s\S]*?)```/g;
  const draft = {
    basePrompt: "",
    negativePrompt: "",
    characters: [],
    recommendedSettings: {},
    explanation: "",
    warnings: [],
  };

  let matchedAny = false;
  let m;
  while ((m = blockRe.exec(text)) !== null) {
    matchedAny = true;
    const label = m[1].trim().toLowerCase();
    const tail = m[2].trim();
    const content = m[3].trim();
    const cleanVal = /^\(none\)$/i.test(content) ? "" : content;

    if (label.includes("base prompt")) {
      draft.basePrompt = cleanVal;
    } else if (label.includes("undesired content") || label.includes("negative")) {
      draft.negativePrompt = cleanVal;
    } else if (label.startsWith("character")) {
      const xm = tail.match(/x\s*[≈=~:]\s*([0-9.]+)/i);
      const ym = tail.match(/y\s*[≈=~:]\s*([0-9.]+)/i);
      draft.characters.push({
        label: `${m[1].trim()}${tail ? ` ${tail.replace(/^[—–-]\s*/, "")}` : ""}`.trim(),
        prompt: cleanVal,
        uc: "",
        x: xm ? sanitizeNovelAiCoordinate(xm[1], 0.5) : 0.5,
        y: ym ? sanitizeNovelAiCoordinate(ym[1], 0.5) : 0.5,
      });
    } else if (label.includes("model") && label.includes("setting")) {
      const stepsM = cleanVal.match(/Steps:\s*(\d+)/i);
      const cfgM = cleanVal.match(/(?:Guidance|CFG|Scale):\s*([0-9.]+)/i);
      const rescaleM = cleanVal.match(/Rescale:\s*([0-9.]+)/i);
      if (stepsM) draft.recommendedSettings.steps = Number(stepsM[1]);
      if (cfgM) draft.recommendedSettings.scale = Number(cfgM[1]);
      if (rescaleM) draft.recommendedSettings.cfgRescale = Number(rescaleM[1]);
      if (/Human Focus/i.test(cleanVal)) draft.recommendedSettings.ucPreset = 3;
      else if (/Furry Focus/i.test(cleanVal)) draft.recommendedSettings.ucPreset = 2;
      else if (/Light/i.test(cleanVal)) draft.recommendedSettings.ucPreset = 1;
      else if (/Heavy/i.test(cleanVal)) draft.recommendedSettings.ucPreset = 0;
      else if (/None/i.test(cleanVal)) draft.recommendedSettings.ucPreset = 4;
    }
  }

  return matchedAny ? draft : null;
}

export function parseComposerLlmResponse(rawText = "") {
  const jsonObj = extractFirstJsonObject(rawText);
  if (jsonObj) {
    return {
      parsedFrom: "json",
      draft: {
        basePrompt: String(jsonObj.basePrompt ?? jsonObj.base_prompt ?? jsonObj.prompt ?? ""),
        negativePrompt: String(jsonObj.negativePrompt ?? jsonObj.negative_prompt ?? jsonObj.uc ?? ""),
        characters: Array.isArray(jsonObj.characters) ? jsonObj.characters : [],
        recommendedSettings:
          jsonObj.recommendedSettings && typeof jsonObj.recommendedSettings === "object"
            ? jsonObj.recommendedSettings
            : jsonObj.settings && typeof jsonObj.settings === "object"
            ? jsonObj.settings
            : {},
        explanation: String(jsonObj.explanation ?? jsonObj.notes ?? ""),
        warnings: Array.isArray(jsonObj.warnings) ? jsonObj.warnings.map(String) : [],
      },
    };
  }

  const mdDraft = parseV12MarkdownFallback(rawText);
  if (mdDraft) {
    return { parsedFrom: "v12-markdown", draft: mdDraft };
  }

  return {
    parsedFrom: "plain-text",
    draft: {
      basePrompt: stripThinkBlocks(rawText),
      negativePrompt: "",
      characters: [],
      recommendedSettings: {},
      explanation: "LLM returned plain text rather than structured JSON; placed output into Base Prompt.",
      warnings: ["Model did not follow JSON schema strictly — review prompt fields before applying."],
    },
  };
}

// ─── Main Orchestrator ───────────────────────────────────────────────────────

export async function composePromptWithLlm({
  connection,
  idea = "",
  mode = "compile",
  targetPreset = "",
  depth = "balanced",
  requestedSkills = [],
  autoDetectSkills = true,
  currentState = {},
  modelOverride = "",
  callCompletionFn = callLlmCompletion,
} = {}) {
  if (!connection) {
    throw new ProviderApiError({
      code: "validation_error",
      message: "No LLM Connection is configured or selected for the Prompt Composer.",
      hint: "Open Settings → LLM Composer to add an OpenAI, Gemini, Claude, OpenRouter, Ollama, or Custom LLM connection.",
      status: 400,
    });
  }

  const cleanMode = ["compile", "refine", "diagnose"].includes(mode) ? mode : "compile";
  const cleanDepth = ["compact", "balanced", "deep"].includes(depth) ? depth : "balanced";
  const effectivePreset =
    COMPOSER_TARGET_PRESETS.some((p) => p.id === targetPreset)
      ? targetPreset
      : inferTargetPreset(currentState.provider, currentState.model);

  if (cleanMode !== "diagnose" && !String(idea || "").trim()) {
    throw new ProviderApiError({
      code: "validation_error",
      message: cleanMode === "refine"
        ? "Describe what you want to refine in the current prompt."
        : "Enter an image idea or creative brief to compose a prompt.",
      status: 400,
    });
  }

  const built = buildComposerPrompts({
    idea,
    mode: cleanMode,
    targetPreset: effectivePreset,
    depth: cleanDepth,
    requestedSkills,
    autoDetectSkills,
    currentState,
  });

  const completion = await callCompletionFn(connection, {
    systemPrompt: built.systemPrompt,
    userPrompt: built.userPrompt,
    modelOverride: modelOverride || connection.selectedModel || "",
    jsonMode: true,
    maxTokens: cleanDepth === "deep" ? 3072 : 2048,
    timeoutMs: 60_000,
  });

  const parsed = parseComposerLlmResponse(completion.text);
  const linted = lintAndFixPromptDraft(parsed.draft, {
    targetPreset: effectivePreset,
    modelId: parsed.draft?.recommendedSettings?.model || currentState.model || "",
  });

  return {
    ok: true,
    mode: cleanMode,
    targetPreset: effectivePreset,
    depth: cleanDepth,
    parsedFrom: parsed.parsedFrom,
    result: linted.result,
    lintFixes: linted.lintFixes,
    lintWarnings: linted.lintWarnings,
    skillsUsed: built.skillsUsed,
    docsUsed: built.docsUsed,
    tagsInjected: built.tagsInjected,
    llmMeta: {
      connectionId: connection.id || "",
      connectionName: connection.name || connection.providerPreset || "LLM",
      providerPreset: connection.providerPreset || "custom",
      model: completion.model,
      protocol: completion.protocol,
      elapsedMs: completion.elapsedMs,
      usage: completion.usage || null,
    },
  };
}
