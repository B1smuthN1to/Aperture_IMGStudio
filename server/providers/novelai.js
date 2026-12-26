/**
 * NovelAI Diffusion V5 & V4.5 Provider Adapter
 * Supports:
 * - POST {base}/ai/generate-image (txt2img, img2img, multi-character coords, V5 auto teXt:, native RGBA, Precise Reference, Vibe Transfer)
 * - POST {base}/ai/encode-vibe (on-the-fly vibe encoding when unencoded images are supplied)
 * - POST {base}/ai/augment-image (Director Tools: bg-removal, lineart, sketch, colorize, emotion, declutter)
 * - POST {base}/ai/upscale (Dedicated 4x neural upscale)
 * - GET  {base}/user/subscription (Account tier, fixed/purchased Anlas, V5 Opus battery percentage)
 */

import { createHash } from "node:crypto";
import { resolveNovelAiDimensions } from "../../shared/models.js";
import { NAI_TIERS, computeNovelAiQuotaCapacity } from "../../shared/anlas.js";
import {
  getNovelAiUcPresetString,
  getNovelAiQualityTags,
  sanitizeNovelAiCoordinate,
  appendTagsBeforeTextBlock,
} from "../../shared/novelai-presets.js";
import { extractImagesFromNovelAiBinary } from "../unzip.js";
import { ProviderApiError } from "./openai.js";

// In-memory LRU cache of encoded vibes keyed by sha256(model + infoExtracted + imageB64)
// Avoids charging the 2-Anlas /ai/encode-vibe fee repeatedly in the same server uptime
const vibeEncodingCache = new Map();
const MAX_VIBE_CACHE = 64;

function normalizeNovelAiBaseUrl(rawUrl) {
  let base = (rawUrl || "https://image.novelai.net").trim().replace(/\/+$/, "");
  base = base
    .replace(/\/ai\/(generate-image(-stream)?|augment-image|upscale|encode-vibe)$/i, "")
    .replace(/\/user\/subscription$/i, "");
  return base;
}

function buildNovelAiAuthHeaders(token, authScheme = "bearer") {
  const clean = String(token || "").trim();
  if (authScheme === "x-goog-api-key") {
    return { "x-goog-api-key": clean };
  }
  return { Authorization: `Bearer ${clean}` };
}

function stripBase64Prefix(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") {
    throw new ProviderApiError({
      code: "validation_error",
      message: "Image input is missing base64 data.",
      status: 400,
    });
  }
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1].toLowerCase(), base64: match[2].trim() };
  }
  return { mimeType: "image/png", base64: dataUrl.trim() };
}

/**
 * Promotes quoted phrases ("...", 「...」, 『...』, “...”) into a V5 trailing `teXt:` block
 * when the user hasn't manually authored a `Text:` / `teXt:` block.
 * MUST run LAST (after Quality Tags & Transparent BG) so trailing tags never render as text.
 */
export function applyV5AutoTextPromotion(rawPrompt) {
  if (/\bte?xt:/i.test(rawPrompt)) return rawPrompt;
  const matches = [];
  const quoteRegex = /"([^"\n]{1,750})"|“([^”\n]{1,750})”|「([^」\n]{1,750})」|『([^』\n]{1,750})』/g;
  let m;
  while ((m = quoteRegex.exec(rawPrompt)) !== null) {
    const inner = (m[1] || m[2] || m[3] || m[4] || "").trim();
    if (inner) matches.push(inner);
  }
  if (matches.length === 0) return rawPrompt;
  const reversed = [...matches].reverse().join("\n\n");
  return `${rawPrompt.trim()}, teXt: ${reversed}`;
}

function parseNovelAiError(status, rawText) {
  let msg = rawText ? String(rawText).slice(0, 320) : `NovelAI returned HTTP ${status}`;
  try {
    const parsed = rawText ? JSON.parse(rawText) : null;
    if (parsed?.message) msg = parsed.message;
    else if (parsed?.error?.message) msg = parsed.error.message;
  } catch {
    // Plain text
  }

  if (/api\.novelai\.net|update to the image URL|valid enum value/i.test(msg)) {
    return new ProviderApiError({
      code: "validation_error",
      message: msg,
      hint: "NovelAI moved V5 & persistent-token endpoints to https://image.novelai.net. Update your endpoint URL to https://image.novelai.net.",
      status: 400,
    });
  }
  if (status === 401 || status === 403) {
    return new ProviderApiError({
      code: "auth_error",
      message: msg,
      hint: "Verify your NovelAI Persistent API Token (pst-…) in Settings.",
      status,
    });
  }
  if (status === 402 || /Anlas depletion|Insufficient/i.test(msg)) {
    return new ProviderApiError({
      code: "rate_limited",
      message: msg,
      hint: "Insufficient Anlas balance on this NovelAI account for the requested options.",
      status: 402,
    });
  }
  if (status === 429) {
    return new ProviderApiError({
      code: "rate_limited",
      message: msg,
      hint: "NovelAI concurrency or rate limit reached (NovelAI prohibits automatic 429 retries; wait a few seconds before exposing again).",
      status: 429,
    });
  }
  return new ProviderApiError({
    code: "upstream_error",
    message: msg,
    hint: "Check NovelAI parameters or custom endpoint compatibility.",
    status: status || 502,
  });
}

async function postNovelAiBinaryOrJson(url, headers, body, timeoutMs = 240_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/zip, image/png, application/json, */*",
        ...headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw parseNovelAiError(res.status, errText);
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const payload = await res.json();
      // Support custom NovelAI JSON bridges returning `{ images: ["b64..."] }` or `{ data: [{ b64_json }] }`
      const list = Array.isArray(payload?.images)
        ? payload.images
        : Array.isArray(payload?.data)
        ? payload.data.map((d) => d.b64_json).filter(Boolean)
        : [];
      if (list.length > 0) {
        return list.map((b64) => ({
          base64Data: stripBase64Prefix(b64).base64,
          mimeType: "image/png",
        }));
      }
    }

    const arrBuf = await res.arrayBuffer();
    const extracted = extractImagesFromNovelAiBinary(new Uint8Array(arrBuf));
    return extracted.map((item) => ({
      base64Data: item.data.toString("base64"),
      mimeType: item.mimeType || "image/png",
    }));
  } catch (err) {
    if (err instanceof ProviderApiError) throw err;
    if (err?.name === "AbortError") {
      throw new ProviderApiError({
        code: "timeout",
        message: "NovelAI request timed out after 240 seconds.",
        status: 504,
      });
    }
    throw new ProviderApiError({
      code: "network_error",
      message: `Failed to reach NovelAI endpoint (${url}): ${err.message}`,
      hint: "Check your internet connection or Saved Custom Endpoint URL.",
      status: 502,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function encodeVibeIfNeeded({ baseUrl, authHeaders, modelId, imageB64, infoExtracted = 1.0 }) {
  const hash = createHash("sha256")
    .update(`${modelId}|${infoExtracted.toFixed(2)}|${imageB64}`)
    .digest("hex");
  if (vibeEncodingCache.has(hash)) {
    return vibeEncodingCache.get(hash);
  }

  const res = await fetch(`${baseUrl}/ai/encode-vibe`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders,
    },
    body: JSON.stringify({
      image: imageB64,
      information_extracted: infoExtracted,
      model: modelId,
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw parseNovelAiError(res.status, errText);
  }

  const ct = (res.headers.get("content-type") || "").toLowerCase();
  let encodedB64 = "";
  if (ct.includes("application/json")) {
    const json = await res.json();
    encodedB64 = json?.vibe || json?.encoding || json?.data || "";
  } else {
    const buf = Buffer.from(await res.arrayBuffer());
    encodedB64 = buf.toString("base64");
  }

  if (!encodedB64) {
    throw new ProviderApiError({
      code: "upstream_error",
      message: "NovelAI /ai/encode-vibe returned an empty encoding.",
      status: 502,
    });
  }

  if (vibeEncodingCache.size >= MAX_VIBE_CACHE) {
    const oldest = vibeEncodingCache.keys().next().value;
    vibeEncodingCache.delete(oldest);
  }
  vibeEncodingCache.set(hash, encodedB64);
  return encodedB64;
}

export async function generateWithNovelAi({
  modelCap,
  prompt,
  settings = {},
  naiOptions = {},
  referenceImages = [],
  routing = {},
  token,
}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeNovelAiBaseUrl(routing.customEndpoint)
      : "https://image.novelai.net";

  const authHeaders = buildNovelAiAuthHeaders(
    token,
    routing.mode === "custom" ? routing.customAuthScheme || "bearer" : "bearer"
  );

  const isV5 = modelCap.id.startsWith("nai-diffusion-5");
  const isV5Medium = modelCap.id === "nai-diffusion-5-full-medium";
  const tools = Array.isArray(settings.tools) ? settings.tools : [];
  const hasTransparentBg = isV5 && tools.includes("transparent_bg");
  const hasQualityTags = tools.includes("quality_tags");
  const hasVarietyPlus = tools.includes("variety_plus");
  const hasAutoText = isV5 && tools.includes("auto_text_block");
  const warnings = [];

  const refMode = naiOptions.referenceMode || "precise"; // "precise" | "vibe" | "img2img"

  // BUG-8: NovelAI V5 Medium is a distilled 14-step model that does not support Precise Reference
  if (isV5Medium && referenceImages.length > 0 && refMode === "precise") {
    throw new ProviderApiError({
      code: "validation_error",
      message: "Precise Reference is not supported on NovelAI Diffusion V5 Medium (14-step distilled model).",
      hint: "Switch to NovelAI Diffusion V5 Full (High Effort) or V5 Curated to use Precise Reference, or change Reference Mode to Img2Img.",
      status: 400,
    });
  }

  const aspect = settings.aspectRatioEnabled && settings.aspectRatio ? settings.aspectRatio : "2:3";
  const resTier = settings.resolutionEnabled && settings.resolution ? settings.resolution : "Normal";
  const solvedDims = resolveNovelAiDimensions(aspect, resTier);
  const width = Number(naiOptions.width) > 0 ? Math.round(Number(naiOptions.width) / 64) * 64 : solvedDims.width;
  const height = Number(naiOptions.height) > 0 ? Math.round(Number(naiOptions.height) / 64) * 64 : solvedDims.height;

  const steps = isV5Medium
    ? 14
    : Math.max(1, Math.min(50, Math.round(Number(naiOptions.steps) || (isV5 ? 24 : 28))));
  const scale = Number.isFinite(Number(naiOptions.scale))
    ? Math.round(Math.max(0, Math.min(15, Number(naiOptions.scale))) * 100) / 100
    : isV5
    ? 4.5
    : 5.0;
  const cfgRescale = isV5Medium
    ? 0
    : Number.isFinite(Number(naiOptions.cfgRescale))
    ? Math.round(Math.max(0, Math.min(1, Number(naiOptions.cfgRescale))) * 100) / 100
    : 0;
  const sampler = isV5Medium
    ? "k_euler_ancestral"
    : naiOptions.sampler || "k_euler_ancestral";
  const noiseSchedule = isV5 ? "karras" : naiOptions.noiseSchedule || "karras";
  const ucPreset = isV5Medium
    ? 0
    : Number.isInteger(Number(naiOptions.ucPreset))
    ? Math.max(0, Math.min(4, Number(naiOptions.ucPreset)))
    : 3;

  const seed =
    Number.isInteger(Number(naiOptions.seed)) && Number(naiOptions.seed) > 0
      ? Number(naiOptions.seed)
      : Math.floor(Math.random() * 4_294_967_295);

  // BUG-2: Append official V5/V4.5 Quality Tags & RGBA BEFORE `teXt:` promotion so trailing tags never render as text
  let finalPrompt = prompt.trim();
  if (hasQualityTags) {
    const qVariant = naiOptions.qualityTagsVariant === "light" ? "light" : "standard";
    const qSuffix = getNovelAiQualityTags(modelCap.id, qVariant);
    const lowerPrompt = finalPrompt.toLowerCase();
    if (!lowerPrompt.includes(qSuffix.toLowerCase()) && !lowerPrompt.includes("very aesthetic, masterpiece")) {
      finalPrompt = appendTagsBeforeTextBlock(finalPrompt, qSuffix);
    }
  }
  if (hasTransparentBg && !/transparent background/i.test(finalPrompt)) {
    finalPrompt = appendTagsBeforeTextBlock(finalPrompt, "transparent background, has alpha");
  }
  if (hasAutoText) {
    finalPrompt = applyV5AutoTextPromotion(finalPrompt);
  }

  const userUc = typeof naiOptions.negativePrompt === "string" ? naiOptions.negativePrompt.trim() : "";
  const presetUc = getNovelAiUcPresetString(modelCap.id, ucPreset);
  let finalNegative = "";
  if (isV5Medium) {
    if (userUc) {
      warnings.push(
        "V5 Medium Effort implicitly guides away from Heavy UC and ignores custom Undesired Content. Use negative emphasis (e.g. -2::tag::) in the prompt or switch to V5 Full (High Effort)."
      );
    }
    finalNegative = presetUc;
  } else if (presetUc && userUc) {
    // Avoid duplicating preset string if the user already pasted it verbatim
    const normPreset = presetUc.toLowerCase().replace(/\s+/g, " ");
    const normUser = userUc.toLowerCase().replace(/\s+/g, " ");
    finalNegative = normUser.includes(normPreset) ? userUc : `${presetUc}, ${userUc}`;
  } else {
    finalNegative = presetUc || userUc;
  }

  // Multi-character captions (`v4_prompt.caption.char_captions`)
  const maxChars = isV5 ? 22 : 6;
  const rawChars = Array.isArray(naiOptions.characters)
    ? naiOptions.characters.slice(0, maxChars)
    : [];
  const validChars = rawChars.filter(
    (c) => c && typeof c.prompt === "string" && c.prompt.trim()
  );
  const useCoords = Boolean(naiOptions.useCoords && validChars.length > 0);

  const posCharCaptions = validChars.map((c) => ({
    char_caption: c.prompt.trim(),
    centers: [
      {
        x: sanitizeNovelAiCoordinate(c.x, 0.5),
        y: sanitizeNovelAiCoordinate(c.y, 0.5),
      },
    ],
  }));
  const negCharCaptions = validChars.map((c) => ({
    char_caption: typeof c.uc === "string" ? c.uc.trim() : "",
    centers: [
      {
        x: sanitizeNovelAiCoordinate(c.x, 0.5),
        y: sanitizeNovelAiCoordinate(c.y, 0.5),
      },
    ],
  }));

  const count = Math.max(1, Math.min(modelCap.maxImages || 4, Math.round(Number(settings.count) || 1)));

  let action = "generate";
  const parameters = {
    params_version: isV5 ? 4 : 3,
    width,
    height,
    scale,
    sampler,
    steps,
    seed,
    extra_noise_seed: seed,
    n_samples: count,
    ucPreset,
    qualityToggle: hasQualityTags,
    sm: false,
    sm_dyn: false,
    dynamic_thresholding: false,
    controlnet_strength: 1,
    legacy: false,
    add_original_image: true,
    cfg_rescale: cfgRescale,
    noise_schedule: noiseSchedule,
    legacy_v3_extend: false,
    skip_cfg_above_sigma: hasVarietyPlus ? 58 : null,
    uncond_scale: 1,
    deliberate_euler_ancestral_bug: false,
    prefer_brownian: true,
    prompt: finalPrompt,
    negative_prompt: finalNegative,
    reference_image_multiple: [],
    reference_information_extracted_multiple: [],
    reference_strength_multiple: [],
    v4_prompt: {
      caption: {
        base_caption: finalPrompt,
        char_captions: posCharCaptions,
      },
      use_coords: useCoords,
      use_order: true,
    },
    v4_negative_prompt: {
      caption: {
        base_caption: finalNegative,
        char_captions: negCharCaptions,
      },
      use_coords: false,
      use_order: false,
      legacy_uc: false,
    },
  };

  if (isV5 && hasQualityTags) {
    parameters.tag_hint_qt = 1;
  }
  if (hasTransparentBg) {
    parameters.straight_alpha = naiOptions.straightAlpha !== false;
    parameters.tag_hint_transparent_background = true;
  }

  // Reference handling: Img2Img vs Precise Reference vs Vibe Transfer
  if (referenceImages.length > 0) {
    if (refMode === "img2img") {
      action = "img2img";
      const baseImg = stripBase64Prefix(referenceImages[0].dataUrl);
      parameters.image = baseImg.base64;
      parameters.strength = Number.isFinite(Number(naiOptions.img2imgStrength))
        ? Math.max(0.01, Math.min(0.99, Number(naiOptions.img2imgStrength)))
        : 0.55;
      parameters.noise = Number.isFinite(Number(naiOptions.img2imgNoise))
        ? Math.max(0, Math.min(0.99, Number(naiOptions.img2imgNoise)))
        : 0.0;
    } else if (refMode === "vibe") {
      const infoExt = Number.isFinite(Number(naiOptions.vibeInfoExtracted))
        ? Math.max(0.01, Math.min(1, Number(naiOptions.vibeInfoExtracted)))
        : 1.0;
      const vibeStrength = Number.isFinite(Number(naiOptions.vibeStrength))
        ? Math.max(0.01, Math.min(1, Number(naiOptions.vibeStrength)))
        : 0.6;

      for (const ref of referenceImages.slice(0, 16)) {
        const rawB64 = stripBase64Prefix(ref.dataUrl).base64;
        const encoded = ref.preEncodedVibe
          ? ref.preEncodedVibe
          : await encodeVibeIfNeeded({
              baseUrl,
              authHeaders,
              modelId: modelCap.id,
              imageB64: rawB64,
              infoExtracted: infoExt,
            });
        parameters.reference_image_multiple.push(encoded);
        parameters.reference_information_extracted_multiple.push(infoExt);
        parameters.reference_strength_multiple.push(vibeStrength);
      }
    } else {
      // Precise Reference (Character / Style / Character & Style / V5 Outfit)
      const prefType = naiOptions.preciseRefType || "character&style";
      const validType =
        !isV5 && prefType === "outfit" ? "character&style" : prefType;
      const prefStrength = Number.isFinite(Number(naiOptions.preciseStrength))
        ? Number(naiOptions.preciseStrength)
        : 1.0;
      const prefFidelity = Number.isFinite(Number(naiOptions.preciseFidelity))
        ? Math.max(0, Math.min(1, Number(naiOptions.preciseFidelity)))
        : 1.0;
      const preferSameOutfit = Boolean(naiOptions.preferSameOutfit);

      parameters.director_reference_images = [];
      parameters.director_reference_descriptions = [];
      parameters.director_reference_information_extracted = [];
      parameters.director_reference_strength_values = [];
      parameters.director_reference_secondary_strength_values = [];

      for (const ref of referenceImages) {
        const rawB64 = stripBase64Prefix(ref.dataUrl).base64;
        parameters.director_reference_images.push(rawB64);
        const descCaption = {
          base_caption: validType,
          char_captions: [],
        };
        const descEntry = {
          caption: descCaption,
          legacy_uc: false,
        };
        if (isV5 && (validType === "character" || validType === "character&style")) {
          descEntry.prefer_same_outfit = preferSameOutfit;
        }
        parameters.director_reference_descriptions.push(descEntry);
        parameters.director_reference_information_extracted.push(1);
        parameters.director_reference_strength_values.push(prefStrength);
        parameters.director_reference_secondary_strength_values.push(
          isV5 ? 1.0 : 1.0 - prefFidelity
        );
      }
    }
  }

  const endpointUrl = `${baseUrl}/ai/generate-image`;
  const reqBody = {
    input: finalPrompt,
    model: modelCap.id,
    action,
    parameters,
  };

  const extractedImages = await postNovelAiBinaryOrJson(endpointUrl, authHeaders, reqBody);

  return {
    images: extractedImages.map((img) => ({
      base64Data: img.base64Data,
      mimeType: img.mimeType || "image/png",
      revisedPrompt: null,
      notesText: `Seed: ${seed} · Sampler: ${sampler} (${noiseSchedule}) · Steps: ${steps} · Scale: ${scale}`,
      dimensions: `${width}x${height}`,
    })),
    warnings,
    resolvedUrl: endpointUrl,
    transport: action === "img2img" ? "ai/generate-image (img2img)" : "ai/generate-image",
    telemetry: null,
  };
}

export async function augmentWithNovelAi({
  tool = "lineart",
  imageDataUrl,
  width = 832,
  height = 1216,
  prompt = "",
  emotion = "happy",
  defry = 0,
  routing = {},
  token,
}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeNovelAiBaseUrl(routing.customEndpoint)
      : "https://image.novelai.net";
  const authHeaders = buildNovelAiAuthHeaders(
    token,
    routing.mode === "custom" ? routing.customAuthScheme || "bearer" : "bearer"
  );

  const cleanImg = stripBase64Prefix(imageDataUrl).base64;
  const endpointUrl = `${baseUrl}/ai/augment-image`;

  const body = {
    req_type: tool,
    width: Math.max(64, Number(width) || 832),
    height: Math.max(64, Number(height) || 1216),
    image: cleanImg,
  };

  if (tool === "colorize") {
    body.defry = Math.max(0, Math.min(5, Math.round(Number(defry) || 0)));
    body.prompt = String(prompt || "").trim();
  } else if (tool === "emotion") {
    body.defry = Math.max(0, Math.min(5, Math.round(Number(defry) || 0)));
    const mood = String(emotion || "happy").trim();
    const extra = String(prompt || "").trim();
    body.prompt = extra ? `${mood};;${extra}` : `${mood};;`;
  }

  const images = await postNovelAiBinaryOrJson(endpointUrl, authHeaders, body);
  return {
    images,
    resolvedUrl: endpointUrl,
    transport: `ai/augment-image (${tool})`,
  };
}

export async function upscaleWithNovelAi({
  imageDataUrl,
  width = 832,
  height = 1216,
  scale = 4,
  routing = {},
  token,
}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeNovelAiBaseUrl(routing.customEndpoint)
      : "https://image.novelai.net";
  const authHeaders = buildNovelAiAuthHeaders(
    token,
    routing.mode === "custom" ? routing.customAuthScheme || "bearer" : "bearer"
  );

  const cleanImg = stripBase64Prefix(imageDataUrl).base64;
  const w = Math.max(64, Number(width) || 832);
  const h = Math.max(64, Number(height) || 1216);
  const endpointUrl = `${baseUrl}/ai/upscale`;

  const effScale = Number(scale) || 4;
  const images = await postNovelAiBinaryOrJson(endpointUrl, authHeaders, {
    image: cleanImg,
    width: w,
    height: h,
    scale: effScale,
  });

  return {
    images: images.map((img) => ({
      ...img,
      dimensions: `${w * effScale}x${h * effScale}`,
    })),
    resolvedUrl: endpointUrl,
    transport: `ai/upscale (${effScale}x)`,
  };
}

export async function probeNovelAiSubscription({ token = "", routing = {} } = {}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeNovelAiBaseUrl(routing.customEndpoint)
      : "https://image.novelai.net";

  const cleanToken = String(token || "").trim();
  const result = {
    provider: "novelai",
    connected: false,
    authVerified: false,
    isCustomEndpoint: routing.mode === "custom" && Boolean(routing.customEndpoint),
    tier: 0,
    tierName: "Paper",
    active: false,
    fixedAnlas: 0,
    purchasedAnlas: 0,
    totalAnlas: 0,
    quotaPercentLeft: 0,
    v5Usage: null,
    quotaNote: null,
    checkedAt: new Date().toISOString(),
  };

  if (!cleanToken) {
    result.quotaNote =
      "Enter a NovelAI Persistent API Token (pst-…) or select a Saved NovelAI Custom Endpoint to sync live Anlas & tier status.";
    return result;
  }

  try {
    const headers = buildNovelAiAuthHeaders(
      cleanToken,
      routing.mode === "custom" ? routing.customAuthScheme || "bearer" : "bearer"
    );
    const res = await fetch(`${baseUrl}/user/subscription`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12_000),
    });

    if (res.ok) {
      const sub = await res.json();
      const tier = Number(sub?.tier) || 0;
      const active = Boolean(sub?.active);
      const fixed = Number(sub?.trainingStepsLeft?.fixedTrainingStepsLeft) || 0;
      const purchased = Number(sub?.trainingStepsLeft?.purchasedTrainingSteps) || 0;
      const cap = computeNovelAiQuotaCapacity({
        tier,
        subscriptionActive: active,
        fixedAnlas: fixed,
        purchasedAnlas: purchased,
        v5Usage: sub?.usage || null,
      });

      result.connected = true;
      result.authVerified = true;
      result.tier = tier;
      result.tierName = (NAI_TIERS[tier] || NAI_TIERS[0]).name;
      result.active = active;
      result.fixedAnlas = fixed;
      result.purchasedAnlas = purchased;
      result.totalAnlas = fixed + purchased;
      result.quotaPercentLeft = cap.quotaPercentLeft;
      result.v5Usage = sub?.usage || null;
      result.quotaNote = `Verified live from ${baseUrl}/user/subscription (${result.tierName} Tier ${tier}).`;
    } else {
      const errText = await res.text().catch(() => "");
      result.quotaNote = result.isCustomEndpoint
        ? `Custom NovelAI proxy did not expose /user/subscription (HTTP ${res.status}); using manual Tier & Anlas estimator.`
        : `NovelAI subscription check returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`;
    }
  } catch (err) {
    result.quotaNote = result.isCustomEndpoint
      ? "Custom NovelAI proxy does not forward /user/subscription; using manual Tier & Anlas estimator."
      : `Unable to reach ${baseUrl}/user/subscription (${err?.message || "network error"}).`;
  }

  return result;
}
