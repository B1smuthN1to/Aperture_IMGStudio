/**
 * Live Model Discovery Poller (Image Endpoints & LLM Composer Connections)
 *
 * Queries upstream `/models`, Gemini `/v1beta/models`, Anthropic `/v1/models`,
 * OpenRouter `/api/v1/models`, Ollama `/api/tags` + `/v1/models`, or NovelAI
 * built-in catalog + custom proxy `/models` with strict timeouts and safe URL
 * normalization (never doubling `/v1/v1`).
 */

import { MODELS, getLlmProviderPreset } from "../shared/models.js";

const POLL_TIMEOUT_MS = 12_000;

function normalizeBase(urlStr, fallback) {
  return String(urlStr || fallback || "")
    .trim()
    .replace(/\/+$/, "");
}

function buildModelsUrl(baseUrl, pathSuffix = "/models") {
  const clean = normalizeBase(baseUrl);
  if (clean.endsWith("/models") || clean.endsWith("/api/tags")) {
    return clean;
  }
  return `${clean}${pathSuffix}`;
}

function isLikelyImageModelId(id = "") {
  const low = id.toLowerCase();
  return (
    low.includes("image") ||
    low.includes("imagen") ||
    low.includes("dall-e") ||
    low.includes("flux") ||
    low.includes("sdxl") ||
    low.includes("stable-diffusion") ||
    low.includes("nai-diffusion") ||
    low.includes("midjourney") ||
    low.includes("recraft") ||
    low.includes("ideogram") ||
    low.includes("seedream") ||
    low.includes("qwen-image") ||
    low.includes("banana")
  );
}

async function fetchJsonWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const raw = await res.text();
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, raw };
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`Model polling timed out after ${POLL_TIMEOUT_MS / 1000}s (${url}).`);
    }
    throw new Error(`Network error polling ${url}: ${err?.message || err}`);
  } finally {
    clearTimeout(timer);
  }
}

function extractOpenAiStyleModels(json, { markImageCapable = false } = {}) {
  const list = Array.isArray(json?.data)
    ? json.data
    : Array.isArray(json?.models)
    ? json.models
    : Array.isArray(json)
    ? json
    : [];

  const seen = new Set();
  const out = [];
  for (const item of list) {
    const rawId = typeof item === "string" ? item : item?.id || item?.name || "";
    const id = String(rawId).trim();
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const entry = {
      id,
      label:
        typeof item === "object" && (item?.name || item?.display_name)
          ? String(item.name || item.display_name).trim()
          : id,
    };
    if (typeof item === "object" && item) {
      if (item.owned_by) entry.ownedBy = String(item.owned_by);
      const ctx = Number(item.context_length || item.context_window || item.top_provider?.context_length);
      if (Number.isFinite(ctx) && ctx > 0) entry.contextWindow = ctx;
      if (markImageCapable) {
        const mods = item.architecture?.output_modalities || item.output_modalities || [];
        entry.isImageCapable =
          (Array.isArray(mods) && mods.some((m) => String(m).toLowerCase().includes("image"))) ||
          isLikelyImageModelId(id);
      }
    }
    out.push(entry);
  }

  out.sort((a, b) => {
    if (markImageCapable && Boolean(a.isImageCapable) !== Boolean(b.isImageCapable)) {
      return a.isImageCapable ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });
  return out;
}

function buildAuthHeaders({ authScheme = "bearer", apiKey = "", provider = "", geminiProjectId = "" }) {
  const headers = { Accept: "application/json" };
  const key = String(apiKey || "").trim();
  if (!key || authScheme === "none") return headers;

  const effectiveScheme =
    authScheme === "auto"
      ? provider === "gemini"
        ? key.startsWith("ya29.")
          ? "bearer"
          : "x-goog-api-key"
        : provider === "claude"
        ? "x-api-key"
        : "bearer"
      : authScheme;

  if (effectiveScheme === "x-api-key") {
    headers["x-api-key"] = key;
  } else if (effectiveScheme === "x-goog-api-key") {
    headers["x-goog-api-key"] = key;
  } else {
    headers.Authorization = key.startsWith("Bearer ") ? key : `Bearer ${key}`;
  }

  if (provider === "gemini" && effectiveScheme === "bearer" && geminiProjectId) {
    headers["x-goog-user-project"] = geminiProjectId;
  }
  return headers;
}

async function pollGeminiNativeModels({ baseUrl, apiKey, authScheme, geminiProjectId, imageMode }) {
  const cleanBase = normalizeBase(baseUrl, "https://generativelanguage.googleapis.com/v1beta");
  // Handle both native `/v1beta` and OpenAI-compat `/v1beta/openai`
  if (/\/openai$/i.test(cleanBase)) {
    const url = `${cleanBase}/models`;
    const headers = buildAuthHeaders({
      authScheme: authScheme === "auto" ? "bearer" : authScheme,
      apiKey,
      provider: "openai",
    });
    const res = await fetchJsonWithTimeout(url, { headers });
    if (!res.ok) {
      throw new Error(
        res.json?.error?.message || `Gemini OpenAI-compat endpoint returned HTTP ${res.status}.`
      );
    }
    return {
      models: extractOpenAiStyleModels(res.json, { markImageCapable: imageMode }),
      resolvedUrl: url,
      warning: null,
    };
  }

  const baseModelsUrl = cleanBase.endsWith("/models")
    ? cleanBase
    : /\/v1(beta|alpha)?$/i.test(cleanBase)
    ? `${cleanBase}/models`
    : `${cleanBase}/v1beta/models`;

  const headers = buildAuthHeaders({
    authScheme,
    apiKey,
    provider: "gemini",
    geminiProjectId,
  });

  const collected = [];
  const seen = new Set();
  let pageToken = "";
  let firstUrl = "";

  for (let page = 0; page < 3; page++) {
    const u = new URL(baseModelsUrl);
    u.searchParams.set("pageSize", "100");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    if (!firstUrl) firstUrl = u.toString();

    const res = await fetchJsonWithTimeout(u.toString(), { headers });
    if (!res.ok) {
      throw new Error(
        res.json?.error?.message || `Gemini /models returned HTTP ${res.status}.`
      );
    }

    const rawModels = Array.isArray(res.json?.models) ? res.json.models : [];
    for (const m of rawModels) {
      const id = String(m?.name || "").replace(/^models\//, "").trim();
      if (!id || seen.has(id.toLowerCase())) continue;
      seen.add(id.toLowerCase());
      const methods = Array.isArray(m?.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      const supportsPredictOrGen =
        methods.includes("generateContent") ||
        methods.includes("predict") ||
        methods.includes("generateImages");
      if (methods.length > 0 && !supportsPredictOrGen) continue;

      const entry = {
        id,
        label: m?.displayName ? `${m.displayName} (${id})` : id,
      };
      if (Number.isFinite(Number(m?.inputTokenLimit))) {
        entry.contextWindow = Number(m.inputTokenLimit);
      }
      if (imageMode) {
        entry.isImageCapable =
          methods.includes("predict") ||
          methods.includes("generateImages") ||
          isLikelyImageModelId(id);
      }
      collected.push(entry);
    }

    pageToken = res.json?.nextPageToken || "";
    if (!pageToken) break;
  }

  collected.sort((a, b) => {
    if (imageMode && Boolean(a.isImageCapable) !== Boolean(b.isImageCapable)) {
      return a.isImageCapable ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  return {
    models: collected,
    resolvedUrl: firstUrl,
    warning: null,
  };
}

/**
 * Poll accessible models from an Image Generation endpoint (direct or custom vault endpoint).
 */
export async function pollImageEndpointModels({
  provider = "openai",
  baseUrl = "",
  authScheme = "auto",
  apiKey = "",
  geminiProjectId = "",
} = {}) {
  const polledAt = new Date().toISOString();

  if (provider === "novelai") {
    const builtin = MODELS.filter((m) => m.provider === "novelai").map((m) => ({
      id: m.id,
      label: m.name,
      isImageCapable: true,
    }));

    const cleanCustom = normalizeBase(baseUrl);
    // Direct NovelAI does not expose a /models listing API; return official built-in catalog
    if (!cleanCustom || /novelai\.net/i.test(cleanCustom)) {
      return {
        models: builtin,
        polledAt,
        resolvedUrl: cleanCustom || "https://image.novelai.net (official catalog)",
        warning:
          "NovelAI official API does not expose a dynamic /models list; returned official V5/V4.5/V3 catalog. Add custom IDs manually if needed.",
      };
    }

    // Custom NovelAI-compatible proxy: attempt GET <base>/models, gracefully fall back to built-in
    const probeUrl = buildModelsUrl(cleanCustom, "/models");
    try {
      const headers = buildAuthHeaders({ authScheme, apiKey, provider: "novelai" });
      const res = await fetchJsonWithTimeout(probeUrl, { headers });
      if (res.ok && res.json) {
        const discovered = extractOpenAiStyleModels(res.json, { markImageCapable: true });
        if (discovered.length > 0) {
          return {
            models: discovered,
            polledAt,
            resolvedUrl: probeUrl,
            warning: null,
          };
        }
      }
    } catch {
      // Fall through to official catalog with clear warning
    }
    return {
      models: builtin,
      polledAt,
      resolvedUrl: probeUrl,
      warning:
        "Custom NovelAI proxy did not return a /models catalog; showing built-in NovelAI models. You can still add custom model IDs manually.",
    };
  }

  if (provider === "gemini") {
    const out = await pollGeminiNativeModels({
      baseUrl: baseUrl || "https://generativelanguage.googleapis.com/v1beta",
      apiKey,
      authScheme,
      geminiProjectId,
      imageMode: true,
    });
    return { ...out, polledAt };
  }

  // OpenAI or OpenAI-compatible image gateway
  const cleanBase = normalizeBase(baseUrl, "https://api.openai.com/v1");
  const url = buildModelsUrl(
    /\/v\d+$/i.test(cleanBase) || cleanBase.includes("/v1") ? cleanBase : `${cleanBase}/v1`,
    "/models"
  );
  const headers = buildAuthHeaders({ authScheme, apiKey, provider: "openai" });
  const res = await fetchJsonWithTimeout(url, { headers });
  if (!res.ok) {
    throw new Error(
      res.json?.error?.message || `Endpoint /models returned HTTP ${res.status}.`
    );
  }
  const models = extractOpenAiStyleModels(res.json, { markImageCapable: true });
  return {
    models,
    polledAt,
    resolvedUrl: url,
    warning:
      models.length === 0
        ? "Endpoint responded 200 OK but returned an empty model list. You can enter a model ID manually."
        : null,
  };
}

/**
 * Poll accessible models from an LLM Composer connection (all 10 presets + custom protocols).
 */
export async function pollLlmConnectionModels({
  providerPreset = "openai",
  baseUrl = "",
  authScheme = "auto",
  customProtocol = "openai-chat",
  routingOptions = {},
  apiKey = "",
} = {}) {
  const polledAt = new Date().toISOString();
  const preset = getLlmProviderPreset(providerPreset);
  const cleanBase = normalizeBase(baseUrl, preset.defaultBaseUrl);
  if (!cleanBase) {
    throw new Error("LLM Endpoint Base URL is required before polling models.");
  }

  const effectiveProtocol =
    providerPreset === "custom"
      ? customProtocol
      : providerPreset === "claude"
      ? routingOptions?.useOpenAiCompat
        ? "openai-chat"
        : "anthropic-messages"
      : providerPreset === "gemini"
      ? routingOptions?.useOpenAiCompat
        ? "openai-chat"
        : "gemini-native"
      : providerPreset === "ollama"
      ? routingOptions?.useNativeOllamaChat === false
        ? "openai-chat"
        : "ollama-native"
      : "openai-chat";

  // 1. Gemini Native
  if (effectiveProtocol === "gemini-native") {
    const out = await pollGeminiNativeModels({
      baseUrl: cleanBase,
      apiKey,
      authScheme,
      imageMode: false,
    });
    return { ...out, polledAt };
  }

  // 2. Anthropic Messages API
  if (effectiveProtocol === "anthropic-messages") {
    const url = buildModelsUrl(
      /\/v\d+$/i.test(cleanBase) ? cleanBase : `${cleanBase}/v1`,
      "/models"
    );
    const headers = {
      ...buildAuthHeaders({ authScheme, apiKey, provider: "claude" }),
      "anthropic-version": "2023-06-01",
    };
    const res = await fetchJsonWithTimeout(url, { headers });
    if (!res.ok) {
      throw new Error(
        res.json?.error?.message || `Anthropic /v1/models returned HTTP ${res.status}.`
      );
    }
    return {
      models: extractOpenAiStyleModels(res.json),
      polledAt,
      resolvedUrl: url,
      warning: null,
    };
  }

  // 3. Ollama Native (/api/tags with fallback to /v1/models)
  if (effectiveProtocol === "ollama-native") {
    const rootBase = cleanBase.replace(/\/v1$/i, "").replace(/\/api$/i, "");
    const tagsUrl = `${rootBase}/api/tags`;
    const headers = buildAuthHeaders({ authScheme, apiKey, provider: "ollama" });
    try {
      const res = await fetchJsonWithTimeout(tagsUrl, { headers });
      if (res.ok && Array.isArray(res.json?.models)) {
        const models = res.json.models
          .map((m) => {
            const id = String(m?.name || m?.model || "").trim();
            return id
              ? {
                  id,
                  label: m?.details?.parameter_size
                    ? `${id} (${m.details.parameter_size})`
                    : id,
                }
              : null;
          })
          .filter(Boolean)
          .sort((a, b) => a.id.localeCompare(b.id));
        return { models, polledAt, resolvedUrl: tagsUrl, warning: null };
      }
    } catch {
      // Try OpenAI-compat /v1/models fallback below
    }
    const compatUrl = `${rootBase}/v1/models`;
    const res = await fetchJsonWithTimeout(compatUrl, { headers });
    if (!res.ok) {
      throw new Error(
        res.json?.error?.message || `Ollama model discovery failed (HTTP ${res.status}).`
      );
    }
    return {
      models: extractOpenAiStyleModels(res.json),
      polledAt,
      resolvedUrl: compatUrl,
      warning: null,
    };
  }

  // 4. OpenAI-compatible family (OpenAI, Gemini OpenAI-compat, OpenRouter, DeepSeek, xAI, Groq, Mistral, Custom)
  let baseForModels = cleanBase;
  if (providerPreset === "gemini" && !/\/openai$/i.test(baseForModels)) {
    baseForModels = `${baseForModels}/openai`;
  }
  const url = buildModelsUrl(baseForModels, "/models");
  const headers = buildAuthHeaders({
    authScheme: authScheme === "auto" ? "bearer" : authScheme,
    apiKey,
    provider: "openai",
  });
  if (providerPreset === "openrouter" && routingOptions?.includeAttributionHeaders !== false) {
    headers["HTTP-Referer"] = "https://aperture-imgstudio.local";
    headers["X-Title"] = "Aperture AI Image Studio";
  }

  const res = await fetchJsonWithTimeout(url, { headers });
  if (!res.ok) {
    throw new Error(
      res.json?.error?.message || `LLM /models returned HTTP ${res.status}.`
    );
  }
  const models = extractOpenAiStyleModels(res.json);
  return {
    models,
    polledAt,
    resolvedUrl: url,
    warning:
      models.length === 0
        ? "Endpoint responded 200 OK but returned no models. Enter a model ID manually."
        : null,
  };
}
