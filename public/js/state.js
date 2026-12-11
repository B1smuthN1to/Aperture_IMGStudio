/**
 * AI Image Studio — Frontend Session, Routing, Token & Generation State Store
 */

import {
  MODELS,
  PROVIDERS,
  getModelCapabilities,
  getModelsByProvider,
} from "/shared/models.js";

const SESSION_ID_KEY = "studio_session_id";
const ROUTING_STORAGE_KEY = "studio_routing_config";
const TOKENS_STORAGE_KEY = "studio_tokens";

const VALID_ROUTING_MODES = new Set([
  "direct-auto",
  "direct-gemini",
  "direct-openai",
  "custom",
]);
const VALID_AUTH_SCHEMES = new Set(["auto", "bearer", "x-goog-api-key"]);
const VALID_GEMINI_TRANSPORTS = new Set(["generateContent", "interactions"]);
const VALID_OPENAI_TRANSPORTS = new Set(["images", "responses"]);

const memoryFallback = {
  local: new Map(),
  session: new Map(),
};

function safeGetStorage(kind, key) {
  try {
    const store = kind === "local" ? window.localStorage : window.sessionStorage;
    return store.getItem(key);
  } catch {
    return memoryFallback[kind].get(key) ?? null;
  }
}

function safeSetStorage(kind, key, value) {
  try {
    const store = kind === "local" ? window.localStorage : window.sessionStorage;
    store.setItem(key, value);
  } catch {
    memoryFallback[kind].set(key, value);
  }
}

function safeRemoveStorage(kind, key) {
  try {
    const store = kind === "local" ? window.localStorage : window.sessionStorage;
    store.removeItem(key);
  } catch {
    memoryFallback[kind].delete(key);
  }
}

function generateSessionId() {
  let rand = "";
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    rand = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  } else {
    rand = Math.random().toString(36).slice(2, 12);
  }
  return `sess_${Date.now()}_${rand}`;
}

export function getOrCreateSessionId() {
  const existing = safeGetStorage("session", SESSION_ID_KEY);
  if (existing && /^sess_[A-Za-z0-9_-]+$/.test(existing)) {
    return existing;
  }
  const created = generateSessionId();
  safeSetStorage("session", SESSION_ID_KEY, created);
  return created;
}

function sanitizeRoutingConfig(raw = {}) {
  return {
    mode: VALID_ROUTING_MODES.has(raw.mode) ? raw.mode : "direct-auto",
    customEndpoint: typeof raw.customEndpoint === "string" ? raw.customEndpoint.trim() : "",
    customAuthScheme: VALID_AUTH_SCHEMES.has(raw.customAuthScheme)
      ? raw.customAuthScheme
      : "auto",
    geminiTransport: VALID_GEMINI_TRANSPORTS.has(raw.geminiTransport)
      ? raw.geminiTransport
      : PROVIDERS.gemini.defaultTransport,
    openaiTransport: VALID_OPENAI_TRANSPORTS.has(raw.openaiTransport)
      ? raw.openaiTransport
      : PROVIDERS.openai.defaultTransport,
    rememberTokens: Boolean(raw.rememberTokens),
  };
}

function sanitizeTokens(raw = {}) {
  return {
    openaiToken: typeof raw.openaiToken === "string" ? raw.openaiToken.trim() : "",
    geminiToken: typeof raw.geminiToken === "string" ? raw.geminiToken.trim() : "",
    customToken: typeof raw.customToken === "string" ? raw.customToken.trim() : "",
  };
}

function loadRoutingConfig() {
  const rawJson = safeGetStorage("local", ROUTING_STORAGE_KEY);
  if (!rawJson) {
    return sanitizeRoutingConfig();
  }
  try {
    return sanitizeRoutingConfig(JSON.parse(rawJson));
  } catch {
    return sanitizeRoutingConfig();
  }
}

function loadTokens(rememberTokens) {
  if (rememberTokens) {
    const localJson = safeGetStorage("local", TOKENS_STORAGE_KEY);
    if (localJson) {
      safeRemoveStorage("session", TOKENS_STORAGE_KEY);
      try {
        return sanitizeTokens(JSON.parse(localJson));
      } catch {
        return sanitizeTokens();
      }
    }
    // Check sessionStorage if migrating
    const sessionJson = safeGetStorage("session", TOKENS_STORAGE_KEY);
    if (sessionJson) {
      try {
        const parsed = sanitizeTokens(JSON.parse(sessionJson));
        safeSetStorage("local", TOKENS_STORAGE_KEY, JSON.stringify(parsed));
        safeRemoveStorage("session", TOKENS_STORAGE_KEY);
        return parsed;
      } catch {
        safeRemoveStorage("session", TOKENS_STORAGE_KEY);
      }
    }
    return sanitizeTokens();
  }

  // When rememberTokens is false, ensure localStorage never holds tokens
  safeRemoveStorage("local", TOKENS_STORAGE_KEY);
  const sessionJson = safeGetStorage("session", TOKENS_STORAGE_KEY);
  if (!sessionJson) {
    return sanitizeTokens();
  }
  try {
    return sanitizeTokens(JSON.parse(sessionJson));
  } catch {
    return sanitizeTokens();
  }
}

function persistRoutingAndTokens(routing, tokens) {
  safeSetStorage("local", ROUTING_STORAGE_KEY, JSON.stringify(routing));
  const serializedTokens = JSON.stringify(tokens);
  if (routing.rememberTokens) {
    safeSetStorage("local", TOKENS_STORAGE_KEY, serializedTokens);
    safeRemoveStorage("session", TOKENS_STORAGE_KEY);
  } else {
    safeSetStorage("session", TOKENS_STORAGE_KEY, serializedTokens);
    safeRemoveStorage("local", TOKENS_STORAGE_KEY);
  }
}

const initialModel = MODELS[0];
const initialRouting = loadRoutingConfig();
const initialTokens = loadTokens(initialRouting.rememberTokens);

// User toggle preferences preserved across temporary switches to fixed/legacy models
const userTogglePrefs = {
  resolutionEnabled: true,
  thinkingEnabled: true,
};

export const state = {
  sessionId: getOrCreateSessionId(),

  // Routing & authentication
  routing: initialRouting,
  tokens: initialTokens,
  health: {
    ok: false,
    checked: false,
    serverEnvTokens: {
      openai: false,
      gemini: false,
    },
    historyCount: 0,
  },

  // Generation settings
  provider: initialModel.provider,
  model: initialModel.id,
  prompt: "",
  aspectRatioEnabled: true,
  aspectRatio: initialModel.defaultAspectRatio || "1:1",
  resolutionEnabled: initialModel.resolutions.length > 0,
  resolution:
    initialModel.defaultResolution ||
    (initialModel.resolutions[0] ? initialModel.resolutions[0].id : null),
  thinkingEnabled: Boolean(initialModel.thinking?.supported),
  thinkingLevel: initialModel.thinking?.supported
    ? initialModel.thinking.defaultLevel || initialModel.thinking.levels[0]?.id || null
    : null,
  selectedTools: [],
  count: 1,
  referenceImages: [],

  // History & active preview stage
  history: [],
  historyLoaded: false,
  activeItemId: null,
  activeBatchId: null,
  zoom: "fit",
  checkerboard: false,
  historyFilter: "all",
  historySearch: "",
  isGenerating: false,
};

const listeners = new Set();

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notify(reason = "update") {
  for (const listener of listeners) {
    listener(state, reason);
  }
}

/**
 * Updates routing settings and/or API tokens, immediately migrating tokens
 * between localStorage and sessionStorage when `rememberTokens` changes.
 */
export function updateRoutingAndTokens({ routingPatch = {}, tokensPatch = {} } = {}) {
  state.routing = sanitizeRoutingConfig({
    ...state.routing,
    ...routingPatch,
  });
  state.tokens = sanitizeTokens({
    ...state.tokens,
    ...tokensPatch,
  });
  persistRoutingAndTokens(state.routing, state.tokens);
  notify("routing");
}

/**
 * Records explicit user toggle change so switching through legacy models
 * (e.g. Gemini 2.5 Flash or DALL-E 3) does not permanently lose the toggle state.
 */
export function setParameterToggle(param, enabled) {
  const bool = Boolean(enabled);
  if (param === "aspectRatio") {
    state.aspectRatioEnabled = bool;
  } else if (param === "resolution") {
    const cap = getModelCapabilities(state.model);
    if (cap.resolutions.length > 0) {
      userTogglePrefs.resolutionEnabled = bool;
      state.resolutionEnabled = bool;
    } else {
      state.resolutionEnabled = false;
    }
  } else if (param === "thinking") {
    const cap = getModelCapabilities(state.model);
    if (cap.thinking?.supported) {
      userTogglePrefs.thinkingEnabled = bool;
      state.thinkingEnabled = bool;
    } else {
      state.thinkingEnabled = false;
    }
  }
  notify("params");
}

/**
 * Computes effective maximum image count for a model given active tools.
 */
export function getEffectiveMaxImages(modelCap, selectedTools = state.selectedTools) {
  const activeSet = new Set(selectedTools);
  const forcesSingle = (modelCap.tools || []).some(
    (tool) => activeSet.has(tool.id) && tool.forcesSingleImage
  );
  if (forcesSingle) {
    return 1;
  }
  return Math.max(1, Number(modelCap.maxImages) || 1);
}

/**
 * Switches provider or model and clamps every dependent parameter
 * (aspectRatio, resolution, thinkingLevel, tools, count, referenceImages).
 * Returns metadata such as `{ trimmedRefCount, modelCap }` for UI feedback.
 */
export function selectModel(modelId) {
  const modelCap = getModelCapabilities(modelId);
  state.provider = modelCap.provider;
  state.model = modelCap.id;

  // 1. Aspect Ratio
  if (!modelCap.aspectRatios.includes(state.aspectRatio)) {
    state.aspectRatio =
      modelCap.defaultAspectRatio || modelCap.aspectRatios[0] || "1:1";
  }

  // 2. Resolution
  if (!modelCap.resolutions || modelCap.resolutions.length === 0) {
    state.resolutionEnabled = false;
    state.resolution = null;
  } else {
    state.resolutionEnabled = userTogglePrefs.resolutionEnabled;
    const validRes = modelCap.resolutions.some((r) => r.id === state.resolution);
    if (!validRes) {
      state.resolution =
        modelCap.defaultResolution || modelCap.resolutions[0].id;
    }
  }

  // 3. Thinking / Complexity
  if (!modelCap.thinking || !modelCap.thinking.supported) {
    state.thinkingEnabled = false;
    state.thinkingLevel = null;
  } else {
    state.thinkingEnabled = userTogglePrefs.thinkingEnabled;
    const validLevel = modelCap.thinking.levels.some(
      (lvl) => lvl.id === state.thinkingLevel
    );
    if (!validLevel) {
      state.thinkingLevel =
        modelCap.thinking.defaultLevel ||
        modelCap.thinking.levels[0]?.id ||
        null;
    }
  }

  // 4. Auxiliary Tools
  const supportedToolIds = new Set((modelCap.tools || []).map((t) => t.id));
  state.selectedTools = state.selectedTools.filter((id) =>
    supportedToolIds.has(id)
  );

  // 5. Image Count
  const maxImages = getEffectiveMaxImages(modelCap, state.selectedTools);
  state.count = Math.max(1, Math.min(maxImages, Math.round(Number(state.count) || 1)));

  // 6. Reference Images clamping when model supports refs (> 0)
  let trimmedRefCount = 0;
  if (
    modelCap.maxReferenceImages > 0 &&
    state.referenceImages.length > modelCap.maxReferenceImages
  ) {
    trimmedRefCount = state.referenceImages.length - modelCap.maxReferenceImages;
    state.referenceImages = state.referenceImages.slice(
      0,
      modelCap.maxReferenceImages
    );
  }

  notify("model");
  return { modelCap, trimmedRefCount };
}

export function selectProvider(providerId) {
  if (!PROVIDERS[providerId]) {
    return { modelCap: getModelCapabilities(state.model), trimmedRefCount: 0 };
  }
  const currentCap = getModelCapabilities(state.model);
  if (currentCap.provider === providerId) {
    return { modelCap: currentCap, trimmedRefCount: 0 };
  }
  const providerModels = getModelsByProvider(providerId);
  const targetModel = providerModels[0] || MODELS[0];
  return selectModel(targetModel.id);
}

/**
 * Resolves the effective routing payload for POST /api/generate and truthful UI status pill metadata.
 */
export function resolveEffectiveRouting(provider = state.provider) {
  const { routing, tokens, health } = state;
  let effectiveMode = routing.mode;
  if (effectiveMode === "direct-auto") {
    effectiveMode = provider === "openai" ? "direct-openai" : "direct-gemini";
  }

  let token = "";
  let envAvailable = false;
  let modeLabel = "Direct Gemini";

  if (effectiveMode === "custom") {
    modeLabel = "Custom Endpoint";
    token =
      tokens.customToken ||
      (provider === "openai" ? tokens.openaiToken : tokens.geminiToken);
    envAvailable = Boolean(
      provider === "openai"
        ? health.serverEnvTokens?.openai
        : health.serverEnvTokens?.gemini
    );
  } else if (effectiveMode === "direct-openai") {
    modeLabel = "Direct OpenAI";
    token = tokens.openaiToken;
    envAvailable = Boolean(health.serverEnvTokens?.openai);
  } else {
    effectiveMode = "direct-gemini";
    modeLabel = "Direct Gemini";
    token = tokens.geminiToken;
    envAvailable = Boolean(health.serverEnvTokens?.gemini);
  }

  const hasCustomUrl =
    effectiveMode !== "custom" || Boolean(routing.customEndpoint.trim());
  const providerMismatch =
    (effectiveMode === "direct-gemini" && provider !== "gemini") ||
    (effectiveMode === "direct-openai" && provider !== "openai");

  let keyStatus = "No Key";
  let statusTone = "warning";

  if (effectiveMode === "custom" && !hasCustomUrl) {
    keyStatus = "No Endpoint URL";
    statusTone = "warning";
  } else if (token) {
    keyStatus = "Key Set";
    statusTone = providerMismatch ? "warning" : "ready";
  } else if (envAvailable) {
    keyStatus = "Env Key Available";
    statusTone = providerMismatch ? "warning" : "ready";
  }

  return {
    payload: {
      mode: effectiveMode,
      customEndpoint: routing.customEndpoint,
      customAuthScheme: routing.customAuthScheme,
      geminiTransport: routing.geminiTransport,
      openaiTransport: routing.openaiTransport,
      token,
    },
    effectiveMode,
    modeLabel,
    keyStatus,
    statusTone,
    providerMismatch,
    hasAuth: Boolean(token || envAvailable),
    hasCustomUrl,
    pillText: `${modeLabel} · ${keyStatus}`,
  };
}

export function getSessionHistoryItems() {
  return state.history.filter(
    (item) => item && item.sessionId === state.sessionId
  );
}

export function getFilteredHistoryItems() {
  const query = state.historySearch.trim().toLowerCase();
  return state.history.filter((item) => {
    if (!item) return false;
    if (
      state.historyFilter === "session" &&
      item.sessionId !== state.sessionId
    ) {
      return false;
    }
    if (!query) return true;

    const modelName = getModelCapabilities(item.model)?.name || "";
    const haystack = [
      item.prompt,
      item.revisedPrompt,
      item.model,
      modelName,
      item.provider,
      item.aspectRatio,
      item.resolution,
      item.dimensions,
      Array.isArray(item.tools) ? item.tools.join(" ") : "",
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

export function getActiveHistoryItem() {
  if (!state.activeItemId) return null;
  return state.history.find((item) => item.id === state.activeItemId) || null;
}

export function getBatchHistoryItems(batchId) {
  if (!batchId) return [];
  return state.history.filter((item) => item && item.batchId === batchId);
}
