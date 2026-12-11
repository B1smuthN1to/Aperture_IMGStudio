/**
 * Canonical Model Capability Registry & Dimension Solver
 * Shared by Backend API Router (server/) and Frontend Studio UI (public/).
 * Based on late-2026 OpenAI Image/Responses API and Google Gemini (Nano Banana) API specifications.
 */

export const PROVIDERS = {
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    badge: "Nano Banana",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    authHeader: "x-goog-api-key",
    transports: [
      { id: "generateContent", label: "GenerateContent API (:generateContent)" },
      { id: "interactions", label: "Interactions API (/interactions)" },
    ],
    defaultTransport: "generateContent",
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    badge: "GPT-Image",
    defaultBaseUrl: "https://api.openai.com/v1",
    authHeader: "Authorization",
    transports: [
      { id: "images", label: "Images API (/images/generations & /edits)" },
      { id: "responses", label: "Responses API (/responses tool mode)" },
    ],
    defaultTransport: "images",
  },
};

export const GEMINI_EXTENDED_RATIOS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "4:5",
  "5:4",
  "21:9",
  "4:1",
  "1:4",
  "8:1",
  "1:8",
];

export const GEMINI_STANDARD_RATIOS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "4:5",
  "5:4",
  "21:9",
];

export const OPENAI_FLEX_RATIOS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "21:9",
  "3:1",
  "1:3",
];

export const MODELS = [
  // ─── GOOGLE GEMINI (NANO BANANA FAMILY) ───────────────────────────────
  {
    id: "gemini-nano-banana-3",
    provider: "gemini",
    name: "Gemini Nano Banana 3",
    tier: "Flagship",
    description:
      "Latest multimodal image generator & editor with native alpha transparency, 1K–8K resolution, visual thinking, and Google Web/Image Search grounding.",
    aspectRatios: GEMINI_EXTENDED_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K", hint: "~1 MP (1024×1024 eq.)" },
      { id: "2K", label: "2K", hint: "~4.2 MP (2048×2048 eq.)" },
      { id: "4K", label: "4K", hint: "~16.7 MP (4096×4096 eq.)" },
      { id: "8K", label: "8K", hint: "~67 MP (8192×8192 eq.)" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "thinkingLevel",
      levels: [
        { id: "minimal", label: "Minimal", hint: "Fastest latency" },
        { id: "medium", label: "Medium", hint: "Balanced default" },
        { id: "high", label: "High", hint: "Complex layouts & dense scenes" },
      ],
      defaultLevel: "medium",
    },
    tools: [
      {
        id: "web_search",
        label: "Google Web Search",
        description: "Ground facts, current events, and visual details via Google Web Search.",
      },
      {
        id: "image_search",
        label: "Google Image Grounding",
        description: "Retrieve web reference imagery via Google Image Search.",
      },
      {
        id: "transparent_bg",
        label: "Alpha Transparency",
        description: "Force RGBA PNG output with native transparent background.",
      },
    ],
    maxImages: 4,
    nativeBatch: false,
    batchNote: "Runs parallel generation calls when count > 1",
    maxReferenceImages: 14,
    outputFormats: ["png", "jpeg"],
  },
  {
    id: "gemini-nano-banana-2.1",
    provider: "gemini",
    name: "Gemini Nano Banana 2.1",
    tier: "Balanced",
    description:
      "High-efficiency image generation and conversational editing with 14 aspect ratios, 1K–4K output, configurable thinking, and Search grounding.",
    aspectRatios: GEMINI_EXTENDED_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K", hint: "1024×1024 base" },
      { id: "2K", label: "2K", hint: "2048×2048 base" },
      { id: "4K", label: "4K", hint: "4096×4096 base" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "thinkingLevel",
      levels: [
        { id: "minimal", label: "Minimal", hint: "Low latency" },
        { id: "medium", label: "Medium", hint: "Balanced default" },
        { id: "high", label: "High", hint: "Deep composition planning" },
      ],
      defaultLevel: "medium",
    },
    tools: [
      {
        id: "web_search",
        label: "Google Web Search",
        description: "Ground generation with live Google Web Search context.",
      },
      {
        id: "image_search",
        label: "Google Image Grounding",
        description: "Include Google Image Search visual context.",
      },
    ],
    maxImages: 4,
    nativeBatch: false,
    batchNote: "Runs parallel generation calls when count > 1",
    maxReferenceImages: 14,
    outputFormats: ["png", "jpeg"],
  },
  {
    id: "gemini-3.1-flash-image",
    provider: "gemini",
    name: "Gemini 3.1 Flash Image",
    tier: "Fast 4K",
    description:
      "Nano Banana 2 workhorse model supporting 512px–4K output, up to 14 reference images, minimal/high thinking, and Google Search grounding.",
    aspectRatios: GEMINI_EXTENDED_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "512px", label: "512px", hint: "Rapid 0.5K preview" },
      { id: "1K", label: "1K", hint: "1024×1024 standard" },
      { id: "2K", label: "2K", hint: "2048×2048 high-res" },
      { id: "4K", label: "4K", hint: "4096×4096 ultra" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "thinkingLevel",
      levels: [
        { id: "minimal", label: "Minimal", hint: "Default fast mode" },
        { id: "high", label: "High", hint: "Extended visual reasoning" },
      ],
      defaultLevel: "minimal",
    },
    tools: [
      {
        id: "web_search",
        label: "Google Web Search",
        description: "Ground generation with Google Web Search.",
      },
      {
        id: "image_search",
        label: "Google Image Grounding",
        description: "Ground visual attributes with Google Image Search.",
      },
    ],
    maxImages: 4,
    nativeBatch: false,
    batchNote: "Runs parallel generation calls when count > 1",
    maxReferenceImages: 14,
    outputFormats: ["png", "jpeg"],
  },
  {
    id: "gemini-3.1-flash-lite-image",
    provider: "gemini",
    name: "Gemini 3.1 Flash Lite Image",
    tier: "Ultra-Fast",
    description:
      "Nano Banana 2 Lite: lowest-cost, highest-velocity Gemini image model with 512px–4K output and minimal/high thinking.",
    aspectRatios: GEMINI_EXTENDED_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "512px", label: "512px", hint: "Fastest draft" },
      { id: "1K", label: "1K", hint: "Standard 1K" },
      { id: "2K", label: "2K", hint: "Crisp 2K" },
      { id: "4K", label: "4K", hint: "4K output" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "thinkingLevel",
      levels: [
        { id: "minimal", label: "Minimal", hint: "Default ultra-low latency" },
        { id: "high", label: "High", hint: "Higher composition accuracy" },
      ],
      defaultLevel: "minimal",
    },
    tools: [],
    maxImages: 4,
    nativeBatch: false,
    batchNote: "Runs parallel generation calls when count > 1",
    maxReferenceImages: 3,
    outputFormats: ["png", "jpeg"],
  },
  {
    id: "gemini-3-pro-image",
    provider: "gemini",
    name: "Gemini 3 Pro Image",
    tier: "Pro Reasoning",
    description:
      "Nano Banana Pro: advanced built-in reasoning for complex instructions, multi-character consistency, and crisp typography up to 4K.",
    aspectRatios: GEMINI_STANDARD_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K", hint: "1024×1024 base" },
      { id: "2K", label: "2K", hint: "2048×2048 base" },
      { id: "4K", label: "4K", hint: "4096×4096 base" },
    ],
    defaultResolution: "2K",
    thinking: {
      supported: true,
      paramName: "thinkingLevel",
      levels: [
        { id: "low", label: "Low", hint: "Lighter reasoning pass" },
        { id: "high", label: "High", hint: "Full Pro reasoning depth" },
      ],
      defaultLevel: "high",
    },
    tools: [
      {
        id: "web_search",
        label: "Google Web Search",
        description: "Ground prompts with live Google Search knowledge.",
      },
    ],
    maxImages: 4,
    nativeBatch: false,
    batchNote: "Runs parallel generation calls when count > 1",
    maxReferenceImages: 14,
    outputFormats: ["png", "jpeg"],
  },
  {
    id: "gemini-2.5-flash-image",
    provider: "gemini",
    name: "Gemini 2.5 Flash Image",
    tier: "Legacy 1K",
    description:
      "Original Nano Banana 1K model. Fixed 1K resolution tier, no configurable thinking levels or external search tools.",
    aspectRatios: GEMINI_STANDARD_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [],
    defaultResolution: null,
    thinking: {
      supported: false,
      levels: [],
      defaultLevel: null,
    },
    tools: [],
    maxImages: 4,
    nativeBatch: false,
    batchNote: "Runs parallel generation calls when count > 1",
    maxReferenceImages: 3,
    outputFormats: ["png", "jpeg"],
  },

  // ─── OPENAI (GPT-IMAGE & DALL-E FAMILY) ───────────────────────────────
  {
    id: "gpt-image-2.6-sunburst",
    provider: "openai",
    name: "GPT-Image 2.6 Sunburst",
    tier: "Flagship Precision",
    description:
      "OpenAI flagship model for high-precision visual design, dense text rendering, complexity planning, custom 16px-grid 4K sizes, transparency, and SVG/Responses tools.",
    aspectRatios: OPENAI_FLEX_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K (Standard)", hint: "~1 MP (e.g. 1024×1024) · High quality" },
      { id: "2K", label: "2K (HD)", hint: "~3.7 MP (e.g. 2048×2048) · XHigh quality" },
      { id: "4K", label: "4K (Ultra)", hint: "Up to 3840×2160 (8.29 MP) · Max quality" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "complexity",
      levels: [
        { id: "low", label: "Low", hint: "Fast focused edits" },
        { id: "medium", label: "Medium", hint: "Balanced scene planning" },
        { id: "high", label: "High", hint: "Dense text & multi-object composition" },
      ],
      defaultLevel: "high",
    },
    tools: [
      {
        id: "web_search",
        label: "Web Search (Responses API)",
        description: "Routes via /v1/responses orchestrator with web_search + image_generation tools.",
        requiresResponsesApi: true,
      },
      {
        id: "transparent_bg",
        label: "Transparent Background",
        description: "Sets background='transparent' (PNG/WebP alpha channel).",
      },
      {
        id: "svg_vector",
        label: "Vector SVG Output",
        description: "Authors clean static vector SVG (sets output_format='svg', n=1).",
        forcesSingleImage: true,
      },
    ],
    maxImages: 10,
    nativeBatch: true,
    batchNote: "Native OpenAI n=1..10 batch generation (n=1 for SVG/Responses)",
    maxReferenceImages: 16,
    flexibleDimensions: true,
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    outputFormats: ["png", "webp", "jpeg", "svg", "gif"],
  },
  {
    id: "gpt-image-2.6-flare",
    provider: "openai",
    name: "GPT-Image 2.6 Flare",
    tier: "Fast Flagship",
    description:
      "High-speed GPT-Image 2.6 sibling supporting complexity planning, flexible dimensions up to 4K, transparency, SVG output, and Responses API tools.",
    aspectRatios: OPENAI_FLEX_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K (Standard)", hint: "~1 MP (1024×1024)" },
      { id: "2K", label: "2K (HD)", hint: "~3.7 MP (2048×2048)" },
      { id: "4K", label: "4K (Ultra)", hint: "Up to 3840×2160" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "complexity",
      levels: [
        { id: "low", label: "Low", hint: "Lowest latency iteration" },
        { id: "medium", label: "Medium", hint: "Balanced planning" },
        { id: "high", label: "High", hint: "Maximum visual planning" },
      ],
      defaultLevel: "medium",
    },
    tools: [
      {
        id: "web_search",
        label: "Web Search (Responses API)",
        description: "Routes via /v1/responses with live web_search + image_generation tool.",
        requiresResponsesApi: true,
      },
      {
        id: "transparent_bg",
        label: "Transparent Background",
        description: "Sets background='transparent' for RGBA PNG.",
      },
      {
        id: "svg_vector",
        label: "Vector SVG Output",
        description: "Sets output_format='svg' (requires count=1).",
        forcesSingleImage: true,
      },
    ],
    maxImages: 10,
    nativeBatch: true,
    batchNote: "Native n=1..10 on Images API",
    maxReferenceImages: 16,
    flexibleDimensions: true,
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    outputFormats: ["png", "webp", "jpeg", "svg", "gif"],
  },
  {
    id: "gpt-image-2.5-sunburst",
    provider: "openai",
    name: "GPT-Image 2.5 Sunburst",
    tier: "Precision 2.5",
    description:
      "Proven precision editing & generation model with complexity control, xhigh/max quality, custom 16px-grid sizes, and up to 16 reference images.",
    aspectRatios: OPENAI_FLEX_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K (Standard)", hint: "1024×1024 / 1536×1024" },
      { id: "2K", label: "2K (QHD)", hint: "Up to 2560×1440 recommended" },
      { id: "4K", label: "4K (Experimental)", hint: "Up to 3840×2160 experimental" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "complexity",
      levels: [
        { id: "low", label: "Low", hint: "Fast targeted changes" },
        { id: "medium", label: "Medium", hint: "Balanced planning" },
        { id: "high", label: "High", hint: "Full layout complexity" },
      ],
      defaultLevel: "high",
    },
    tools: [
      {
        id: "web_search",
        label: "Web Search (Responses API)",
        description: "Routes via /v1/responses with web_search + image_generation tool.",
        requiresResponsesApi: true,
      },
      {
        id: "transparent_bg",
        label: "Transparent Background",
        description: "Generates RGBA PNG with transparent background.",
      },
    ],
    maxImages: 10,
    nativeBatch: true,
    batchNote: "Native n=1..10 on Images API",
    maxReferenceImages: 16,
    flexibleDimensions: true,
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    outputFormats: ["png", "webp", "jpeg"],
  },
  {
    id: "gpt-image-2.5-flare",
    provider: "openai",
    name: "GPT-Image 2.5 Flare",
    tier: "Fast 2.5",
    description:
      "Fast everyday generation and editing in the 2.5 series with complexity levels, flexible sizes, and transparent background support.",
    aspectRatios: OPENAI_FLEX_RATIOS,
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "1K", label: "1K (Standard)", hint: "1024×1024 / 1536×1024" },
      { id: "2K", label: "2K (QHD)", hint: "Up to 2560×1440" },
      { id: "4K", label: "4K (Experimental)", hint: "Up to 3840×2160" },
    ],
    defaultResolution: "1K",
    thinking: {
      supported: true,
      paramName: "complexity",
      levels: [
        { id: "low", label: "Low", hint: "Fastest generation" },
        { id: "medium", label: "Medium", hint: "Balanced planning" },
        { id: "high", label: "High", hint: "Detailed layout planning" },
      ],
      defaultLevel: "medium",
    },
    tools: [
      {
        id: "web_search",
        label: "Web Search (Responses API)",
        description: "Routes via /v1/responses with web_search + image_generation tool.",
        requiresResponsesApi: true,
      },
      {
        id: "transparent_bg",
        label: "Transparent Background",
        description: "Generates RGBA PNG with transparent background.",
      },
    ],
    maxImages: 10,
    nativeBatch: true,
    batchNote: "Native n=1..10 on Images API",
    maxReferenceImages: 16,
    flexibleDimensions: true,
    qualities: ["auto", "low", "medium", "high", "xhigh", "max"],
    outputFormats: ["png", "webp", "jpeg"],
  },
  {
    id: "gpt-image-1.5",
    provider: "openai",
    name: "GPT-Image 1.5",
    tier: "Standard Fixed-Size",
    description:
      "Fixed-dimension GPT Image model (1024×1024, 1536×1024, 1024×1536) with low/medium/high quality tiers and up to 16 reference images.",
    aspectRatios: ["1:1", "3:2", "2:3"],
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "low", label: "Draft (Low Quality)", hint: "Fastest token budget" },
      { id: "medium", label: "Standard (Medium)", hint: "Balanced detail" },
      { id: "high", label: "HD (High Quality)", hint: "Maximum 1.5 detail" },
    ],
    defaultResolution: "high",
    thinking: {
      supported: false,
      levels: [],
      defaultLevel: null,
    },
    tools: [
      {
        id: "transparent_bg",
        label: "Transparent Background",
        description: "Sets background='transparent' (PNG output).",
      },
    ],
    maxImages: 10,
    nativeBatch: true,
    batchNote: "Native n=1..10 on Images API",
    maxReferenceImages: 16,
    flexibleDimensions: false,
    qualities: ["auto", "low", "medium", "high"],
    outputFormats: ["png", "webp", "jpeg"],
  },
  {
    id: "dall-e-3",
    provider: "openai",
    name: "DALL·E 3 (Legacy)",
    tier: "Legacy Single",
    description:
      "Legacy text-to-image only model. Supports n=1 image per request, 3 fixed sizes (1024×1024, 1792×1024, 1024×1792), standard/hd quality, no reference image edits or tools.",
    aspectRatios: ["1:1", "16:9", "9:16"],
    defaultAspectRatio: "1:1",
    resolutions: [
      { id: "standard", label: "Standard", hint: "Standard detail pass" },
      { id: "hd", label: "HD", hint: "Enhanced fine detail" },
    ],
    defaultResolution: "hd",
    thinking: {
      supported: false,
      levels: [],
      defaultLevel: null,
    },
    tools: [],
    maxImages: 1,
    nativeBatch: true,
    batchNote: "DALL·E 3 strictly enforces n=1 per API call",
    maxReferenceImages: 0,
    flexibleDimensions: false,
    qualities: ["standard", "hd"],
    outputFormats: ["png"],
  },
];

export function getModelCapabilities(modelId) {
  return MODELS.find((m) => m.id === modelId) || MODELS[0];
}

export function getModelsByProvider(providerId) {
  return MODELS.filter((m) => m.provider === providerId);
}

/**
 * Computes exact OpenAI `size` ("WIDTHxHEIGHT") and `quality` parameters from
 * normalized (model, aspectRatio, resolution) settings while satisfying all
 * documented GPT-Image constraints:
 * - Both width and height divisible by 16
 * - Aspect ratio between 1:3 and 3:1
 * - Max edge <= 3840
 * - Total pixels between 655,360 and 8,294,400
 */
export function resolveOpenAiSizeAndQuality(modelCap, aspectRatio, resolution) {
  if (modelCap.id === "dall-e-3") {
    const sizeMap = {
      "1:1": "1024x1024",
      "16:9": "1792x1024",
      "9:16": "1024x1792",
    };
    return {
      size: aspectRatio ? sizeMap[aspectRatio] || "1024x1024" : "1024x1024",
      quality: resolution === "standard" || resolution === "hd" ? resolution : "hd",
    };
  }

  if (!modelCap.flexibleDimensions) {
    // gpt-image-1.5 / gpt-image-1-mini fixed sizes
    const sizeMap = {
      "1:1": "1024x1024",
      "3:2": "1536x1024",
      "2:3": "1024x1536",
    };
    const quality = ["low", "medium", "high"].includes(resolution) ? resolution : "auto";
    return {
      size: aspectRatio ? sizeMap[aspectRatio] || "1024x1024" : "auto",
      quality,
    };
  }

  // Flexible GPT-Image 2 / 2.5 / 2.6 solver
  if (!aspectRatio && !resolution) {
    return { size: "auto", quality: "auto" };
  }

  const ratioStr = aspectRatio || "1:1";
  const [rwRaw, rhRaw] = ratioStr.split(":").map(Number);
  const rw = rwRaw > 0 ? rwRaw : 1;
  const rh = rhRaw > 0 ? rhRaw : 1;
  const ratio = Math.min(3, Math.max(1 / 3, rw / rh));

  // Target pixel budgets aligned with OpenAI docs:
  // 1K: ~1.05–1.57 MP, 2K: ~3.68–4.19 MP, 4K: up to 8.29 MP (3840x2160)
  const tierBudgets = {
    "1K": { targetPixels: 1_250_000, quality: "high" },
    "2K": { targetPixels: 3_686_400, quality: "xhigh" },
    "4K": { targetPixels: 8_294_400, quality: "max" },
  };
  const tier = tierBudgets[resolution] || { targetPixels: 1_250_000, quality: "auto" };

  // Preserve canonical recommended 1K sizes when exact matches apply
  if ((!resolution || resolution === "1K") && ratioStr === "1:1") {
    return { size: "1024x1024", quality: resolution ? tier.quality : "auto" };
  }
  if ((!resolution || resolution === "1K") && ratioStr === "3:2") {
    return { size: "1536x1024", quality: resolution ? tier.quality : "auto" };
  }
  if ((!resolution || resolution === "1K") && ratioStr === "2:3") {
    return { size: "1024x1536", quality: resolution ? tier.quality : "auto" };
  }

  let width = Math.sqrt(tier.targetPixels * ratio);
  let height = width / ratio;

  // Clamp longest edge to 3840 while preserving ratio
  const maxEdge = Math.max(width, height);
  if (maxEdge > 3840) {
    const scale = 3840 / maxEdge;
    width *= scale;
    height *= scale;
  }

  // Snap to multiples of 16
  let w16 = Math.max(256, Math.min(3840, Math.round(width / 16) * 16));
  let h16 = Math.max(256, Math.min(3840, Math.round(height / 16) * 16));

  // Ensure total pixels <= 8,294,400 and >= 655,360
  while (w16 * h16 > 8_294_400 && (w16 > 256 || h16 > 256)) {
    if (w16 >= h16) w16 -= 16;
    else h16 -= 16;
  }
  while (w16 * h16 < 655_360 && w16 + 16 <= 3840 && h16 + 16 <= 3840) {
    if (w16 <= h16) w16 += 16;
    else h16 += 16;
  }

  // Enforce 1:3 .. 3:1 after rounding
  if (w16 / h16 > 3) w16 = Math.floor((h16 * 3) / 16) * 16;
  if (h16 / w16 > 3) h16 = Math.floor((w16 * 3) / 16) * 16;

  return {
    size: `${w16}x${h16}`,
    quality: resolution ? tier.quality : "auto",
  };
}
