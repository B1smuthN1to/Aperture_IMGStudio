/**
 * AI Image Studio — Frontend Session, Routing, Token & Generation State Store
 */

import {
  MODELS,
  PROVIDERS,
  LLM_PROVIDER_PRESETS,
  LLM_CUSTOM_PROTOCOLS,
  resolveModelCapabilities,
  getModelCapabilities,
  getModelsByProvider,
} from "/shared/models.js";
import {
  DEFAULT_NAMING_TEMPLATE,
  formatDateKey,
} from "/shared/naming.js";

const SESSION_ID_KEY = "studio_session_id";
const ROUTING_STORAGE_KEY = "studio_routing_config";
const TOKENS_STORAGE_KEY = "studio_tokens";
const SUBSCRIPTION_STORAGE_KEY = "studio_subscription_prefs";
const ORGANIZATION_STORAGE_KEY = "studio_organization_prefs";
const LAYOUT_THEME_KEY = "studio_layout_theme";

const VALID_ROUTING_MODES = new Set([
  "direct-auto",
  "direct-gemini",
  "direct-openai",
  "direct-novelai",
  "custom",
]);
export const VALID_LAYOUT_THEMES = new Set([
  "adaptive-dock",
  "split-workbench",
  "canvas-hud",
]);
const VALID_AUTH_SCHEMES = new Set(["auto", "bearer", "x-goog-api-key"]);
const VALID_GEMINI_AUTH_TYPES = new Set(["api-key", "oauth"]);
const VALID_GEMINI_TRANSPORTS = new Set(["generateContent", "interactions"]);
const VALID_OPENAI_TRANSPORTS = new Set(["images", "responses"]);
const VALID_GROUPING_MODES = new Set(["date", "category"]);

export const SUBSCRIPTION_PLANS = {
  openai: {
    none: { id: "none", label: "Standard API / Pay-as-you-go", monthlyUsd: 0 },
    "chatgpt-pro-100": {
      id: "chatgpt-pro-100",
      label: "ChatGPT Pro ($100/mo API Credit Grant)",
      monthlyUsd: 100,
    },
    "chatgpt-pro-200": {
      id: "chatgpt-pro-200",
      label: "ChatGPT Pro ($200/mo API Credit Grant)",
      monthlyUsd: 200,
    },
    "chatgpt-pro-500": {
      id: "chatgpt-pro-500",
      label: "ChatGPT Pro ($500/mo API Credit Grant)",
      monthlyUsd: 500,
    },
    "chatgpt-business-20": {
      id: "chatgpt-business-20",
      label: "ChatGPT Business Standard ($20/seat Credit)",
      monthlyUsd: 20,
    },
    "chatgpt-business-100": {
      id: "chatgpt-business-100",
      label: "ChatGPT Business Premium ($100/seat Credit)",
      monthlyUsd: 100,
    },
    custom: {
      id: "custom",
      label: "Custom Monthly Budget / Image Quota",
      monthlyUsd: 0,
    },
  },
  gemini: {
    none: { id: "none", label: "Standard API / Pay-as-you-go", monthlyUsd: 0 },
    "google-ai-free": {
      id: "google-ai-free",
      label: "Google AI Studio Free Tier",
      monthlyUsd: 0,
    },
    "google-ai-pro-10": {
      id: "google-ai-pro-10",
      label: "Google AI Pro ($10/mo Claimed Cloud Credit)",
      monthlyUsd: 10,
    },
    "google-ai-ultra-40": {
      id: "google-ai-ultra-40",
      label: "Google AI Ultra 5x ($40/mo Claimed Cloud Credit)",
      monthlyUsd: 40,
    },
    "google-ai-ultra-100": {
      id: "google-ai-ultra-100",
      label: "Google AI Ultra 20x ($100/mo Claimed Cloud Credit)",
      monthlyUsd: 100,
    },
    custom: {
      id: "custom",
      label: "Custom Monthly / Daily Image Quota",
      monthlyUsd: 0,
    },
  },
};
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
    savedEndpointId:
      typeof raw.savedEndpointId === "string" ? raw.savedEndpointId.trim() : "",
    customEndpoint: typeof raw.customEndpoint === "string" ? raw.customEndpoint.trim() : "",
    customAuthScheme: VALID_AUTH_SCHEMES.has(raw.customAuthScheme)
      ? raw.customAuthScheme
      : "auto",
    geminiAuthType: VALID_GEMINI_AUTH_TYPES.has(raw.geminiAuthType)
      ? raw.geminiAuthType
      : "api-key",
    geminiProjectId:
      typeof raw.geminiProjectId === "string" ? raw.geminiProjectId.trim() : "",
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
    openaiAdminToken:
      typeof raw.openaiAdminToken === "string" ? raw.openaiAdminToken.trim() : "",
    geminiToken: typeof raw.geminiToken === "string" ? raw.geminiToken.trim() : "",
    novelaiToken:
      typeof raw.novelaiToken === "string" ? raw.novelaiToken.trim() : "",
    customToken: typeof raw.customToken === "string" ? raw.customToken.trim() : "",
  };
}
function sanitizeSubscriptionPrefs(raw = {}) {
  const openaiPlan = SUBSCRIPTION_PLANS.openai[raw.openaiPlan]
    ? raw.openaiPlan
    : "none";
  const geminiPlan = SUBSCRIPTION_PLANS.gemini[raw.geminiPlan]
    ? raw.geminiPlan
    : "none";
  const presetOpenaiUsd = SUBSCRIPTION_PLANS.openai[openaiPlan]?.monthlyUsd || 0;
  const presetGeminiUsd = SUBSCRIPTION_PLANS.gemini[geminiPlan]?.monthlyUsd || 0;

  const rawOpenaiUsd = Number(raw.openaiMonthlyUsdCap);
  const rawGeminiUsd = Number(raw.geminiMonthlyUsdCap);

  return {
    openaiPlan,
    openaiMonthlyUsdCap:
      openaiPlan === "custom"
        ? Math.max(0, Number.isFinite(rawOpenaiUsd) ? rawOpenaiUsd : 0)
        : presetOpenaiUsd,
    openaiMonthlyImageCap: Math.max(0, Math.round(Number(raw.openaiMonthlyImageCap) || 0)),
    geminiPlan,
    geminiMonthlyUsdCap:
      geminiPlan === "custom"
        ? Math.max(0, Number.isFinite(rawGeminiUsd) ? rawGeminiUsd : 0)
        : presetGeminiUsd,
    geminiMonthlyImageCap: Math.max(0, Math.round(Number(raw.geminiMonthlyImageCap) || 0)),
    geminiDailyImageCap: Math.max(0, Math.round(Number(raw.geminiDailyImageCap) || 0)),
    novelaiFallbackTier: [0, 1, 2, 3].includes(Number(raw.novelaiFallbackTier))
      ? Number(raw.novelaiFallbackTier)
      : 3,
    novelaiFallbackAnlas: Math.max(
      0,
      Math.round(
        Number.isFinite(Number(raw.novelaiFallbackAnlas))
          ? Number(raw.novelaiFallbackAnlas)
          : 10000
      )
    ),
  };
}

function sanitizeCategoryList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim().slice(0, 64);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function sanitizeOrganizationPrefs(raw = {}) {
  const customCategories = sanitizeCategoryList(raw.customCategories);
  const rawActive =
    typeof raw.activeCategory === "string" ? raw.activeCategory.trim().slice(0, 64) : "";
  return {
    namingEnabled: Boolean(raw.namingEnabled),
    namingTemplate:
      typeof raw.namingTemplate === "string" && raw.namingTemplate.trim()
        ? raw.namingTemplate.trim().slice(0, 160)
        : DEFAULT_NAMING_TEMPLATE,
    dateMarkingEnabled: Boolean(raw.dateMarkingEnabled),
    groupingMode: VALID_GROUPING_MODES.has(raw.groupingMode)
      ? raw.groupingMode
      : "date",
    customCategories,
    activeCategory: rawActive,
  };
}

function loadSubscriptionPrefs() {
  const rawJson = safeGetStorage("local", SUBSCRIPTION_STORAGE_KEY);
  if (!rawJson) return sanitizeSubscriptionPrefs();
  try {
    return sanitizeSubscriptionPrefs(JSON.parse(rawJson));
  } catch {
    return sanitizeSubscriptionPrefs();
  }
}

function loadOrganizationPrefs() {
  const rawJson = safeGetStorage("local", ORGANIZATION_STORAGE_KEY);
  if (!rawJson) return sanitizeOrganizationPrefs();
  try {
    return sanitizeOrganizationPrefs(JSON.parse(rawJson));
  } catch {
    return sanitizeOrganizationPrefs();
  }
}

function loadLayoutTheme() {
  const saved = safeGetStorage("local", LAYOUT_THEME_KEY);
  return VALID_LAYOUT_THEMES.has(saved) ? saved : "adaptive-dock";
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
const initialSubscription = loadSubscriptionPrefs();
const initialOrganization = loadOrganizationPrefs();
const initialLayoutTheme = loadLayoutTheme();

// User toggle preferences preserved across temporary switches to fixed/legacy models
const userTogglePrefs = {
  resolutionEnabled: true,
  thinkingEnabled: true,
};

export const state = {
  sessionId: getOrCreateSessionId(),
  layoutTheme: initialLayoutTheme,
  hudParamsCollapsed: false,

  // Routing, saved server-vault endpoints, branch bindings, polled/manual models & LLM connections
  routing: initialRouting,
  savedEndpoints: [],
  branchBindings: { gemini: "direct", openai: "direct", novelai: "direct" },
  directModels: {
    gemini: { polledModels: [], polledModelsAt: null, manualModels: [] },
    openai: { polledModels: [], polledModelsAt: null, manualModels: [] },
    novelai: { polledModels: [], polledModelsAt: null, manualModels: [] },
  },
  lastModelByProvider: {
    gemini: "",
    openai: "",
    novelai: "",
  },
  llmConnections: [],
  activeLlmConnectionId: "",
  llmPresets: LLM_PROVIDER_PRESETS,
  llmCustomProtocols: LLM_CUSTOM_PROTOCOLS,
  tokens: initialTokens,
  subscription: initialSubscription,
  organization: initialOrganization,
  health: {
    ok: false,
    checked: false,
    serverEnvTokens: {
      openai: false,
      openaiAdmin: false,
      gemini: false,
      novelai: false,
    },
    historyCount: 0,
  },
  serverStats: {
    generationsSinceStart: 0,
    imagesGeneratedSinceStart: 0,
    serverStartedAt: null,
  },
  quota: {
    usageSummary: null,
    latestTelemetry: { openai: null, gemini: null, novelai: null },
    upstream: { openai: null, gemini: null, novelai: null },
    loading: false,
    lastCheckedAt: null,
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


  // NovelAI V5 & V4.5 specialized parameters
  naiOptions: {
    negativePrompt: "",
    ucPreset: 1,
    steps: 28,
    scale: 5.0,
    cfgRescale: 0.0,
    seed: "",
    sampler: "k_euler_ancestral",
    noiseSchedule: "karras",
    referenceMode: "precise",
    preciseRefType: "character&style",
    preciseStrength: 1.0,
    preciseFidelity: 0.8,
    preferSameOutfit: true,
    vibeStrength: 0.6,
    vibeInfoExtracted: 1.0,
    img2imgStrength: 0.55,
    img2imgNoise: 0.0,
    useCoords: false,
    characters: [],
    selectedCharIndex: 0,
    pinOverlayActive: false,
    activeSubtab: "all",
    hoveredTool: null,
    activeDirectorTool: null,
  },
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

export function updateSubscriptionPrefs(patch = {}) {
  state.subscription = sanitizeSubscriptionPrefs({
    ...state.subscription,
    ...patch,
  });
  safeSetStorage("local", SUBSCRIPTION_STORAGE_KEY, JSON.stringify(state.subscription));
  notify("subscription");
}

export function updateOrganizationPrefs(patch = {}) {
  state.organization = sanitizeOrganizationPrefs({
    ...state.organization,
    ...patch,
  });
  safeSetStorage("local", ORGANIZATION_STORAGE_KEY, JSON.stringify(state.organization));
  notify("organization");
}


export function setLayoutTheme(theme) {
  const valid = VALID_LAYOUT_THEMES.has(theme) ? theme : "adaptive-dock";
  state.layoutTheme = valid;
  safeSetStorage("local", LAYOUT_THEME_KEY, valid);
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.layout = valid;
  }
  notify("layout");
}
export function addCustomCategory(rawName) {
  const trimmed = typeof rawName === "string" ? rawName.trim().slice(0, 64) : "";
  if (!trimmed) return { added: false, category: "" };
  const exists = state.organization.customCategories.some(
    (c) => c.toLowerCase() === trimmed.toLowerCase()
  );
  const nextList = exists
    ? state.organization.customCategories
    : [...state.organization.customCategories, trimmed];
  const canonical =
    nextList.find((c) => c.toLowerCase() === trimmed.toLowerCase()) || trimmed;
  updateOrganizationPrefs({
    customCategories: nextList,
  });
  return { added: !exists, category: canonical };
}

export function removeCustomCategory(rawName) {
  const target = typeof rawName === "string" ? rawName.trim().toLowerCase() : "";
  if (!target) return;
  const nextList = state.organization.customCategories.filter(
    (c) => c.toLowerCase() !== target
  );
  const nextActive =
    state.organization.activeCategory.toLowerCase() === target
      ? ""
      : state.organization.activeCategory;
  updateOrganizationPrefs({
    customCategories: nextList,
    activeCategory: nextActive,
  });
}

export function getAllAvailableCategories() {
  const merged = [...state.organization.customCategories];
  const seen = new Set(merged.map((c) => c.toLowerCase()));
  for (const item of state.history) {
    if (item && typeof item.category === "string" && item.category.trim()) {
      const cat = item.category.trim();
      const key = cat.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(cat);
      }
    }
  }
  return merged;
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
/**
 * Returns grouped built-in, polled, and manual models for a given image provider branch,
 * honoring whichever connection (Vault endpoint or Direct) is active for that branch.
 */
export function getAvailableModelsForBranch(providerId = state.provider) {
  const builtin = getModelsByProvider(providerId);
  const builtinIds = new Set(builtin.map((m) => m.id));

  // Determine the effective endpoint profile for this provider branch
  let activeEp = null;
  if (state.routing.savedEndpointId) {
    const explicit = state.savedEndpoints.find(
      (ep) => ep.id === state.routing.savedEndpointId && ep.protocolFamily === providerId
    );
    if (explicit) activeEp = explicit;
  }
  if (!activeEp) {
    const boundId = state.branchBindings?.[providerId];
    if (boundId && boundId !== "direct") {
      const bound = state.savedEndpoints.find(
        (ep) => ep.id === boundId && ep.protocolFamily === providerId
      );
      if (bound) activeEp = bound;
    }
  }

  const rawPolled = activeEp
    ? activeEp.polledModels || []
    : state.directModels?.[providerId]?.polledModels || [];
  const rawManual = activeEp
    ? activeEp.manualModels || []
    : state.directModels?.[providerId]?.manualModels || [];

  const polled = [];
  const seenPolled = new Set();
  for (const item of rawPolled) {
    const id = typeof item === "string" ? item : item?.id;
    if (!id || builtinIds.has(id) || seenPolled.has(id)) continue;
    seenPolled.add(id);
    polled.push({
      id,
      label: typeof item === "object" && item?.label ? item.label : id,
      isImageCapable: Boolean(typeof item === "object" && item?.isImageCapable),
    });
  }

  const manual = [];
  const seenManual = new Set();
  for (const id of rawManual) {
    if (!id || builtinIds.has(id) || seenPolled.has(id) || seenManual.has(id)) continue;
    seenManual.add(id);
    manual.push({ id, label: id });
  }

  return {
    builtin,
    polled,
    manual,
    activeEndpoint: activeEp,
    activeSourceLabel: activeEp ? `Vault · ${activeEp.name}` : `Direct ${PROVIDERS[providerId]?.name || providerId}`,
  };
}

/**
 * Applies the user's configured branch connection binding (`branchBindings[providerId]`)
 * when moving between Gemini, OpenAI, and NovelAI branches.
 */
export function applyBranchConnectionForProvider(providerId) {
  if (!PROVIDERS[providerId]) return { boundEndpoint: null, switched: false };
  const boundTarget = state.branchBindings?.[providerId] || "direct";

  if (boundTarget && boundTarget !== "direct") {
    const ep = state.savedEndpoints.find(
      (e) => e.id === boundTarget && e.protocolFamily === providerId
    );
    if (ep) {
      const changed = state.routing.savedEndpointId !== ep.id;
      if (changed) {
        updateRoutingAndTokens({ routingPatch: { savedEndpointId: ep.id } });
      }
      return { boundEndpoint: ep, switched: changed };
    }
  }

  // Bound to Direct: clear any savedEndpointId (and relax a mismatched direct-* pin to direct-auto)
  const needsClearSaved = Boolean(state.routing.savedEndpointId);
  const directPinMismatch =
    (state.routing.mode === "direct-gemini" && providerId !== "gemini") ||
    (state.routing.mode === "direct-openai" && providerId !== "openai") ||
    (state.routing.mode === "direct-novelai" && providerId !== "novelai");

  if (needsClearSaved || directPinMismatch) {
    updateRoutingAndTokens({
      routingPatch: {
        savedEndpointId: "",
        ...(directPinMismatch ? { mode: "direct-auto" } : {}),
      },
    });
    return { boundEndpoint: null, switched: true };
  }
  return { boundEndpoint: null, switched: false };
}

export function selectModel(modelId, providerHint = "") {
  const modelCap =
    resolveModelCapabilities(modelId, providerHint || state.provider) ||
    getModelCapabilities(modelId);
  state.provider = modelCap.provider;
  state.model = modelCap.id;
  state.lastModelByProvider[modelCap.provider] = modelCap.id;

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

export function selectProvider(providerId, { skipBranchAutoSwitch = false } = {}) {
  if (!PROVIDERS[providerId]) {
    return {
      modelCap: getModelCapabilities(state.model, state.provider),
      trimmedRefCount: 0,
      boundEndpoint: null,
      connectionSwitched: false,
    };
  }
  const branchResult = skipBranchAutoSwitch
    ? { boundEndpoint: null, switched: false }
    : applyBranchConnectionForProvider(providerId);

  const currentCap = getModelCapabilities(state.model, state.provider);
  if (currentCap.provider === providerId) {
    return {
      modelCap: currentCap,
      trimmedRefCount: 0,
      boundEndpoint: branchResult.boundEndpoint,
      connectionSwitched: branchResult.switched,
    };
  }

  const catalog = getAvailableModelsForBranch(providerId);
  const allValidIds = new Set([
    ...catalog.builtin.map((m) => m.id),
    ...catalog.polled.map((m) => m.id),
    ...catalog.manual.map((m) => m.id),
  ]);

  const remembered = state.lastModelByProvider?.[providerId];
  const epDefault = branchResult.boundEndpoint?.defaultModelId;
  let targetModelId = catalog.builtin[0]?.id || MODELS[0].id;
  if (remembered && allValidIds.has(remembered)) {
    targetModelId = remembered;
  } else if (epDefault && allValidIds.has(epDefault)) {
    targetModelId = epDefault;
  }

  const res = selectModel(targetModelId, providerId);
  return {
    ...res,
    boundEndpoint: branchResult.boundEndpoint,
    connectionSwitched: branchResult.switched,
  };
}

/**
 * Resolves the effective routing payload for POST /api/generate and truthful UI status pill metadata.
 */
export function resolveEffectiveRouting(provider = state.provider) {
  const { routing, tokens, health, savedEndpoints } = state;

  // 1. Check if a Server-Vault Saved Custom Endpoint is selected (explicitly or via branch auto-binding)
  const effectiveSavedId =
    routing.savedEndpointId ||
    (routing.mode === "direct-auto" &&
    state.branchBindings?.[provider] &&
    state.branchBindings[provider] !== "direct"
      ? state.branchBindings[provider]
      : "");
  if (effectiveSavedId) {
    const saved = savedEndpoints.find((ep) => ep.id === effectiveSavedId);
    if (saved) {
      const providerMismatch = saved.protocolFamily !== provider;
      const overrideToken =
        tokens.customToken ||
        (provider === "openai"
          ? tokens.openaiToken
          : provider === "novelai"
          ? tokens.novelaiToken
          : tokens.geminiToken);
      const envAvailable = Boolean(health.serverEnvTokens?.[provider]);
      const hasAuth = Boolean(saved.hasKey || overrideToken || envAvailable);
      const keyStatus = saved.hasKey
        ? "Vault Key"
        : overrideToken
        ? "Key Set"
        : envAvailable
        ? "Env Key"
        : "No Key";
      const statusTone = providerMismatch || !hasAuth ? "warning" : "ready";
      const modeLabel = `Vault · ${saved.name}`;

      return {
        payload: {
          mode: "custom",
          savedEndpointId: saved.id,
          customEndpoint: saved.baseUrl,
          customAuthScheme: saved.authScheme || "auto",
          geminiAuthType: routing.geminiAuthType,
          geminiProjectId: routing.geminiProjectId,
          geminiTransport: routing.geminiTransport,
          openaiTransport: routing.openaiTransport,
          token: overrideToken || "",
        },
        effectiveMode: "custom",
        savedProfile: saved,
        modeLabel,
        keyStatus,
        statusTone,
        providerMismatch,
        hasAuth,
        hasCustomUrl: true,
        pillText: `${modeLabel} · ${keyStatus}`,
      };
    }
  }

  let effectiveMode = routing.mode;
  if (effectiveMode === "direct-auto") {
    effectiveMode =
      provider === "openai"
        ? "direct-openai"
        : provider === "novelai"
        ? "direct-novelai"
        : "direct-gemini";
  }

  let token = "";
  let envAvailable = false;
  let modeLabel = "Direct Gemini";

  if (effectiveMode === "custom") {
    modeLabel = "Custom Endpoint";
    token =
      tokens.customToken ||
      (provider === "openai"
        ? tokens.openaiToken
        : provider === "novelai"
        ? tokens.novelaiToken
        : tokens.geminiToken);
    envAvailable = Boolean(health.serverEnvTokens?.[provider]);
  } else if (effectiveMode === "direct-openai") {
    modeLabel = "Direct OpenAI";
    token = tokens.openaiToken;
    envAvailable = Boolean(health.serverEnvTokens?.openai);
  } else if (effectiveMode === "direct-novelai") {
    modeLabel = "Direct NovelAI";
    token = tokens.novelaiToken;
    envAvailable = Boolean(health.serverEnvTokens?.novelai);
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
    (effectiveMode === "direct-openai" && provider !== "openai") ||
    (effectiveMode === "direct-novelai" && provider !== "novelai");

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
      savedEndpointId: "",
      customEndpoint: routing.customEndpoint,
      customAuthScheme: routing.customAuthScheme,
      geminiAuthType: routing.geminiAuthType,
      geminiProjectId: routing.geminiProjectId,
      geminiTransport: routing.geminiTransport,
      openaiTransport: routing.openaiTransport,
      token,
    },
    effectiveMode,
    savedProfile: null,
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
    const dateKey = item.createdAt ? formatDateKey(item.createdAt) : "";
    const haystack = [
      item.prompt,
      item.revisedPrompt,
      item.category,
      dateKey,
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
