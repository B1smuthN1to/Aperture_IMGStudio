/**
 * Aperture / AI Image Studio — Main Interactive Frontend Controller
 * Binds canonical studio DOM controls, multi-provider capability adaptation,
 * reference image drag/drop/paste, live generation telemetry, persistent SQLite
 * history management, session .zip export, and accessible routing settings.
 */

import {
  PROVIDERS,
  MODELS,
  getModelCapabilities,
  getModelsByProvider,
  resolveOpenAiSizeAndQuality,
  resolveNovelAiDimensions,
} from "/shared/models.js";

import {
  NAI_TIERS,
  DIRECTOR_TOOLS,
  EMOTION_MOODS,
  estimateNovelAiAnlas,
  estimateDirectorToolAnlas,
  estimateUpscaleAnlas,
  computeNovelAiQuotaCapacity,
} from "/shared/anlas.js";

import {
  DEFAULT_NAMING_TEMPLATE,
  NAMING_MACROS,
  formatDateKey,
  formatDateSectionHeading,
  formatDownloadFilename,
} from "/shared/naming.js";

import {
  SUBSCRIPTION_PLANS,
  state,
  setLayoutTheme,
  updateRoutingAndTokens,
  updateSubscriptionPrefs,
  updateOrganizationPrefs,
  addCustomCategory,
  removeCustomCategory,
  getAllAvailableCategories,
  setParameterToggle,
  getEffectiveMaxImages,
  getAvailableModelsForBranch,
  selectModel,
  selectProvider,
  resolveEffectiveRouting,
  getSessionHistoryItems,
  getFilteredHistoryItems,
  getActiveHistoryItem,
  getBatchHistoryItems,
} from "./state.js";

import { createSettingsConnectionsController } from "./settings-connections.js";
import { createStagePinOverlay } from "./stage-pin-overlay.js";
import { createDropAndImportController } from "./drop-import.js";
import { createPromptStudioController } from "./prompt-studio.js";

import {
  ApiError,
  fetchHealth,
  fetchStats,
  probeQuota,
  fetchSavedEndpoints,
  saveVaultEndpoint,
  deleteVaultEndpoint,
  runNovelAiDirectorTool,
  runNovelAiUpscale,
  fetchModels,
  fetchHistory,
  generateImages,
  deleteAllHistory,
  deleteHistoryItem,
  updateHistoryItemCategory,
  triggerSessionZipDownload,
} from "./api.js";

const ALLOWED_REF_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_REF_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per file
const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 250, 300];
const PROMPT_MAX_CHARS = 32_000;

// ─── Formatting & Sanitization Utilities ────────────────────────────────────

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTimestamp(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

function formatDimensionsLabel(dims) {
  if (!dims) return "";
  return String(dims).replace(/(\d+)\s*x\s*(\d+)/i, "$1×$2");
}

function setVisible(el, visible) {
  if (!el) return;
  if (visible) {
    el.hidden = false;
    el.removeAttribute("hidden");
    el.classList.remove("is-hidden");
    el.setAttribute("aria-hidden", "false");
  } else {
    el.hidden = true;
    el.setAttribute("hidden", "");
    el.classList.add("is-hidden");
    el.setAttribute("aria-hidden", "true");
  }
}

/**
 * Sanitizes untrusted Google Search grounding HTML snippet via DOMParser,
 * stripping executable tags, event handlers, and non-http(s) URLs.
 */
function sanitizeGroundingHtml(rawHtml) {
  if (!rawHtml || typeof rawHtml !== "string") return null;
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, "text/html");

  const forbiddenSelectors =
    "script, iframe, object, embed, form, input, button, textarea, select, meta, base, link, style";
  for (const node of Array.from(doc.body.querySelectorAll(forbiddenSelectors))) {
    node.remove();
  }

  const allElements = Array.from(doc.body.querySelectorAll("*"));
  for (const el of allElements) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith("on") || name === "style" || name === "srcdoc") {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "href" || name === "src") {
        if (!/^https?:\/\//i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
    }
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  }

  const fragment = document.createDocumentFragment();
  while (doc.body.firstChild) {
    fragment.appendChild(doc.body.firstChild);
  }
  return fragment;
}

function buildAspectRatioSvg(ratioStr) {
  const parts = String(ratioStr).split(":").map(Number);
  const rw = parts[0] > 0 ? parts[0] : 1;
  const rh = parts[1] > 0 ? parts[1] : 1;
  let w = 12;
  let h = 12;
  if (rw >= rh) {
    w = 12;
    h = Math.max(3.2, (12 * rh) / rw);
  } else {
    h = 12;
    w = Math.max(3.2, (12 * rw) / rh);
  }
  const x = (14 - w) / 2;
  const y = (14 - h) / 2;
  return `<svg class="chip-icon ratio-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="${x.toFixed(
    1
  )}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(
    1
  )}" rx="1.3" fill="none" stroke="currentColor" stroke-width="1.35"/></svg>`;
}

function buildToolIconSvg(toolId) {
  switch (toolId) {
    case "web_search":
      return `<svg class="chip-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3"/><path d="M2 8h12M8 1.8c1.8 1.9 2.7 4 2.7 6.2S9.8 12.3 8 14.2M8 1.8C6.2 3.7 5.3 5.8 5.3 8s.9 4.3 2.7 6.2" stroke="currentColor" stroke-width="1.2"/></svg>`;
    case "image_search":
      return `<svg class="chip-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="1.8" y="2.5" width="12.4" height="11" rx="1.8" stroke="currentColor" stroke-width="1.3"/><circle cx="5.5" cy="6" r="1.2" fill="currentColor"/><path d="M2.5 11.8l3.3-3.1 2.5 2.2 2.3-2.1 3 3" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case "transparent_bg":
      return `<svg class="chip-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.8" stroke="currentColor" stroke-width="1.3"/><path d="M2 8h6V2M8 8v6h6" fill="currentColor" fill-opacity="0.28"/></svg>`;
    case "svg_vector":
      return `<svg class="chip-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 12.5C3 7.5 6.5 3.5 13 3.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/><rect x="1.8" y="11.2" width="2.6" height="2.6" fill="currentColor"/><rect x="11.6" y="2.2" width="2.6" height="2.6" fill="currentColor"/></svg>`;
    default:
      return "";
  }
}

function computeGeminiApproxDimensions(aspectRatio, resolutionId) {
  const baseByTier = {
    "512px": 512,
    "1K": 1024,
    "2K": 2048,
    "4K": 4096,
    "8K": 8192,
  };
  const base = baseByTier[resolutionId];
  if (!base || !aspectRatio) return "";
  if (aspectRatio === "1:1") return `${base}×${base}`;
  const [rw, rh] = aspectRatio.split(":").map(Number);
  if (!rw || !rh) return "";
  const area = base * base;
  const w = Math.max(64, Math.round(Math.sqrt((area * rw) / rh) / 8) * 8);
  const h = Math.max(64, Math.round(Math.sqrt((area * rh) / rw) / 8) * 8);
  return `~${w}×${h}`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read image data."));
    reader.readAsDataURL(blob);
  });
}

async function rasterizeSvgBlobToPngDataUrl(svgBlob) {
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Unable to rasterize SVG preview."));
      el.src = svgUrl;
    });
    const width = Math.min(2048, Math.max(256, img.naturalWidth || 1024));
    const height = Math.min(2048, Math.max(256, img.naturalHeight || 1024));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    const approxBytes = Math.round((dataUrl.length * 3) / 4);
    return { dataUrl, mimeType: "image/png", sizeBytes: approxBytes };
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

// ─── DOM Reference Registry ─────────────────────────────────────────────────

const dom = {};

function cacheDom() {
  const ids = [
    // Header
    "provider-select",
    "provider-tabs",
    "model-select",
    "model-tier-badge",
    "saved-endpoint-switcher",
    "header-quota-wrap",
    "header-quota-pill",
    "header-quota-label",
    "header-quota-fill",
    "header-anlas-cost-badge",
    "header-quota-popover",
    "header-quota-popover-body",
    "route-status-pill",
    "download-session-btn",
    "session-count-badge",
    "open-settings-btn",
    "toggle-history-btn",

    // Preview Window
    "preview-stage",
    "preview-canvas-area",
    "preview-empty",
    "preview-loading",
    "preview-elapsed",
    "preview-loading-meta",
    "preview-error",
    "preview-error-title",
    "preview-error-msg",
    "preview-error-hint",
    "dismiss-error-btn",
    "preview-viewport",
    "preview-image",
    "preview-batch-strip",
    "zoom-out-btn",
    "zoom-reset-btn",
    "zoom-in-btn",
    "toggle-checkerboard-btn",
    "stage-pin-toggle-btn",
    "stage-pin-overlay",
    "stage-pin-hud",
    "stage-pin-pills",
    "stage-pin-coords-readout",
    "stage-pin-add-btn",
    "stage-pin-done-btn",
    "stage-pin-frame",
    "nai-director-toolbar",
    "nai-director-options-bar",
    "nai-director-active-label",
    "nai-director-emotion-select",
    "nai-director-defry-select",
    "nai-director-prompt-input",
    "nai-director-apply-btn",
    "nai-director-cancel-btn",
    "stage-upscale-group",
    "upscale-option-select",
    "stage-upscale-btn",
    "stage-upscale-label",
    "use-as-ref-btn",
    "download-current-btn",
    "preview-meta-bar",
    "preview-notes-panel",

    // Prompt & Capability Controls
    "generation-form",
    "hud-toggle-params-btn",
    "nai-subtabs-bar",
    "nai-char-tab-count",
    "nai-version-diff-badge",
    "prompt-input",
    "prompt-char-count",
    "nai-uc-field",
    "nai-uc-preset-select",
    "nai-uc-input",
    "generate-btn",
    "generate-anlas-badge",
    "ref-upload-section",
    "ref-unsupported-note",
    "ref-dropzone",
    "ref-file-input",
    "ref-count-badge",
    "ref-clear-btn",
    "ref-list",
    "toggle-aspect-ratio",
    "aspect-ratio-options",
    "aspect-ratio-select",
    "aspect-ratio-preview-icon",
    "aspect-ratio-auto-badge",
    "resolution-control-group",
    "toggle-resolution",
    "resolution-options",
    "resolution-select",
    "resolution-auto-badge",
    "resolved-dimensions-hint",
    "thinking-control-group",
    "toggle-thinking",
    "thinking-options",
    "tools-control-group",
    "tools-options",
    "tools-empty-note",
    "image-count-control-group",
    "image-count-minus",
    "image-count-input",
    "image-count-plus",
    "image-count-max-hint",
    "model-description-bar",
    "nai-advanced-grid",
    "nai-panel-sampler",
    "nai-steps-readout",
    "nai-steps-val",
    "nai-steps-input",
    "nai-scale-input",
    "nai-scale-number",
    "nai-rescale-input",
    "nai-rescale-val",
    "nai-seed-input",
    "nai-seed-random-btn",
    "nai-seed-clear-btn",
    "nai-sampler-select",
    "nai-noise-select",
    "nai-panel-refs",
    "nai-ref-cost-hint",
    "nai-ref-mode-select",
    "nai-precise-type-select",
    "nai-outfit-option",
    "nai-precise-controls",
    "nai-precise-strength-val",
    "nai-precise-strength-input",
    "nai-prefer-outfit-wrap",
    "nai-prefer-outfit-checkbox",
    "nai-precise-fidelity-wrap",
    "nai-precise-fidelity-val",
    "nai-precise-fidelity-input",
    "nai-vibe-controls",
    "nai-vibe-strength-val",
    "nai-vibe-strength-input",
    "nai-vibe-info-val",
    "nai-vibe-info-input",
    "nai-img2img-controls",
    "nai-img2img-strength-val",
    "nai-img2img-strength-input",
    "nai-img2img-noise-val",
    "nai-img2img-noise-input",
    "nai-chars-details",
    "nai-panel-chars",
    "nai-use-coords-checkbox",
    "nai-char-max-hint",
    "nai-toggle-canvas-pins-btn",
    "nai-add-char-btn",
    "nai-char-list",
    // Persistent History Section
    "history-panel",
    "close-history-btn",
    "history-filter-all",
    "history-filter-session",
    "history-search-input",
    "archive-toggle-marking",
    "archive-grouping-switch",
    "group-by-date-btn",
    "group-by-category-btn",
    "archive-category-toolbar",
    "active-category-select",
    "quick-add-category-input",
    "quick-add-category-btn",
    "history-count-label",
    "history-download-session-btn",
    "history-clear-all-btn",
    "history-confirm-bar",
    "confirm-delete-history-btn",
    "cancel-delete-history-btn",
    "history-list",
    "history-empty",

    // Settings Modal
    "settings-modal",
    "settings-backdrop",
    "close-settings-btn",
    "settings-form",
    "layout-theme-adaptive",
    "layout-theme-workbench",
    "layout-theme-hud",
    "mode-auto-direct",
    "mode-direct-gemini",
    "mode-direct-openai",
    "mode-direct-novelai",
    "mode-custom",
    "custom-endpoint-fields",
    "custom-endpoint-url",
    "custom-auth-scheme",
    "vault-endpoints-list",
    "vault-ep-name",
    "vault-ep-family",
    "vault-ep-url",
    "vault-ep-scheme",
    "vault-ep-key",
    "vault-save-ep-btn",
    "gemini-transport-select",
    "openai-transport-select",
    "gemini-auth-type",
    "gemini-project-id-input",
    "openai-token-input",
    "toggle-openai-token-vis",
    "openai-admin-token-input",
    "toggle-openai-admin-token-vis",
    "gemini-token-input",
    "toggle-gemini-token-vis",
    "novelai-token-input",
    "toggle-novelai-token-vis",
    "custom-token-input",
    "toggle-custom-token-vis",
    "remember-tokens-checkbox",
    "gemini-plan-select",
    "openai-plan-select",
    "gemini-image-cap-input",
    "openai-image-cap-input",
    "novelai-tier-select",
    "novelai-manual-anlas-input",
    "custom-usd-cap-wrap",
    "openai-usd-cap-input",
    "sync-quota-btn",
    "gemini-quota-card",
    "openai-quota-card",
    "novelai-quota-card",
    "custom-naming-fields",
    "naming-template-input",
    "reset-naming-template-btn",
    "naming-live-preview",
    "naming-macro-chips",
    "enable-date-marking-checkbox",
    "date-marking-fields",
    "grouping-mode-select",
    "settings-active-category-select",
    "settings-new-category-input",
    "settings-add-category-btn",
    "settings-category-tags",
    "settings-download-session-btn",
    "settings-delete-history-btn",
    "settings-delete-confirm",
    "settings-confirm-delete-btn",
    "settings-cancel-delete-btn",
    "settings-stats-section",
    "server-generations-count",
    "server-generations-label",
    "server-stats-meta",
    "refresh-stats-btn",
    "save-settings-btn",
    "settings-status-msg",
    // Toast Region
    "toast-region",
  ];

  for (const id of ids) {
    const camel = id.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    dom[camel] = document.getElementById(id);
  }
  dom.historyDrawerScrim = document.querySelector(".history-drawer-scrim");
  dom.controlsDock = document.querySelector(".controls-dock");
}

// Runtime UI state (timers, modal focus restoration, in-flight flags)
let elapsedTimerId = null;
let generationStartedAt = 0;
let lastRouteMetaElapsedMs = null;
let lastSettingsTriggerEl = null;
let lastHistoryTriggerEl = null;
let isDownloadingZip = false;
let isClearingHistory = false;
let generateBtnLabelNode = null;
let generateBtnDefaultLabel = "Generate";

// ─── Toast Notification Layer ───────────────────────────────────────────────

function showToast(message, { tone = "info", actionLabel = "", onAction = null } = {}) {
  const region = dom.toastRegion;
  if (!region || !message) return;

  const toast = document.createElement("div");
  toast.className = `toast toast-${tone} is-${tone}`;
  toast.dataset.tone = tone;
  toast.setAttribute("role", tone === "error" ? "alert" : "status");

  const msgSpan = document.createElement("span");
  msgSpan.className = "toast-msg";
  msgSpan.textContent = message;
  toast.appendChild(msgSpan);

  if (actionLabel && typeof onAction === "function") {
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "toast-action-btn btn-xs";
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener("click", () => {
      dismissToast();
      onAction();
    });
    toast.appendChild(actionBtn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close icon-btn";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

  let timer = null;
  let dismissed = false;
  const ttl = tone === "error" || tone === "warning" ? 6500 : 4000;

  function dismissToast() {
    if (dismissed) return;
    dismissed = true;
    if (timer) window.clearTimeout(timer);
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 180);
  }

  closeBtn.addEventListener("click", dismissToast);
  toast.appendChild(closeBtn);

  const startTimer = () => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(dismissToast, ttl);
  };
  toast.addEventListener("mouseenter", () => {
    if (timer) window.clearTimeout(timer);
  });
  toast.addEventListener("mouseleave", startTimer);

  region.appendChild(toast);
  startTimer();
}

// ─── Header & Routing Status Rendering ──────────────────────────────────────

function renderRouteStatusPill() {
  const pill = dom.routeStatusPill;
  if (!pill) return;

  const routingInfo = resolveEffectiveRouting(state.provider);
  pill.dataset.tone = routingInfo.statusTone;
  pill.dataset.status = routingInfo.statusTone;
  pill.dataset.mode = routingInfo.effectiveMode;
  pill.dataset.provider = state.provider;

  const tooltipParts = [routingInfo.pillText];
  if (routingInfo.providerMismatch) {
    tooltipParts.push(
      `Warning: Endpoint is pinned to ${routingInfo.modeLabel} while ${PROVIDERS[state.provider]?.name} model is selected.`
    );
  } else {
    tooltipParts.push("Click to configure API routing & tokens.");
  }
  pill.title = tooltipParts.join(" — ");

  const dedicatedTextNode = pill.querySelector(
    "[data-route-text], .route-status-text, .route-label, .pill-text, .pill-label"
  );
  if (dedicatedTextNode) {
    dedicatedTextNode.textContent = routingInfo.pillText;
  } else {
    pill.textContent = routingInfo.pillText;
  }
}

function renderSessionDownloadControls() {
  const sessionCount = getSessionHistoryItems().length;
  if (dom.sessionCountBadge) {
    dom.sessionCountBadge.textContent = String(sessionCount);
  }

  const disabled = sessionCount === 0 || isDownloadingZip;
  const titleText =
    sessionCount === 0
      ? "Generate at least one image in this session to download a .zip archive."
      : `Download ${sessionCount} session ${
          sessionCount === 1 ? "image" : "images"
        } + manifest.json (.zip)`;

  for (const btn of [
    dom.downloadSessionBtn,
    dom.historyDownloadSessionBtn,
    dom.settingsDownloadSessionBtn,
  ]) {
    if (!btn) continue;
    btn.disabled = disabled;
    btn.setAttribute("aria-disabled", String(disabled));
    btn.title = titleText;
  }
}

function renderProviderAndModelControls() {
  const modelCap = getModelCapabilities(state.model, state.provider);
  document.documentElement.dataset.provider = state.provider;
  if (document.body) {
    document.body.dataset.provider = state.provider;
  }

  // Provider segmented tabs
  if (dom.providerTabs) {
    const buttons = dom.providerTabs.querySelectorAll("[data-provider]");
    for (const btn of buttons) {
      const isMatch = btn.dataset.provider === state.provider;
      btn.classList.toggle("is-active", isMatch);
      btn.dataset.active = String(isMatch);
      if (btn.getAttribute("role") === "tab") {
        btn.setAttribute("aria-selected", String(isMatch));
      } else {
        btn.setAttribute("aria-pressed", String(isMatch));
      }
    }
  }

  if (dom.providerSelect && dom.providerSelect.tagName === "SELECT") {
    dom.providerSelect.value = state.provider;
  }

  // Populate #model-select with grouped Built-in, Polled Endpoint, and Manual models
  if (dom.modelSelect) {
    const catalog = getAvailableModelsForBranch(state.provider);
    const hasExtraGroups = catalog.polled.length > 0 || catalog.manual.length > 0;
    const allNextIds = [
      ...catalog.builtin.map((m) => m.id),
      ...catalog.polled.map((m) => m.id),
      ...catalog.manual.map((m) => m.id),
    ];
    if (!allNextIds.includes(modelCap.id)) {
      allNextIds.push(modelCap.id);
    }
    const existingIds = Array.from(dom.modelSelect.options).map((o) => o.value);
    const existingGroups = dom.modelSelect.querySelectorAll("optgroup").length;
    const expectedGroups = hasExtraGroups
      ? 1 + (catalog.polled.length > 0 ? 1 : 0) + (catalog.manual.length > 0 ? 1 : 0)
      : 0;
    const sameList =
      existingGroups === expectedGroups &&
      existingIds.length === allNextIds.length &&
      existingIds.every((id, idx) => id === allNextIds[idx]);

    if (!sameList) {
      if (!hasExtraGroups) {
        const opts = catalog.builtin.map(
          (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`
        );
        if (!catalog.builtin.some((m) => m.id === modelCap.id)) {
          opts.push(
            `<option value="${escapeHtml(modelCap.id)}">${escapeHtml(modelCap.name)} (Custom)</option>`
          );
        }
        dom.modelSelect.innerHTML = opts.join("");
      } else {
        const groups = [];
        groups.push(
          `<optgroup label="Built-in Models">${catalog.builtin
            .map(
              (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`
            )
            .join("")}</optgroup>`
        );
        if (catalog.polled.length > 0) {
          groups.push(
            `<optgroup label="Polled · ${escapeHtml(catalog.activeSourceLabel)}">${catalog.polled
              .map(
                (m) =>
                  `<option value="${escapeHtml(m.id)}">${m.isImageCapable ? "★ " : ""}${escapeHtml(
                    m.label || m.id
                  )}</option>`
              )
              .join("")}</optgroup>`
          );
        }
        if (catalog.manual.length > 0) {
          groups.push(
            `<optgroup label="Manual Model IDs">${catalog.manual
              .map(
                (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label || m.id)}</option>`
              )
              .join("")}</optgroup>`
          );
        }
        if (!allNextIds.slice(0, -1).includes(modelCap.id) && !catalog.builtin.some((m) => m.id === modelCap.id) && !catalog.polled.some((m) => m.id === modelCap.id) && !catalog.manual.some((m) => m.id === modelCap.id)) {
          groups.push(
            `<optgroup label="Active Custom Model"><option value="${escapeHtml(modelCap.id)}">${escapeHtml(modelCap.name)}</option></optgroup>`
          );
        }
        dom.modelSelect.innerHTML = groups.join("");
      }
    }
    dom.modelSelect.value = modelCap.id;
  }

  if (dom.modelTierBadge) {
    dom.modelTierBadge.textContent = modelCap.tier;
    dom.modelTierBadge.dataset.provider = modelCap.provider;
  }

  if (dom.modelDescriptionBar) {
    dom.modelDescriptionBar.textContent = modelCap.description;
  }

  renderRouteStatusPill();
}

// ─── Dynamic 5-Parameter Capability Controls ────────────────────────────────

function updateThinkingGroupHeading(paramName) {
  const group = dom.thinkingControlGroup;
  if (!group) return;

  const targetTitle = paramName === "complexity" ? "Complexity" : "Thinking";
  const explicit = group.querySelector(
    "#thinking-label, [data-thinking-label], [data-control-title], .control-title, .param-title, .control-name"
  );
  if (explicit && !explicit.querySelector("input")) {
    explicit.textContent = targetTitle;
    return;
  }

  const label = group.querySelector('label[for="toggle-thinking"], .control-label');
  if (!label) return;
  if (!label.querySelector("input")) {
    label.textContent = targetTitle;
    return;
  }
  for (const child of Array.from(label.childNodes)) {
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      child.tagName !== "INPUT" &&
      !child.querySelector("input") &&
      child.textContent.trim().length > 0
    ) {
      child.textContent = targetTitle;
      return;
    }
    if (child.nodeType === Node.TEXT_NODE && child.textContent.trim().length > 0) {
      child.textContent = ` ${targetTitle} `;
      return;
    }
  }
}

function describeAspectRatioOption(ratio, modelCap) {
  const parts = String(ratio).split(":").map(Number);
  const rw = parts[0] || 1;
  const rh = parts[1] || 1;
  const orient =
    rw === rh
      ? "Square"
      : rw / rh >= 2.2
      ? "Ultra-Wide"
      : rh / rw >= 2.2
      ? "Ultra-Tall"
      : rw > rh
      ? "Landscape"
      : "Portrait";

  if (modelCap?.provider === "novelai") {
    const tier = state.resolutionEnabled
      ? state.resolution
      : modelCap.defaultResolution || "Normal";
    const dims = resolveNovelAiDimensions(ratio, tier);
    return `${ratio} · ${orient} (${dims.width}×${dims.height})`;
  }
  return `${ratio} · ${orient}`;
}

function renderAspectRatioControls(modelCap) {
  if (dom.toggleAspectRatio) {
    dom.toggleAspectRatio.checked = Boolean(state.aspectRatioEnabled);
    dom.toggleAspectRatio.disabled = false;
  }

  const enabled = Boolean(state.aspectRatioEnabled);
  const ratios = Array.isArray(modelCap.aspectRatios) && modelCap.aspectRatios.length > 0
    ? modelCap.aspectRatios
    : ["1:1"];
  if (!ratios.includes(state.aspectRatio)) {
    state.aspectRatio = modelCap.defaultAspectRatio || ratios[0];
  }

  if (dom.aspectRatioOptions) {
    dom.aspectRatioOptions.classList.toggle("is-disabled", !enabled);
    dom.aspectRatioOptions.setAttribute("aria-disabled", String(!enabled));
  }
  if (dom.aspectRatioAutoBadge) {
    setVisible(dom.aspectRatioAutoBadge, !enabled);
  }
  if (dom.aspectRatioPreviewIcon) {
    dom.aspectRatioPreviewIcon.innerHTML = buildAspectRatioSvg(state.aspectRatio);
  }
  if (dom.aspectRatioSelect) {
    dom.aspectRatioSelect.disabled = !enabled;
    dom.aspectRatioSelect.innerHTML = ratios
      .map((ratio) => {
        const selected = state.aspectRatio === ratio ? " selected" : "";
        return `<option value="${escapeHtml(ratio)}"${selected}>${escapeHtml(
          describeAspectRatioOption(ratio, modelCap)
        )}</option>`;
      })
      .join("");
    dom.aspectRatioSelect.value = state.aspectRatio;
  }

  if (stagePinOverlay?.isOpen()) {
    stagePinOverlay.render();
  }
}

function computeResolvedDimensionsHint(modelCap) {
  if (!modelCap.resolutions || modelCap.resolutions.length === 0) {
    return "Fixed 1K native output";
  }

  if (modelCap.provider === "openai") {
    const effectiveRatio = state.aspectRatioEnabled ? state.aspectRatio : null;
    const effectiveRes = state.resolutionEnabled ? state.resolution : null;
    const solved = resolveOpenAiSizeAndQuality(
      modelCap,
      effectiveRatio,
      effectiveRes
    );
    const sizeLabel =
      solved.size === "auto" ? "Auto" : formatDimensionsLabel(solved.size);
    return `${sizeLabel} · ${solved.quality}`;
  }

  if (modelCap.provider === "novelai") {
    const ratio = state.aspectRatioEnabled
      ? state.aspectRatio
      : modelCap.defaultAspectRatio || "2:3";
    const resTier = state.resolutionEnabled
      ? state.resolution
      : modelCap.defaultResolution || "Normal";
    const dims = resolveNovelAiDimensions(ratio, resTier);
    const freeTag = dims.width * dims.height <= 1_048_576 ? "≤1MP Opus" : ">1MP Paid";
    return `${dims.width}×${dims.height} · ${freeTag}`;
  }

  // Google Gemini models
  if (!state.resolutionEnabled) {
    return "Auto (1K default)";
  }
  const resObj =
    modelCap.resolutions.find((r) => r.id === state.resolution) ||
    modelCap.resolutions[0];
  if (!resObj) return "";

  const effectiveRatio = state.aspectRatioEnabled
    ? state.aspectRatio
    : modelCap.defaultAspectRatio;
  const approxPx = computeGeminiApproxDimensions(effectiveRatio, resObj.id);
  if (approxPx && effectiveRatio && effectiveRatio !== "1:1") {
    return `${approxPx} · ${resObj.label}`;
  }
  return resObj.hint || resObj.label;
}

function describeResolutionOption(res, modelCap) {
  if (modelCap.provider === "novelai") {
    const ratio = state.aspectRatioEnabled
      ? state.aspectRatio
      : modelCap.defaultAspectRatio || "2:3";
    const dims = resolveNovelAiDimensions(ratio, res.id);
    const tierNote = dims.width * dims.height <= 1_048_576 ? "≤1MP Opus" : "Anlas";
    return `${res.label} (${dims.width}×${dims.height} · ${tierNote})`;
  }
  if (modelCap.provider === "openai") {
    return res.hint ? `${res.label} · ${res.hint}` : res.label;
  }
  const effectiveRatio = state.aspectRatioEnabled
    ? state.aspectRatio
    : modelCap.defaultAspectRatio;
  const approx = computeGeminiApproxDimensions(effectiveRatio, res.id);
  if (approx) {
    return `${res.label} (${approx})`;
  }
  return res.hint ? `${res.label} · ${res.hint}` : res.label;
}

function renderResolutionControls(modelCap) {
  const hasResolutions =
    Array.isArray(modelCap.resolutions) && modelCap.resolutions.length > 0;

  if (dom.resolutionControlGroup) {
    dom.resolutionControlGroup.classList.toggle("is-unsupported", !hasResolutions);
  }

  if (dom.toggleResolution) {
    dom.toggleResolution.disabled = !hasResolutions;
    dom.toggleResolution.checked = Boolean(
      hasResolutions && state.resolutionEnabled
    );
  }

  const enabled = Boolean(hasResolutions && state.resolutionEnabled);
  if (dom.resolutionOptions) {
    dom.resolutionOptions.classList.toggle("is-disabled", !enabled);
    dom.resolutionOptions.setAttribute("aria-disabled", String(!enabled));
  }
  if (dom.resolutionAutoBadge) {
    setVisible(dom.resolutionAutoBadge, hasResolutions && !enabled);
  }

  if (dom.resolutionSelect) {
    if (!hasResolutions) {
      dom.resolutionSelect.disabled = true;
      dom.resolutionSelect.innerHTML = `<option value="">Fixed 1K native output</option>`;
    } else {
      const validIds = modelCap.resolutions.map((r) => r.id);
      if (!validIds.includes(state.resolution)) {
        state.resolution = modelCap.defaultResolution || validIds[0];
      }
      dom.resolutionSelect.disabled = !enabled;
      dom.resolutionSelect.innerHTML = modelCap.resolutions
        .map((res) => {
          const selected = state.resolution === res.id ? " selected" : "";
          return `<option value="${escapeHtml(res.id)}"${selected}>${escapeHtml(
            describeResolutionOption(res, modelCap)
          )}</option>`;
        })
        .join("");
      dom.resolutionSelect.value = state.resolution;
    }
  }

  if (dom.resolvedDimensionsHint) {
    const fullHint = !hasResolutions
      ? "Fixed 1K native output (1024×1024 eq.)"
      : computeResolvedDimensionsHint(modelCap);
    dom.resolvedDimensionsHint.textContent = !hasResolutions ? "1K Fixed" : fullHint;
    dom.resolvedDimensionsHint.title = fullHint;
  }
}

function renderThinkingControls(modelCap) {
  const supported = Boolean(modelCap.thinking && modelCap.thinking.supported);
  updateThinkingGroupHeading(modelCap.thinking?.paramName || "thinkingLevel");

  if (dom.thinkingControlGroup) {
    dom.thinkingControlGroup.classList.toggle("is-unsupported", !supported);
  }

  if (dom.toggleThinking) {
    dom.toggleThinking.disabled = !supported;
    dom.toggleThinking.checked = Boolean(supported && state.thinkingEnabled);
  }

  const container = dom.thinkingOptions;
  if (!container) return;

  const enabled = Boolean(supported && state.thinkingEnabled);
  container.classList.toggle("is-disabled", !enabled);
  container.setAttribute("aria-disabled", String(!enabled));

  if (!supported) {
    container.innerHTML = `<span class="control-unavailable-note">Not configurable on this model</span>`;
    return;
  }

  const autoNote = !enabled
    ? `<span class="control-auto-note mono">Auto</span>`
    : "";
  const chipsHtml = modelCap.thinking.levels
    .map((lvl) => {
      const isActive = enabled && state.thinkingLevel === lvl.id;
      return `<button type="button" class="chip thinking-chip${
        isActive ? " is-active" : ""
      }${!enabled ? " is-disabled" : ""}" data-thinking="${escapeHtml(
        lvl.id
      )}" data-active="${isActive}" aria-pressed="${isActive}" title="${escapeHtml(
        lvl.hint || ""
      )}" ${!enabled ? "disabled" : ""}><span class="chip-label">${escapeHtml(
        lvl.label
      )}</span></button>`;
    })
    .join("");

  container.innerHTML = autoNote + chipsHtml;
}

function renderToolsControls(modelCap) {
  const tools = Array.isArray(modelCap.tools) ? modelCap.tools : [];
  const hasTools = tools.length > 0;

  if (dom.toolsControlGroup) {
    dom.toolsControlGroup.classList.toggle("is-empty", !hasTools);
  }

  const container = dom.toolsOptions;
  let emptyNote = dom.toolsEmptyNote;
  const noteWasInsideContainer = Boolean(
    container && emptyNote && container.contains(emptyNote)
  );

  if (noteWasInsideContainer) {
    emptyNote.remove();
  }

  if (container) {
    if (!hasTools) {
      container.innerHTML = "";
    } else {
      const activeSet = new Set(state.selectedTools);
      container.innerHTML = tools
        .map((tool) => {
          const isActive = activeSet.has(tool.id);
          return `<button type="button" class="chip tool-chip${
            isActive ? " is-active" : ""
          }" data-tool="${escapeHtml(
            tool.id
          )}" data-active="${isActive}" aria-pressed="${isActive}" title="${escapeHtml(
            tool.description || ""
          )}">${buildToolIconSvg(tool.id)}<span class="chip-label">${escapeHtml(
            tool.label
          )}</span></button>`;
        })
        .join("");
    }

    if (!emptyNote) {
      emptyNote = document.createElement("p");
      emptyNote.id = "tools-empty-note";
      emptyNote.className = "control-unavailable-note";
      emptyNote.textContent = "No auxiliary tools supported by this model";
      dom.toolsEmptyNote = emptyNote;
      container.appendChild(emptyNote);
    } else if (noteWasInsideContainer) {
      container.appendChild(emptyNote);
    }
  }

  if (emptyNote) {
    if (!emptyNote.textContent.trim()) {
      emptyNote.textContent = "No auxiliary tools supported by this model";
    }
    setVisible(emptyNote, !hasTools);
  }
}

function renderImageCountControls(modelCap) {
  const effectiveMax = getEffectiveMaxImages(modelCap, state.selectedTools);
  state.count = Math.max(
    1,
    Math.min(effectiveMax, Math.round(Number(state.count) || 1))
  );

  if (dom.imageCountInput) {
    dom.imageCountInput.min = "1";
    dom.imageCountInput.max = String(effectiveMax);
    dom.imageCountInput.value = String(state.count);
    dom.imageCountInput.disabled = effectiveMax <= 1;
    dom.imageCountInput.readOnly = effectiveMax <= 1;
  }

  if (dom.imageCountMinus) {
    dom.imageCountMinus.disabled = state.count <= 1;
  }

  if (dom.imageCountPlus) {
    dom.imageCountPlus.disabled = state.count >= effectiveMax;
  }

  if (dom.imageCountMaxHint) {
    const forcingTool = (modelCap.tools || []).find(
      (t) => state.selectedTools.includes(t.id) && t.forcesSingleImage
    );
    let shortHint = `Max ${effectiveMax}`;
    if (forcingTool) {
      shortHint = `Fixed 1 (${forcingTool.label})`;
    } else if (effectiveMax === 1) {
      shortHint = "Fixed 1";
    } else {
      shortHint = `Max ${effectiveMax} · ${
        modelCap.nativeBatch ? "Native" : "Parallel"
      }`;
    }
    dom.imageCountMaxHint.textContent = shortHint;
    dom.imageCountMaxHint.title = modelCap.batchNote
      ? `${shortHint} — ${modelCap.batchNote}`
      : shortHint;
  }
}

function renderReferenceControls(modelCap) {
  const maxRef = Number(modelCap.maxReferenceImages) || 0;
  const supported = maxRef > 0;
  const attachedCount = supported ? state.referenceImages.length : 0;
  const atCapacity = supported && attachedCount >= maxRef;

  if (dom.refUploadSection) {
    dom.refUploadSection.classList.toggle("is-unsupported", !supported);
  }

  if (dom.refUnsupportedNote) {
    if (!dom.refUnsupportedNote.textContent.trim()) {
      dom.refUnsupportedNote.textContent =
        "Model is text-to-image only; reference images unsupported";
    }
    setVisible(dom.refUnsupportedNote, !supported);
  }

  if (dom.refDropzone) {
    setVisible(dom.refDropzone, supported);
    dom.refDropzone.classList.toggle("is-disabled", !supported || atCapacity);
    dom.refDropzone.setAttribute(
      "aria-disabled",
      String(!supported || atCapacity)
    );
  }

  if (dom.refFileInput) {
    dom.refFileInput.disabled = !supported || atCapacity;
  }

  if (dom.refCountBadge) {
    dom.refCountBadge.textContent = supported
      ? `${attachedCount} / ${maxRef}`
      : "0 / 0";
  }

  if (dom.refClearBtn) {
    const showClear = supported && attachedCount > 0;
    setVisible(dom.refClearBtn, showClear);
    dom.refClearBtn.disabled = !showClear;
  }

  if (dom.refList) {
    if (!supported || attachedCount === 0) {
      dom.refList.innerHTML = "";
      setVisible(dom.refList, false);
    } else {
      setVisible(dom.refList, true);
      dom.refList.innerHTML = state.referenceImages
        .map(
          (ref) => `<div class="ref-card ref-item" data-ref-id="${escapeHtml(
            ref.id
          )}" title="${escapeHtml(ref.name)} (${escapeHtml(
            formatBytes(ref.sizeBytes)
          )})">
            <img class="ref-card-img" src="${escapeHtml(
              ref.dataUrl
            )}" alt="${escapeHtml(ref.name)}" width="52" height="52">
            <button type="button" class="ref-remove-btn" data-remove-ref="${escapeHtml(
              ref.id
            )}" aria-label="Remove ${escapeHtml(
            ref.name
          )}" title="Remove ${escapeHtml(ref.name)}">
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            </button>
          </div>`
        )
        .join("");
    }
  }

  updatePreviewActionButtons();
  renderNovelAiControls(modelCap);
  renderHeaderQuotaAndAnlas();
}

function renderAllCapabilityControls() {
  const modelCap = getModelCapabilities(state.model, state.provider);
  document.documentElement.dataset.provider = state.provider;
  renderProviderAndModelControls();
  renderAspectRatioControls(modelCap);
  renderResolutionControls(modelCap);
  renderThinkingControls(modelCap);
  renderToolsControls(modelCap);
  renderImageCountControls(modelCap);
  renderReferenceControls(modelCap);
  promptStudioCtrl?.syncFromState();
}

// ─── NovelAI Specialized Controls, Upscale & Anlas Tracker ─────────────────

let isQuotaPopoverPinned = false;

function getEffectiveNovelAiTierAndBalance() {
  const upstreamNai = state.quota.upstream?.novelai || state.quota.latestTelemetry?.novelai;
  if (upstreamNai && upstreamNai.authVerified) {
    return {
      isLiveVerified: true,
      tier: Number(upstreamNai.tier) || 0,
      active: Boolean(upstreamNai.active),
      fixedAnlas: Number(upstreamNai.fixedAnlas) || 0,
      purchasedAnlas: Number(upstreamNai.purchasedAnlas) || 0,
      v5Usage: upstreamNai.v5Usage || null,
      note: upstreamNai.quotaNote || "Verified from /user/subscription.",
    };
  }
  const fallbackTier = Number(state.subscription.novelaiFallbackTier ?? 3);
  const fallbackBalance = Number(state.subscription.novelaiFallbackAnlas ?? 10000);
  const tierInfo = NAI_TIERS[fallbackTier] || NAI_TIERS[0];
  return {
    isLiveVerified: false,
    tier: tierInfo.tier,
    active: tierInfo.tier > 0,
    fixedAnlas: tierInfo.monthlyFixedAnlas > 0 ? Math.min(fallbackBalance, tierInfo.monthlyFixedAnlas) : 0,
    purchasedAnlas:
      tierInfo.monthlyFixedAnlas > 0
        ? Math.max(0, fallbackBalance - tierInfo.monthlyFixedAnlas)
        : fallbackBalance,
    v5Usage: tierInfo.tier >= 3 ? { percent: 100, isNegative: false, timeUntilNextPercent: 7888 } : null,
    note: "Estimated using fallback tier/balance (enter pst-… token & click Sync Quota for live balance).",
  };
}

function computeCurrentNovelAiEstimate(modelCap = getModelCapabilities(state.model, state.provider)) {
  const ratio = state.aspectRatioEnabled
    ? state.aspectRatio
    : modelCap.defaultAspectRatio || "2:3";
  const resTier = state.resolutionEnabled
    ? state.resolution
    : modelCap.defaultResolution || "Normal";
  const dims =
    modelCap.provider === "novelai"
      ? resolveNovelAiDimensions(ratio, resTier)
      : { width: 832, height: 1216 };
  const acct = getEffectiveNovelAiTierAndBalance();
  const nai = state.naiOptions;
  const refCount = state.referenceImages.length;

  const isImg2Img = refCount > 0 && nai.referenceMode === "img2img";
  const preciseRefCount = refCount > 0 && nai.referenceMode === "precise" ? refCount : 0;
  const vibeCount = refCount > 0 && nai.referenceMode === "vibe" ? refCount : 0;

  const estimate = estimateNovelAiAnlas({
    model: modelCap.provider === "novelai" ? modelCap.id : "nai-diffusion-5-full",
    width: dims.width,
    height: dims.height,
    steps: nai.steps,
    count: state.count,
    tier: acct.tier,
    subscriptionActive: acct.active,
    strength: isImg2Img ? nai.img2imgStrength : 1.0,
    action: isImg2Img ? "img2img" : "generate",
    preciseRefCount,
    vibeCount,
    uncachedVibeCount: 0,
    v5BatteryNegative: Boolean(acct.v5Usage?.isNegative),
  });

  const capacity = computeNovelAiQuotaCapacity({
    tier: acct.tier,
    subscriptionActive: acct.active,
    fixedAnlas: acct.fixedAnlas,
    purchasedAnlas: acct.purchasedAnlas,
    customAnlasBaseline: Math.max(1000, acct.fixedAnlas + acct.purchasedAnlas),
    v5Usage: acct.v5Usage,
    currentEstimate: estimate,
  });

  return { dims, acct, estimate, capacity };
}

function renderNovelAiCharacters(modelCap) {
  const isV5 = modelCap.id.startsWith("nai-diffusion-5");
  const maxChars = isV5 ? 22 : 6;
  if (state.naiOptions.characters.length > maxChars) {
    state.naiOptions.characters = state.naiOptions.characters.slice(0, maxChars);
  }
  const chars = state.naiOptions.characters;
  if (state.naiOptions.selectedCharIndex >= chars.length) {
    state.naiOptions.selectedCharIndex = Math.max(0, chars.length - 1);
  }

  if (dom.naiCharTabCount) {
    dom.naiCharTabCount.textContent = `${chars.length}/${maxChars}`;
  }
  if (dom.naiCharMaxHint) {
    dom.naiCharMaxHint.textContent = `${chars.length} / ${maxChars} slots (${isV5 ? "V5" : "V4.5"})`;
  }
  if (dom.naiUseCoordsCheckbox) {
    dom.naiUseCoordsCheckbox.checked = Boolean(state.naiOptions.useCoords);
  }

  if (dom.naiCharList) {
    if (chars.length === 0) {
      dom.naiCharList.innerHTML = `<span class="control-muted-note">Click "+ Add Character" or "Place Pins on Canvas" to position up to ${maxChars} characters directly on the preview stage.</span>`;
    } else {
      dom.naiCharList.innerHTML = chars
        .map((c, idx) => {
          const sel = idx === state.naiOptions.selectedCharIndex;
          return `<div class="nai-char-row${sel ? " is-selected" : ""}" data-char-idx="${idx}">
            <button type="button" class="mini-btn" data-select-char="${idx}" title="Select character C${
            idx + 1
          }">C${idx + 1} (${Number(c.x).toFixed(2)},${Number(c.y).toFixed(2)})</button>
            <input type="text" class="compact-input" data-char-prompt="${idx}" value="${escapeHtml(
            c.prompt || ""
          )}" placeholder="Character ${idx + 1} tags (e.g. girl, silver hair, red eyes)…">
            <input type="text" class="compact-input" data-char-uc="${idx}" value="${escapeHtml(
            c.uc || ""
          )}" placeholder="Char UC (optional)…">
            <button type="button" class="mini-btn" data-locate-char="${idx}" title="Position C${
            idx + 1
          } on preview canvas">Pin</button>
            <button type="button" class="mini-btn mini-btn--danger" data-remove-char="${idx}" aria-label="Remove character ${
            idx + 1
          }">×</button>
          </div>`;
        })
        .join("");
    }
  }

  stagePinOverlay?.render();
}

function renderNovelAiControls(modelCap = getModelCapabilities(state.model, state.provider)) {
  const isNai = modelCap.provider === "novelai";
  const isV5 = modelCap.id.startsWith("nai-diffusion-5");
  const isV5Medium = modelCap.id === "nai-diffusion-5-full-medium";
  const nai = state.naiOptions;

  setVisible(dom.naiDirectorToolbar, isNai);
  setVisible(dom.stagePinToggleBtn, isNai);
  if (!isNai) {
    setVisible(dom.naiDirectorOptionsBar, false);
    if (stagePinOverlay?.isOpen()) {
      stagePinOverlay.close();
    }
  }
  setVisible(dom.naiSubtabsBar, isNai);
  setVisible(dom.naiUcField, isNai);
  setVisible(dom.naiAdvancedGrid, isNai);
  setVisible(dom.generateAnlasBadge, isNai);

  // Populate Emotion moods once
  if (dom.naiDirectorEmotionSelect && dom.naiDirectorEmotionSelect.options.length === 0) {
    dom.naiDirectorEmotionSelect.innerHTML = EMOTION_MOODS.map(
      (m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`
    ).join("");
  }

  if (!isNai) {
    renderUpscaleControls(modelCap);
    return;
  }

  if (dom.naiVersionDiffBadge) {
    const routingInfo = resolveEffectiveRouting("novelai");
    const viaProxy = routingInfo.savedProfile ? ` · ${routingInfo.savedProfile.name}` : "";
    dom.naiVersionDiffBadge.textContent = isV5
      ? `V5${viaProxy}: 32-ch VAE · Outfit Ref · 22 Chars · 1.5× Anlas`
      : `V4.5${viaProxy}: Fidelity Slider · Inpaint+Ref · 6 Chars · 1.0× Anlas`;
  }

  // Sub-tab filtering
  const tab = nai.activeSubtab || "all";
  if (dom.naiSubtabsBar) {
    for (const btn of dom.naiSubtabsBar.querySelectorAll("[data-nai-tab]")) {
      btn.classList.toggle("is-active", btn.dataset.naiTab === tab);
    }
  }
  setVisible(dom.naiPanelSampler, tab === "all" || tab === "sampler");
  setVisible(dom.naiPanelRefs, tab === "all" || tab === "refs");
  setVisible(dom.naiCharsDetails, tab === "all" || tab === "chars");
  if (tab === "chars" && dom.naiCharsDetails) {
    dom.naiCharsDetails.open = true;
  }

  // Steps, CFG (0.1 slider + exact numeric input), Rescale, Seed, Sampler, Noise
  const effSteps = isV5Medium ? 14 : nai.steps;
  const effScale = Number.isFinite(Number(nai.scale)) ? Number(nai.scale) : 5.0;
  const effRescale = isV5Medium
    ? 0
    : Number.isFinite(Number(nai.cfgRescale))
    ? Number(nai.cfgRescale)
    : 0;

  if (dom.naiStepsInput) {
    dom.naiStepsInput.disabled = isV5Medium;
    dom.naiStepsInput.value = String(effSteps);
  }
  if (dom.naiStepsVal) {
    dom.naiStepsVal.textContent = isV5Medium ? "14 (fixed)" : String(effSteps);
  }
  if (dom.naiScaleInput) {
    const sliderClamped = Math.max(1, Math.min(10, effScale));
    dom.naiScaleInput.value = sliderClamped.toFixed(1);
  }
  if (dom.naiScaleNumber && document.activeElement !== dom.naiScaleNumber) {
    dom.naiScaleNumber.value = effScale.toFixed(1);
  }
  if (dom.naiRescaleInput) {
    dom.naiRescaleInput.disabled = isV5Medium;
    dom.naiRescaleInput.value = String(effRescale);
  }
  if (dom.naiRescaleVal) {
    dom.naiRescaleVal.textContent = isV5Medium ? "N/A" : effRescale.toFixed(2);
  }
  if (dom.naiSeedInput && document.activeElement !== dom.naiSeedInput) {
    dom.naiSeedInput.value =
      nai.seed !== "" && nai.seed !== null && nai.seed !== undefined
        ? String(nai.seed)
        : "";
  }
  if (dom.naiStepsReadout) {
    const st = isV5Medium ? "14st (Med)" : `${effSteps}st`;
    const resStr = !isV5Medium && effRescale > 0 ? ` · R${effRescale.toFixed(2)}` : "";
    dom.naiStepsReadout.textContent = `${st} · CFG ${effScale.toFixed(1)}${resStr}`;
  }
  if (dom.naiSamplerSelect) {
    dom.naiSamplerSelect.disabled = isV5Medium;
    dom.naiSamplerSelect.value = isV5Medium ? "k_euler_ancestral" : nai.sampler;
  }
  if (dom.naiNoiseSelect) {
    dom.naiNoiseSelect.disabled = isV5;
    dom.naiNoiseSelect.value = isV5 ? "karras" : nai.noiseSchedule;
  }
  if (dom.naiUcPresetSelect) dom.naiUcPresetSelect.value = String(nai.ucPreset);
  if (dom.naiUcInput && dom.naiUcInput.value !== nai.negativePrompt) {
    dom.naiUcInput.value = nai.negativePrompt;
  }

  // Reference Mode & V5 vs V4.5 Precise Reference differences
  if (dom.naiRefModeSelect) dom.naiRefModeSelect.value = nai.referenceMode;
  if (dom.naiOutfitOption) {
    dom.naiOutfitOption.disabled = !isV5;
    dom.naiOutfitOption.hidden = !isV5;
    if (!isV5 && nai.preciseRefType === "outfit") {
      nai.preciseRefType = "character&style";
    }
  }
  if (dom.naiPreciseTypeSelect) {
    dom.naiPreciseTypeSelect.value = nai.preciseRefType;
    setVisible(dom.naiPreciseTypeSelect, nai.referenceMode === "precise");
  }

  setVisible(dom.naiPreciseControls, nai.referenceMode === "precise");
  setVisible(dom.naiVibeControls, nai.referenceMode === "vibe");
  setVisible(dom.naiImg2imgControls, nai.referenceMode === "img2img");

  if (dom.naiPreciseStrengthInput) {
    dom.naiPreciseStrengthInput.max = isV5 ? "5" : "1";
    dom.naiPreciseStrengthInput.step = isV5 ? "0.1" : "0.05";
    if (!isV5 && nai.preciseStrength > 1) nai.preciseStrength = 1.0;
    dom.naiPreciseStrengthInput.value = String(nai.preciseStrength);
  }
  if (dom.naiPreciseStrengthVal) {
    dom.naiPreciseStrengthVal.textContent = Number(nai.preciseStrength).toFixed(2);
  }

  const showPreferOutfit =
    isV5 &&
    (nai.preciseRefType === "character" || nai.preciseRefType === "character&style");
  setVisible(dom.naiPreferOutfitWrap, showPreferOutfit);
  if (dom.naiPreferOutfitCheckbox) {
    dom.naiPreferOutfitCheckbox.checked = Boolean(nai.preferSameOutfit);
  }
  setVisible(dom.naiPreciseFidelityWrap, !isV5);
  if (dom.naiPreciseFidelityInput) {
    dom.naiPreciseFidelityInput.value = String(nai.preciseFidelity);
  }
  if (dom.naiPreciseFidelityVal) {
    dom.naiPreciseFidelityVal.textContent = Number(nai.preciseFidelity).toFixed(2);
  }

  if (dom.naiVibeStrengthVal) dom.naiVibeStrengthVal.textContent = Number(nai.vibeStrength).toFixed(2);
  if (dom.naiVibeInfoVal) dom.naiVibeInfoVal.textContent = Number(nai.vibeInfoExtracted).toFixed(2);
  if (dom.naiImg2imgStrengthVal) dom.naiImg2imgStrengthVal.textContent = Number(nai.img2imgStrength).toFixed(2);
  if (dom.naiImg2imgNoiseVal) dom.naiImg2imgNoiseVal.textContent = Number(nai.img2imgNoise).toFixed(2);

  const { estimate } = computeCurrentNovelAiEstimate(modelCap);
  if (dom.naiRefCostHint) {
    const sur = estimate.preciseRefAnlas + estimate.vibeOverageAnlas;
    dom.naiRefCostHint.textContent = `+${sur} Anlas`;
  }

  renderNovelAiCharacters(modelCap);
  renderUpscaleControls(modelCap);
}

function renderUpscaleControls(modelCap = getModelCapabilities(state.model, state.provider)) {
  const activeItem = getActiveHistoryItem();
  const hasImage = Boolean(activeItem) && !state.isGenerating;
  const sel = dom.upscaleOptionSelect;
  const btn = dom.stageUpscaleBtn;
  const lbl = dom.stageUpscaleLabel;
  if (!sel || !btn) return;

  const prevVal = sel.value;
  if (modelCap.provider === "novelai") {
    let w = 832;
    let h = 1216;
    if (activeItem?.dimensions && /^\d+x\d+$/i.test(activeItem.dimensions)) {
      const [aw, ah] = activeItem.dimensions.split(/x/i).map(Number);
      if (aw > 0 && ah > 0) {
        w = aw;
        h = ah;
      }
    }
    const upCost = estimateUpscaleAnlas(w, h);
    sel.innerHTML = [
      `<option value="nai-4x">Neural 4× (/ai/upscale)</option>`,
      `<option value="nai-enhance">Enhance 1.5× (Img2Img)</option>`,
    ].join("");
    if (prevVal === "nai-enhance") sel.value = "nai-enhance";
    if (lbl) {
      lbl.textContent = sel.value === "nai-enhance" ? "Enhance" : `Upscale · ${upCost}A`;
    }
    sel.disabled = !hasImage;
    btn.disabled = !hasImage;
  } else {
    // Gemini, OpenAI, or associated Custom Endpoints -> Prompt-driven target resolution upscale
    const resTiers =
      modelCap.resolutions && modelCap.resolutions.length > 0
        ? modelCap.resolutions.filter((r) => r.id !== "512px" && r.id !== "low")
        : [{ id: "2K", label: "2K" }, { id: "4K", label: "4K" }];
    const options = resTiers.length > 0 ? resTiers : [{ id: "4K", label: "4K" }];
    sel.innerHTML = options
      .map(
        (r) =>
          `<option value="${escapeHtml(r.id)}">Prompt Upscale → ${escapeHtml(
            r.label || r.id
          )}</option>`
      )
      .join("");
    if (options.some((o) => o.id === prevVal)) {
      sel.value = prevVal;
    } else if (options.some((o) => o.id === "4K")) {
      sel.value = "4K";
    } else {
      sel.value = options[options.length - 1].id;
    }
    if (lbl) lbl.textContent = "Upscale";
    const canPromptUpscale = hasImage && (Number(modelCap.maxReferenceImages) || 0) > 0;
    sel.disabled = !canPromptUpscale;
    btn.disabled = !canPromptUpscale;
    btn.title = !hasImage
      ? "Generate or select an image first."
      : (Number(modelCap.maxReferenceImages) || 0) === 0
      ? `${modelCap.name} does not accept reference images for upscaling; select GPT-Image 2.6/2.5 or Gemini Nano Banana.`
      : `Send prompt asking ${modelCap.name} to upscale the current preview image to ${sel.value}.`;
  }
}

function renderHeaderQuotaAndAnlas() {
  const modelCap = getModelCapabilities(state.model, state.provider);
  const isNai = modelCap.provider === "novelai";

  if (isNai) {
    const { dims, acct, estimate, capacity } = computeCurrentNovelAiEstimate(modelCap);
    const hovered = state.naiOptions.hoveredTool;
    let displayAnlas = estimate.totalAnlas;
    let hoveredLabel = "";

    if (hovered === "upscale") {
      const activeItem = getActiveHistoryItem();
      let uw = dims.width;
      let uh = dims.height;
      if (activeItem?.dimensions && /^\d+x\d+$/i.test(activeItem.dimensions)) {
        const [aw, ah] = activeItem.dimensions.split(/x/i).map(Number);
        if (aw > 0 && ah > 0) { uw = aw; uh = ah; }
      }
      displayAnlas = estimateUpscaleAnlas(uw, uh);
      hoveredLabel = "4× Upscale";
    } else if (hovered && hovered.startsWith("director:")) {
      const toolId = hovered.slice("director:".length);
      displayAnlas = estimateDirectorToolAnlas({
        width: dims.width,
        height: dims.height,
        tool: toolId,
        tier: acct.tier,
        subscriptionActive: acct.active,
      });
      hoveredLabel = `Director (${toolId})`;
    }

    if (dom.headerQuotaLabel) {
      dom.headerQuotaLabel.textContent = `${capacity.tierName} · ${capacity.quotaPercentLeft}%`;
    }
    if (dom.headerQuotaFill) {
      dom.headerQuotaFill.style.width = `${Math.max(2, Math.min(100, capacity.quotaPercentLeft))}%`;
    }
    if (dom.headerAnlasCostBadge) {
      setVisible(dom.headerAnlasCostBadge, true);
      dom.headerAnlasCostBadge.textContent =
        displayAnlas === 0 ? "0 A · Free" : `-${displayAnlas} A`;
      dom.headerAnlasCostBadge.classList.toggle("is-paid", displayAnlas > 0);
    }
    if (dom.generateAnlasBadge) {
      setVisible(dom.generateAnlasBadge, true);
      dom.generateAnlasBadge.textContent =
        estimate.totalAnlas === 0 ? "0 Anlas · Free" : `${estimate.totalAnlas} Anlas`;
    }

    if (dom.headerQuotaPopoverBody) {
      const v5Bat = capacity.v5BatterySummary;
      dom.headerQuotaPopoverBody.innerHTML = `
        <div class="qpop-head">
          <strong style="font-size:0.78rem">NovelAI Anlas &amp; Tier Quota</strong>
          <span class="qpop-tier-pill">${escapeHtml(capacity.tierName.toUpperCase())} · TIER ${
        capacity.tier
      }${acct.isLiveVerified ? " · LIVE" : " · EST"}</span>
        </div>
        <div class="qpop-meter-box">
          <div class="qpop-row">
            <span>Anlas Remaining</span>
            <strong>${capacity.totalAnlas.toLocaleString()} (${capacity.quotaPercentLeft}%)</strong>
          </div>
          <div class="quota-progress-track"><div class="quota-progress-fill" style="width:${Math.min(
            100,
            capacity.quotaPercentLeft
          )}%"></div></div>
          <div class="qpop-row quota-metric-muted">
            <span>Sub: ${capacity.fixedAnlas.toLocaleString()} / ${capacity.tierBaselineAnlas.toLocaleString()}</span>
            <span>Purchased: +${capacity.purchasedAnlas.toLocaleString()}</span>
          </div>
        </div>
        ${
          v5Bat && estimate.isV5
            ? `<div class="qpop-meter-box">
                <div class="qpop-row">
                  <span>V5 Weekly Free Battery</span>
                  <strong style="color:var(--status-success)">${v5Bat.percent}%</strong>
                </div>
                <div class="quota-progress-track"><div class="quota-progress-fill" style="width:${Math.min(
                  100,
                  v5Bat.percent
                )}%;background:var(--status-success)"></div></div>
                <div class="qpop-row quota-metric-muted">
                  <span>Est. ~${v5Bat.estimatedFreeGensRange} free gens*</span>
                  <span>${escapeHtml(v5Bat.rechargeRateLabel)}</span>
                </div>
              </div>`
            : ""
        }
        <div class="qpop-est-grid">
          <div class="qpop-est-tile">
            <span class="qpop-est-val">${escapeHtml(capacity.estimatedGenerationsAtCurrent)}</span>
            <span class="qpop-est-lbl">Est. images at current options</span>
          </div>
          <div class="qpop-est-tile">
            <span class="qpop-est-val">${capacity.estimatedV5Large45Anlas.toLocaleString()} imgs</span>
            <span class="qpop-est-lbl">Est. at V5 Large (45 Anlas)</span>
          </div>
        </div>
        <div class="qpop-breakdown">
          <div class="qpop-row"><span>Base (${estimate.isV5 ? "V5 1.5×" : "V4.5 1.0×"} · ${
        dims.width
      }×${dims.height} · ${estimate.effectiveSteps}st):</span><span>${
        estimate.perImageAnlas
      } A/img</span></div>
          <div class="qpop-row"><span>Opus Free 1st Sample:</span><span>${
            estimate.opusFreeFirstSample ? `-${estimate.opusDiscountAnlas} A` : "No"
          }</span></div>
          <div class="qpop-row"><span>Precise Ref / Vibe Surcharge:</span><span>+${
            estimate.preciseRefAnlas + estimate.vibeOverageAnlas
          } A</span></div>
          <div class="qpop-row" style="color:var(--accent-hover);font-weight:700">
            <span>${hoveredLabel ? escapeHtml(hoveredLabel) + " Cost:" : "Next Generation Cost:"}</span>
            <span>${displayAnlas} Anlas</span>
          </div>
        </div>
        <p class="quota-note" style="margin-top:6px">${escapeHtml(acct.note)}${
        capacity.isEstimatedMetric
          ? " *V5 battery image count is empirically estimated (~8.5–17 gens/1%)."
          : ""
      }</p>
      `;
    }
    return;
  }

  // Non-NovelAI (Gemini / OpenAI) compact header quota summary
  setVisible(dom.headerAnlasCostBadge, false);
  setVisible(dom.generateAnlasBadge, false);
  const prov = state.provider;
  const usedMonth = state.quota.usageSummary?.currentMonth?.[prov]?.images ?? 0;
  const cap =
    prov === "gemini"
      ? Number(state.subscription.geminiMonthlyImageCap) || 0
      : Number(state.subscription.openaiMonthlyImageCap) || 0;
  const upstream = state.quota.upstream?.[prov];

  let pctLeft = 100;
  let pillText = `${prov === "gemini" ? "Gemini" : "OpenAI"} · ${usedMonth} mo`;
  if (!isNai && prov === "openai" && upstream?.orgUsageVerified && upstream?.monthSpendUsd !== null) {
    const usdCap = Number(state.subscription.openaiMonthlyUsdCap) || 0;
    if (usdCap > 0) {
      pctLeft = Math.max(0, Math.min(100, Math.round(((usdCap - upstream.monthSpendUsd) / usdCap) * 100)));
      pillText = `OpenAI · ${pctLeft}%`;
    }
  } else if (cap > 0) {
    pctLeft = Math.max(0, Math.min(100, Math.round(((cap - usedMonth) / cap) * 100)));
    pillText = `${prov === "gemini" ? "Gemini" : "OpenAI"} · ${pctLeft}%`;
  }

  if (dom.headerQuotaLabel) dom.headerQuotaLabel.textContent = pillText;
  if (dom.headerQuotaFill) dom.headerQuotaFill.style.width = `${Math.max(4, pctLeft)}%`;
  if (dom.headerQuotaPopoverBody) {
    const estLeft = cap > 0 ? `${Math.max(0, cap - usedMonth)} images remaining` : "Uncapped (set target in Settings)";
    dom.headerQuotaPopoverBody.innerHTML = `
      <div class="qpop-head">
        <strong style="font-size:0.78rem">${prov === "gemini" ? "Google Gemini" : "OpenAI"} Quota</strong>
        <span class="qpop-tier-pill">${pctLeft}% LEFT</span>
      </div>
      <div class="qpop-meter-box">
        <div class="qpop-row"><span>Generated This Month:</span><strong>${usedMonth} images</strong></div>
        <div class="qpop-row"><span>Estimated Remaining:</span><strong>${escapeHtml(estLeft)}</strong></div>
      </div>
      <p class="quota-note">Open Settings → Subscriptions &amp; Quota Usage to sync live API telemetry or adjust monthly targets.</p>
    `;
  }
}

function renderSavedEndpointsUI() {
  const list = state.savedEndpoints || [];
  const activeId = state.routing.savedEndpointId || "";

  if (dom.savedEndpointSwitcher) {
    const opts = [
      `<option value=""${!activeId ? " selected" : ""}>Routing: Direct / Default</option>`,
      ...list.map((ep) => {
        const sel = ep.id === activeId;
        return `<option value="${escapeHtml(ep.id)}"${
          sel ? " selected" : ""
        }>Vault · ${escapeHtml(ep.name)} (${escapeHtml(
          ep.protocolFamily.toUpperCase()
        )})</option>`;
      }),
    ];
    dom.savedEndpointSwitcher.innerHTML = opts.join("");
  }

  if (dom.vaultEndpointsList) {
    if (list.length === 0) {
      dom.vaultEndpointsList.innerHTML = `<span class="micro-field-label">No saved custom endpoints yet. Add one below to seal its API key in the server AES-256-GCM vault.</span>`;
    } else {
      dom.vaultEndpointsList.innerHTML = list
        .map((ep) => {
          const isAct = ep.id === activeId;
          const isBoundBranch = state.branchBindings?.[ep.protocolFamily] === ep.id;
        const polledCnt = Array.isArray(ep.polledModels) ? ep.polledModels.length : 0;
        const manualCnt = Array.isArray(ep.manualModels) ? ep.manualModels.length : 0;
        return `<div class="vault-ep-item${isAct ? " is-active" : ""}">
            <div>
              <strong>${escapeHtml(ep.name)}</strong>
              <span class="quota-source-pill is-verified">${escapeHtml(
                ep.protocolFamily.toUpperCase()
              )}</span>
              ${
                isBoundBranch
                  ? `<span class="quota-source-pill is-verified">Bound to ${escapeHtml(
                      PROVIDERS[ep.protocolFamily]?.name || ep.protocolFamily
                    )}</span>`
                  : ""
              }
              <div class="vault-ep-meta">${escapeHtml(ep.baseUrl)} · Key: ${escapeHtml(
            ep.hasKey ? ep.maskedKey : "None (uses fallback)"
          )} · Models: ${polledCnt} polled, ${manualCnt} manual</div>
            </div>
            <div class="vault-ep-actions">
              <button type="button" class="mini-btn${
                isAct ? " is-accent-btn" : ""
              }" data-vault-use="${escapeHtml(ep.id)}">${
            isAct ? "Active" : "Use"
          }</button>
              <button type="button" class="mini-btn mini-btn--danger" data-vault-delete="${escapeHtml(
                ep.id
              )}">Delete</button>
            </div>
          </div>`;
        })
        .join("");
    }
  }
}

async function handleSaveVaultEndpointClick() {
  const name = dom.vaultEpName?.value.trim() || "";
  const protocolFamily = dom.vaultEpFamily?.value || "novelai";
  const baseUrl = dom.vaultEpUrl?.value.trim() || "";
  const authScheme = dom.vaultEpScheme?.value || "auto";
  const apiKey = dom.vaultEpKey?.value.trim() || "";

  if (!name || !baseUrl) {
    showToast("Enter both a Profile Name and Endpoint Base URL.", { tone: "warning" });
    (name ? dom.vaultEpUrl : dom.vaultEpName)?.focus();
    return;
  }

  if (dom.vaultSaveEpBtn) dom.vaultSaveEpBtn.disabled = true;
  try {
    const res = await saveVaultEndpoint({
      name,
      protocolFamily,
      baseUrl,
      authScheme,
      apiKey,
    });
    if (Array.isArray(res?.endpoints)) {
      state.savedEndpoints = res.endpoints;
    }
    if (dom.vaultEpName) dom.vaultEpName.value = "";
    if (dom.vaultEpUrl) dom.vaultEpUrl.value = "";
    if (dom.vaultEpKey) dom.vaultEpKey.value = "";

    if (res?.endpoint?.id) {
      updateRoutingAndTokens({
        routingPatch: { savedEndpointId: res.endpoint.id },
      });
      selectProvider(res.endpoint.protocolFamily);
      renderAllCapabilityControls();
    }
    renderSavedEndpointsUI();
    settingsConnectionsCtrl?.renderAll();
    renderRouteStatusPill();
    showToast(
      `Sealed "${name}" in Server AES-256-GCM Vault (${protocolFamily.toUpperCase()} layout active).`,
      { tone: "info" }
    );
  } catch (err) {
    showToast(err.message || "Failed to save custom endpoint.", { tone: "error" });
  } finally {
    if (dom.vaultSaveEpBtn) dom.vaultSaveEpBtn.disabled = false;
  }
}

async function loadActiveItemAsReferenceObject(activeItem) {
  const res = await fetch(activeItem.imageUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const rawMime = (blob.type || activeItem.mimeType || "image/png").toLowerCase();

  if (rawMime === "image/svg+xml" || !ALLOWED_REF_MIMES.has(rawMime)) {
    const rasterized = await rasterizeSvgBlobToPngDataUrl(blob);
    return {
      name: (activeItem.filename || `${activeItem.id}.png`).replace(/\.svg$/i, ".png"),
      mimeType: "image/png",
      dataUrl: rasterized.dataUrl,
    };
  }
  return {
    name: activeItem.filename || `${activeItem.id}.png`,
    mimeType: rawMime,
    dataUrl: await blobToDataUrl(blob),
  };
}

async function handleStageUpscaleClick() {
  if (state.isGenerating) return;
  const activeItem = getActiveHistoryItem();
  if (!activeItem) {
    showToast("Generate or select an image on the stage first.", { tone: "warning" });
    return;
  }

  const modelCap = getModelCapabilities(state.model, state.provider);
  const routingInfo = resolveEffectiveRouting(state.provider);
  const optionVal = dom.upscaleOptionSelect?.value || "4K";

  hidePreviewError();
  setGeneratingUiState(true);

  try {
    let response;
    if (modelCap.provider === "novelai" && optionVal === "nai-4x") {
      response = await runNovelAiUpscale({
        sessionId: state.sessionId,
        sourceItemId: activeItem.id,
        model: modelCap.id,
        category: activeItem.category || null,
        routing: routingInfo.payload,
      });
    } else if (modelCap.provider === "novelai" && optionVal === "nai-enhance") {
      const refObj = await loadActiveItemAsReferenceObject(activeItem);
      let w = 832;
      let h = 1216;
      if (activeItem.dimensions && /^\d+x\d+$/i.test(activeItem.dimensions)) {
        const [aw, ah] = activeItem.dimensions.split(/x/i).map(Number);
        if (aw > 0 && ah > 0) { w = aw; h = ah; }
      }
      const targetW = Math.min(1920, Math.round((w * 1.5) / 64) * 64);
      const targetH = Math.min(1920, Math.round((h * 1.5) / 64) * 64);
      response = await generateImages({
        sessionId: state.sessionId,
        provider: "novelai",
        model: modelCap.id,
        prompt: activeItem.prompt || state.prompt || "masterpiece, best quality, ultra detailed",
        category: activeItem.category || null,
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: state.aspectRatio,
          resolutionEnabled: true,
          resolution: "Large",
          tools: [...state.selectedTools],
          count: 1,
        },
        naiOptions: {
          ...state.naiOptions,
          width: targetW,
          height: targetH,
          referenceMode: "img2img",
          img2imgStrength: 0.35,
          img2imgNoise: 0.05,
        },
        referenceImages: [refObj],
        routing: routingInfo.payload,
      });
    } else {
      // Google Gemini, OpenAI, or associated Custom Endpoint: Prompt-driven Reference Upscale
      const refObj = await loadActiveItemAsReferenceObject(activeItem);
      const targetRatio =
        activeItem.aspectRatio && modelCap.aspectRatios.includes(activeItem.aspectRatio)
          ? activeItem.aspectRatio
          : state.aspectRatio;
      const upscalePrompt = `Upscale and reconstruct the attached reference image to crisp ${optionVal} high-definition resolution. Faithfully preserve the exact original composition, subject identity, colors, lighting, proportions, and any typography while refining optical micro-details, clean edges, and natural surface textures without adding or removing scene elements.`;

      response = await generateImages({
        sessionId: state.sessionId,
        provider: state.provider,
        model: modelCap.id,
        prompt: upscalePrompt,
        category: activeItem.category || null,
        settings: {
          aspectRatioEnabled: Boolean(targetRatio),
          aspectRatio: targetRatio,
          resolutionEnabled: true,
          resolution: optionVal,
          thinkingEnabled: Boolean(modelCap.thinking?.supported && state.thinkingEnabled),
          thinkingLevel: modelCap.thinking?.supported ? state.thinkingLevel : null,
          tools: state.selectedTools.filter((t) => t !== "svg_vector"),
          count: 1,
        },
        referenceImages: [refObj],
        routing: routingInfo.payload,
      });
    }

    const newItems = Array.isArray(response?.items) ? response.items : [];
    lastRouteMetaElapsedMs = response?.routeMeta?.elapsedMs || null;
    if (response?.serverStats) state.serverStats = { ...state.serverStats, ...response.serverStats };
    if (response?.usageSummary) state.quota.usageSummary = response.usageSummary;

    if (newItems.length > 0) {
      const newIds = new Set(newItems.map((it) => it.id));
      state.history = [...newItems, ...state.history.filter((it) => it && !newIds.has(it.id))];
      state.activeItemId = newItems[0].id;
      state.activeBatchId = response.batchId || newItems[0].batchId || null;
      state.zoom = "fit";
    }

    renderSessionDownloadControls();
    renderHistorySection();
    renderPreviewStage();
    renderServerStatsSection();
    renderQuotaCards();
    renderHeaderQuotaAndAnlas();
    showToast(
      modelCap.provider === "novelai"
        ? `Completed NovelAI ${optionVal === "nai-4x" ? "4× Neural Upscale" : "1.5× Enhance"}.`
        : `Upscaled frame to ${optionVal} via ${modelCap.name}.`,
      { tone: "info" }
    );
  } catch (err) {
    showPreviewError(err);
  } finally {
    setGeneratingUiState(false);
  }
}

async function executeNovelAiDirectorTool(toolId) {
  if (state.isGenerating) return;
  const activeItem = getActiveHistoryItem();
  if (!activeItem) {
    showToast("Generate or select a frame on the stage before running Director Tools.", {
      tone: "warning",
    });
    return;
  }

  const routingInfo = resolveEffectiveRouting("novelai");
  hidePreviewError();
  setVisible(dom.naiDirectorOptionsBar, false);
  setGeneratingUiState(true);

  try {
    const res = await runNovelAiDirectorTool({
      sessionId: state.sessionId,
      sourceItemId: activeItem.id,
      model: state.model,
      tool: toolId,
      emotion: dom.naiDirectorEmotionSelect?.value || "happy",
      defry: Number(dom.naiDirectorDefrySelect?.value) || 0,
      toolPrompt: dom.naiDirectorPromptInput?.value.trim() || "",
      category: activeItem.category || null,
      routing: routingInfo.payload,
    });

    const newItems = Array.isArray(res?.items) ? res.items : [];
    lastRouteMetaElapsedMs = res?.routeMeta?.elapsedMs || null;
    if (res?.serverStats) state.serverStats = { ...state.serverStats, ...res.serverStats };
    if (res?.usageSummary) state.quota.usageSummary = res.usageSummary;

    if (newItems.length > 0) {
      const newIds = new Set(newItems.map((it) => it.id));
      state.history = [...newItems, ...state.history.filter((it) => it && !newIds.has(it.id))];
      state.activeItemId = newItems[0].id;
      state.activeBatchId = res.batchId || newItems[0].batchId || null;
      state.zoom = "fit";
      if (toolId === "bg-removal") state.checkerboard = true;
    }

    renderSessionDownloadControls();
    renderHistorySection();
    renderPreviewStage();
    renderServerStatsSection();
    renderQuotaCards();
    renderHeaderQuotaAndAnlas();
    showToast(`Applied NovelAI Director Tool (${toolId}).`, { tone: "info" });
  } catch (err) {
    showPreviewError(err);
  } finally {
    setGeneratingUiState(false);
  }
}

// ─── Reference Image Ingestion (Browse, Drag & Drop, Paste, Use-as-Ref) ────

async function ingestReferenceFiles(fileList, sourceLabel = "upload") {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const modelCap = getModelCapabilities(state.model, state.provider);
  const maxRef = Number(modelCap.maxReferenceImages) || 0;

  if (maxRef === 0) {
    showToast(
      `${modelCap.name} is text-to-image only and does not accept reference images.`,
      { tone: "warning" }
    );
    return;
  }

  let remainingSlots = maxRef - state.referenceImages.length;
  if (remainingSlots <= 0) {
    showToast(
      `Maximum ${maxRef} reference images already attached for ${modelCap.name}.`,
      { tone: "warning" }
    );
    return;
  }

  let addedCount = 0;
  const skippedReasons = [];

  for (const file of files) {
    if (remainingSlots <= 0) {
      skippedReasons.push(`"${file.name}" (exceeds ${maxRef}-image limit)`);
      continue;
    }

    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_REF_MIMES.has(mime)) {
      skippedReasons.push(`"${file.name || "file"}" (use PNG, JPEG, or WebP)`);
      continue;
    }

    if (file.size > MAX_REF_FILE_BYTES) {
      skippedReasons.push(`"${file.name}" (exceeds 15 MB limit)`);
      continue;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file);
      state.referenceImages.push({
        id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name:
          file.name ||
          `${sourceLabel}-${state.referenceImages.length + 1}.${
            mime.split("/")[1] || "png"
          }`,
        mimeType: mime,
        dataUrl,
        sizeBytes: file.size,
      });
      remainingSlots -= 1;
      addedCount += 1;
    } catch {
      skippedReasons.push(`"${file.name}" (read error)`);
    }
  }

  if (addedCount > 0) {
    renderReferenceControls(modelCap);
    if (sourceLabel === "clipboard") {
      showToast(
        `Attached ${addedCount} clipboard ${
          addedCount === 1 ? "image" : "images"
        } as reference.`,
        { tone: "info" }
      );
    }
  }

  if (skippedReasons.length > 0) {
    showToast(`Skipped: ${skippedReasons.slice(0, 2).join(", ")}`, {
      tone: "warning",
    });
  }
}

async function handleUseActivePreviewAsReference() {
  const activeItem = getActiveHistoryItem();
  if (!activeItem) return;

  const modelCap = getModelCapabilities(state.model, state.provider);
  const maxRef = Number(modelCap.maxReferenceImages) || 0;
  if (maxRef === 0) {
    showToast(
      `${modelCap.name} does not support reference images. Switch to a Gemini or GPT-Image model first.`,
      { tone: "warning" }
    );
    return;
  }

  if (state.referenceImages.length >= maxRef) {
    showToast(
      `Reference limit reached (${maxRef} max). Remove an attached image first.`,
      { tone: "warning" }
    );
    return;
  }

  if (dom.useAsRefBtn) {
    dom.useAsRefBtn.disabled = true;
  }

  try {
    const res = await fetch(activeItem.imageUrl);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const rawMime = (blob.type || activeItem.mimeType || "image/png").toLowerCase();

    let dataUrl;
    let mimeType = rawMime;
    let sizeBytes = blob.size;
    let filename = activeItem.filename || `${activeItem.id}.png`;

    if (rawMime === "image/svg+xml") {
      const rasterized = await rasterizeSvgBlobToPngDataUrl(blob);
      dataUrl = rasterized.dataUrl;
      mimeType = rasterized.mimeType;
      sizeBytes = rasterized.sizeBytes;
      filename = filename.replace(/\.svg$/i, ".png");
    } else if (ALLOWED_REF_MIMES.has(rawMime)) {
      dataUrl = await blobToDataUrl(blob);
    } else {
      // Normalize GIF or other formats to PNG via offscreen canvas
      const rasterized = await rasterizeSvgBlobToPngDataUrl(blob);
      dataUrl = rasterized.dataUrl;
      mimeType = "image/png";
      sizeBytes = rasterized.sizeBytes;
    }

    state.referenceImages.push({
      id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: filename,
      mimeType,
      dataUrl,
      sizeBytes,
    });

    renderReferenceControls(modelCap);
    showToast("Promoted preview image to Reference Images.", { tone: "info" });
  } catch {
    showToast("Unable to load preview image into Reference Images.", {
      tone: "error",
    });
  } finally {
    updatePreviewActionButtons();
  }
}

// ─── Preview Stage, Zoom, Metadata, Notes & Grounding ───────────────────────

function applyPreviewZoom() {
  const img = dom.previewImage;
  const viewport = dom.previewViewport;
  const activeItem = getActiveHistoryItem();

  if (dom.zoomResetBtn) {
    dom.zoomResetBtn.textContent =
      state.zoom === "fit" ? "Fit" : `${state.zoom}%`;
  }

  const hasImage = Boolean(activeItem);
  if (dom.zoomOutBtn) {
    dom.zoomOutBtn.disabled =
      !hasImage || (typeof state.zoom === "number" && state.zoom <= 50);
  }
  if (dom.zoomInBtn) {
    dom.zoomInBtn.disabled =
      !hasImage || (typeof state.zoom === "number" && state.zoom >= 300);
  }
  if (dom.zoomResetBtn) {
    dom.zoomResetBtn.disabled = !hasImage;
  }

  if (!img || !viewport) return;

  if (!hasImage || state.zoom === "fit") {
    viewport.dataset.zoom = "fit";
    viewport.classList.add("is-fit");
    viewport.classList.remove("is-zoomed");
    img.style.width = "";
    img.style.height = "";
    img.style.maxWidth = "";
    img.style.maxHeight = "";
    return;
  }

  const zoomPct = Number(state.zoom) || 100;
  viewport.dataset.zoom = String(zoomPct);
  viewport.classList.remove("is-fit");
  viewport.classList.add("is-zoomed");

  const nw = img.naturalWidth || 1024;
  const nh = img.naturalHeight || 1024;
  const vw = Math.max(200, viewport.clientWidth - 32);
  const vh = Math.max(200, viewport.clientHeight - 32);
  const fitScale = Math.min(1, vw / nw, vh / nh);
  const fitWidth = Math.max(160, nw * fitScale);
  const targetWidth = Math.round((fitWidth * zoomPct) / 100);

  img.style.maxWidth = "none";
  img.style.maxHeight = "none";
  img.style.width = `${targetWidth}px`;
  img.style.height = "auto";
}

function stepZoom(direction) {
  if (!getActiveHistoryItem()) return;
  if (state.zoom === "fit") {
    state.zoom = direction > 0 ? 125 : 75;
  } else {
    const current = Number(state.zoom) || 100;
    if (direction > 0) {
      const next = ZOOM_STEPS.find((z) => z > current);
      state.zoom = next ?? 300;
    } else {
      const prev = [...ZOOM_STEPS].reverse().find((z) => z < current);
      state.zoom = prev ?? 50;
    }
  }
  applyPreviewZoom();
}

function renderCheckerboardState() {
  if (dom.previewStage) {
    dom.previewStage.classList.toggle(
      "is-checkerboard",
      Boolean(state.checkerboard)
    );
  }
  if (dom.toggleCheckerboardBtn) {
    dom.toggleCheckerboardBtn.classList.toggle(
      "is-active",
      Boolean(state.checkerboard)
    );
    dom.toggleCheckerboardBtn.setAttribute(
      "aria-pressed",
      String(Boolean(state.checkerboard))
    );
  }
}

function updatePreviewActionButtons() {
  const activeItem = getActiveHistoryItem();
  const hasImage = Boolean(activeItem);
  const modelCap = getModelCapabilities(state.model, state.provider);
  const supportsRefs = (Number(modelCap.maxReferenceImages) || 0) > 0;

  if (dom.downloadCurrentBtn) {
    dom.downloadCurrentBtn.disabled = !hasImage;
  }

  if (dom.useAsRefBtn) {
    const canPromote = hasImage && supportsRefs && !state.isGenerating;
    dom.useAsRefBtn.disabled = !canPromote;
    if (!hasImage) {
      dom.useAsRefBtn.title = "Generate or select an image first.";
    } else if (!supportsRefs) {
      dom.useAsRefBtn.title = `${modelCap.name} is text-to-image only (0 reference images).`;
    } else {
      dom.useAsRefBtn.title =
        "Add current preview image to Reference Images for editing.";
    }
  }

  renderUpscaleControls(modelCap);
}

function renderPreviewBatchStrip(activeItem) {
  const strip = dom.previewBatchStrip;
  if (!strip) return;

  if (!activeItem || !activeItem.batchId) {
    strip.innerHTML = "";
    setVisible(strip, false);
    return;
  }

  const batchItems = getBatchHistoryItems(activeItem.batchId);
  if (batchItems.length <= 1) {
    strip.innerHTML = "";
    setVisible(strip, false);
    return;
  }

  setVisible(strip, true);
  strip.innerHTML = batchItems
    .map((item, idx) => {
      const isCurrent = item.id === activeItem.id;
      return `<button type="button" class="batch-thumb batch-item${
        isCurrent ? " is-active" : ""
      }" data-batch-item-id="${escapeHtml(
        item.id
      )}" data-active="${isCurrent}" aria-pressed="${isCurrent}" aria-label="View frame ${
        idx + 1
      } of ${batchItems.length}">
        <img class="batch-thumb-img" src="${escapeHtml(
          item.imageUrl
        )}" alt="" width="56" height="56" loading="lazy">
        <span class="batch-thumb-index mono">${idx + 1}/${
        batchItems.length
      }</span>
      </button>`;
    })
    .join("");
}

function renderPreviewMetaBar(activeItem) {
  const bar = dom.previewMetaBar;
  if (!bar) return;

  setVisible(bar, true);
  if (!activeItem) {
    bar.innerHTML = `<span class="meta-placeholder">No active exposure selected</span>`;
    return;
  }
  const modelCap = getModelCapabilities(activeItem.model);
  const modelLabel = modelCap?.name || activeItem.model;
  const segments = [];

  segments.push(
    `<span class="meta-pill provider-pill is-${escapeHtml(
      activeItem.provider
    )}" data-provider="${escapeHtml(activeItem.provider)}">${escapeHtml(
      modelLabel
    )}</span>`
  );

  const dimsText = formatDimensionsLabel(activeItem.dimensions);
  if (dimsText && activeItem.resolution) {
    segments.push(
      `<span class="meta-pill mono">${escapeHtml(dimsText)} · ${escapeHtml(
        activeItem.resolution
      )}</span>`
    );
  } else if (dimsText) {
    segments.push(`<span class="meta-pill mono">${escapeHtml(dimsText)}</span>`);
  } else if (activeItem.resolution) {
    segments.push(
      `<span class="meta-pill mono">${escapeHtml(activeItem.resolution)}</span>`
    );
  }

  if (activeItem.aspectRatio) {
    segments.push(
      `<span class="meta-pill mono">${escapeHtml(activeItem.aspectRatio)}</span>`
    );
  }

  if (activeItem.thinkingLevel) {
    const paramLabel =
      modelCap?.thinking?.paramName === "complexity" ? "complexity" : "thinking";
    segments.push(
      `<span class="meta-pill mono">${escapeHtml(paramLabel)}: ${escapeHtml(
        activeItem.thinkingLevel
      )}</span>`
    );
  }

  if (Array.isArray(activeItem.tools) && activeItem.tools.length > 0) {
    segments.push(
      `<span class="meta-pill mono">tools: ${escapeHtml(
        activeItem.tools.join(", ")
      )}</span>`
    );
  }

  if (activeItem.transport) {
    segments.push(
      `<span class="meta-pill mono">${escapeHtml(activeItem.transport)}</span>`
    );
  }

  if (lastRouteMetaElapsedMs && state.activeBatchId === activeItem.batchId) {
    segments.push(
      `<span class="meta-pill mono">${(lastRouteMetaElapsedMs / 1000).toFixed(
        1
      )}s</span>`
    );
  }

  const ts = formatTimestamp(activeItem.createdAt);
  if (ts) {
    segments.push(`<span class="meta-pill meta-time mono">${escapeHtml(ts)}</span>`);
  }

  bar.innerHTML = segments.join("");
}

function renderPreviewNotesPanel(activeItem) {
  const panel = dom.previewNotesPanel;
  if (!panel) return;

  if (!activeItem) {
    panel.innerHTML = "";
    setVisible(panel, false);
    return;
  }

  const revisedPrompt =
    typeof activeItem.revisedPrompt === "string"
      ? activeItem.revisedPrompt.trim()
      : "";
  const notesText =
    typeof activeItem.notesText === "string"
      ? activeItem.notesText.trim()
      : "";
  const links = Array.isArray(activeItem.groundingLinks)
    ? activeItem.groundingLinks.filter(
        (lnk) =>
          lnk &&
          typeof (lnk.url || lnk.uri) === "string" &&
          /^https?:\/\//i.test(lnk.url || lnk.uri)
      )
    : [];
  const groundingFragment = sanitizeGroundingHtml(activeItem.groundingHtml);
  const hasGroundingHtml = Boolean(
    groundingFragment && groundingFragment.childNodes.length > 0
  );

  if (!revisedPrompt && !notesText && links.length === 0 && !hasGroundingHtml) {
    panel.innerHTML = "";
    setVisible(panel, false);
    return;
  }

  panel.innerHTML = "";
  setVisible(panel, true);

  if (revisedPrompt) {
    const block = document.createElement("div");
    block.className = "notes-block";
    const header = document.createElement("div");
    header.className = "notes-block-header";
    const label = document.createElement("span");
    label.className = "notes-label mono";
    label.textContent = "Revised Prompt";
    header.appendChild(label);

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "btn-ghost btn-xs";
    applyBtn.textContent = "Use in Composer";
    applyBtn.addEventListener("click", () => {
      setComposerPrompt(revisedPrompt);
      dom.promptInput?.focus();
      showToast("Copied revised prompt to composer.", { tone: "info" });
    });
    header.appendChild(applyBtn);

    const body = document.createElement("p");
    body.className = "notes-text";
    body.textContent = revisedPrompt;

    block.appendChild(header);
    block.appendChild(body);
    panel.appendChild(block);
  }

  if (notesText) {
    const block = document.createElement("div");
    block.className = "notes-block";
    const label = document.createElement("span");
    label.className = "notes-label mono";
    label.textContent = "Model Notes";
    const body = document.createElement("p");
    body.className = "notes-text";
    body.textContent = notesText;
    block.appendChild(label);
    block.appendChild(body);
    panel.appendChild(block);
  }

  if (links.length > 0 || hasGroundingHtml) {
    const block = document.createElement("div");
    block.className = "notes-block grounding-block";

    const label = document.createElement("span");
    label.className = "notes-label mono";
    label.textContent = "Google Search Grounding";
    block.appendChild(label);

    if (links.length > 0) {
      const list = document.createElement("div");
      list.className = "grounding-links";
      for (const lnk of links) {
        const href = lnk.url || lnk.uri;
        const a = document.createElement("a");
        a.className = "grounding-link-chip";
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = lnk.title || href;
        list.appendChild(a);
      }
      block.appendChild(list);
    }

    if (hasGroundingHtml) {
      const htmlBox = document.createElement("div");
      htmlBox.className = "grounding-rendered-content";
      htmlBox.appendChild(groundingFragment);
      block.appendChild(htmlBox);
    }

    panel.appendChild(block);
  }
}

function renderPreviewStage() {
  const activeItem = getActiveHistoryItem();
  const hasActiveImage = Boolean(activeItem);

  renderCheckerboardState();

  setVisible(dom.previewEmpty, !hasActiveImage && !state.isGenerating);
  setVisible(dom.previewViewport, hasActiveImage);

  if (dom.previewImage) {
    if (hasActiveImage) {
      const currentAttr = dom.previewImage.getAttribute("src");
      if (currentAttr !== activeItem.imageUrl) {
        dom.previewImage.src = activeItem.imageUrl;
      }
      dom.previewImage.alt = activeItem.prompt || "Generated studio image";
      setVisible(dom.previewImage, true);
    } else {
      dom.previewImage.src =
        "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
      dom.previewImage.alt = "";
      setVisible(dom.previewImage, false);
    }
  }

  applyPreviewZoom();
  updatePreviewActionButtons();
  renderPreviewBatchStrip(activeItem);
  renderPreviewMetaBar(activeItem);
  renderPreviewNotesPanel(activeItem);
}

function selectPreviewItem(itemId, { closeMobileDrawer = false } = {}) {
  const item = state.history.find((it) => it.id === itemId);
  if (!item) return;

  const changedItem = state.activeItemId !== item.id;
  state.activeItemId = item.id;
  state.activeBatchId = item.batchId || null;

  if (changedItem) {
    state.zoom = "fit";
    if (Array.isArray(item.tools) && item.tools.includes("transparent_bg")) {
      state.checkerboard = true;
    }
  }

  renderPreviewStage();
  renderHistoryActiveHighlight();

  if (closeMobileDrawer && window.innerWidth < 1120) {
    closeHistoryDrawer();
  }
}

function cycleBatchItem(delta) {
  const activeItem = getActiveHistoryItem();
  if (!activeItem || !activeItem.batchId) return;
  const batchItems = getBatchHistoryItems(activeItem.batchId);
  if (batchItems.length <= 1) return;

  const idx = batchItems.findIndex((it) => it.id === activeItem.id);
  if (idx === -1) return;
  const nextIdx = (idx + delta + batchItems.length) % batchItems.length;
  selectPreviewItem(batchItems[nextIdx].id);
}

function downloadCurrentPreviewImage() {
  const activeItem = getActiveHistoryItem();
  if (!activeItem) return;

  const batchItems = activeItem.batchId
    ? getBatchHistoryItems(activeItem.batchId)
    : [activeItem];
  const idxInBatch = Math.max(
    1,
    batchItems.findIndex((it) => it.id === activeItem.id) + 1
  );

  const downloadName = formatDownloadFilename(activeItem, {
    enabled: Boolean(state.organization.namingEnabled),
    template: state.organization.namingTemplate || DEFAULT_NAMING_TEMPLATE,
    index: idxInBatch,
  });

  const anchor = document.createElement("a");
  anchor.href = activeItem.imageUrl;
  anchor.download = downloadName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

// ─── Preview Error Banner ───────────────────────────────────────────────────

function hidePreviewError() {
  setVisible(dom.previewError, false);
  if (dom.previewError) {
    const extraBtn = dom.previewError.querySelector("[data-error-settings-btn]");
    if (extraBtn) extraBtn.remove();
  }
}

function showPreviewError(err) {
  if (!dom.previewError) {
    showToast(err.message || "Generation failed.", { tone: "error" });
    return;
  }

  const code = err?.code || "unknown_error";
  const titleMap = {
    missing_token: "API Key Required",
    auth_error: "Authentication Rejected",
    moderation_blocked: "Blocked by Provider Safety Policy",
    rate_limited: "Rate Limit or Quota Reached",
    validation_error: "Invalid Generation Configuration",
    upstream_error: "Upstream Provider Error",
    network_error: "Studio Server Unreachable",
  };

  dom.previewError.dataset.code = code;
  dom.previewError.dataset.tone =
    code === "moderation_blocked" || code === "missing_token"
      ? "warning"
      : "danger";

  if (dom.previewErrorTitle) {
    dom.previewErrorTitle.textContent = titleMap[code] || "Generation Failed";
  }
  if (dom.previewErrorMsg) {
    dom.previewErrorMsg.textContent =
      err?.message || "An unexpected error occurred during image generation.";
  }
  if (dom.previewErrorHint) {
    const hintText = err?.hint || "";
    dom.previewErrorHint.textContent = hintText;
    setVisible(dom.previewErrorHint, Boolean(hintText));
  }

  const oldAction = dom.previewError.querySelector("[data-error-settings-btn]");
  if (oldAction) oldAction.remove();

  if (code === "missing_token" || code === "auth_error") {
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.dataset.errorSettingsBtn = "true";
    actionBtn.className = "btn-secondary btn-xs error-settings-action";
    actionBtn.textContent = "Configure API Key in Settings";
    actionBtn.addEventListener("click", () => {
      openSettingsModal({ focusTokenForProvider: state.provider });
    });
    if (dom.previewErrorHint && dom.previewErrorHint.parentElement) {
      dom.previewErrorHint.parentElement.appendChild(actionBtn);
    } else {
      dom.previewError.appendChild(actionBtn);
    }
  }

  setVisible(dom.previewError, true);
}

// ─── Generation Flow (POST /api/generate) ───────────────────────────────────

function setGeneratingUiState(isGenerating) {
  state.isGenerating = isGenerating;

  if (dom.generateBtn) {
    dom.generateBtn.disabled = isGenerating;
    dom.generateBtn.classList.toggle("is-loading", isGenerating);
    dom.generateBtn.setAttribute("aria-busy", String(isGenerating));
    if (generateBtnLabelNode) {
      generateBtnLabelNode.textContent = isGenerating
        ? "Generating…"
        : generateBtnDefaultLabel;
    }
  }

  if (isGenerating) {
    const modelCap = getModelCapabilities(state.model, state.provider);
    const routingInfo = resolveEffectiveRouting(state.provider);
    const transport =
      state.provider === "openai"
        ? state.routing.openaiTransport
        : state.routing.geminiTransport;

    if (dom.previewLoadingMeta) {
      dom.previewLoadingMeta.textContent = `${modelCap.name} · ${
        routingInfo.modeLabel
      } · ${transport}${state.count > 1 ? ` (${state.count} frames)` : ""}`;
    }
    if (dom.previewElapsed) {
      dom.previewElapsed.textContent = "0.0s";
    }
    setVisible(dom.previewEmpty, false);
    setVisible(dom.previewLoading, true);

    generationStartedAt = performance.now();
    if (elapsedTimerId) window.clearInterval(elapsedTimerId);
    elapsedTimerId = window.setInterval(() => {
      if (dom.previewElapsed) {
        const secs = (performance.now() - generationStartedAt) / 1000;
        dom.previewElapsed.textContent = `${secs.toFixed(1)}s`;
      }
    }, 100);
  } else {
    if (elapsedTimerId) {
      window.clearInterval(elapsedTimerId);
      elapsedTimerId = null;
    }
    setVisible(dom.previewLoading, false);
    setVisible(
      dom.previewEmpty,
      !getActiveHistoryItem()
    );
  }

  updatePreviewActionButtons();
}

async function handleGenerateSubmit(event) {
  if (event) event.preventDefault();
  if (state.isGenerating) return;

  if (dom.promptInput) {
    state.prompt = dom.promptInput.value;
  }
  const prompt = state.prompt.trim();
  if (!prompt) {
    showToast("Enter a prompt describing the image to generate.", {
      tone: "warning",
    });
    dom.promptInput?.focus();
    return;
  }

  const modelCap = getModelCapabilities(state.model, state.provider);
  const routingInfo = resolveEffectiveRouting(state.provider);

  if (routingInfo.effectiveMode === "custom" && !routingInfo.hasCustomUrl) {
    showPreviewError(
      new ApiError({
        code: "validation_error",
        message:
          "Custom Endpoint routing is selected, but no Custom Endpoint URL is configured.",
        hint: "Open Settings to enter a valid http(s):// gateway URL or switch back to Automatic Direct mode.",
      })
    );
    showToast("Custom Endpoint URL required in Settings.", {
      tone: "warning",
      actionLabel: "Open Settings",
      onAction: () => openSettingsModal(),
    });
    return;
  }

  hidePreviewError();
  setGeneratingUiState(true);

  const maxRef = Number(modelCap.maxReferenceImages) || 0;
  const referenceImages =
    maxRef > 0
      ? state.referenceImages.slice(0, maxRef).map((ref) => ({
          name: ref.name,
          mimeType: ref.mimeType,
          dataUrl: ref.dataUrl,
        }))
      : [];

  const activeCat =
    state.organization.dateMarkingEnabled && state.organization.activeCategory
      ? state.organization.activeCategory
      : null;

  const payload = {
    sessionId: state.sessionId,
    provider: state.provider,
    model: modelCap.id,
    prompt,
    category: activeCat,
    settings: {
      aspectRatioEnabled: Boolean(state.aspectRatioEnabled),
      aspectRatio: state.aspectRatio,
      resolutionEnabled: Boolean(
        modelCap.resolutions.length > 0 && state.resolutionEnabled
      ),
      resolution: modelCap.resolutions.length > 0 ? state.resolution : null,
      thinkingEnabled: Boolean(
        modelCap.thinking?.supported && state.thinkingEnabled
      ),
      thinkingLevel: modelCap.thinking?.supported ? state.thinkingLevel : null,
      tools: [...state.selectedTools],
      count: state.count,
    },
    naiOptions:
      state.provider === "novelai"
        ? {
            negativePrompt: state.naiOptions.negativePrompt,
            ucPreset: state.naiOptions.ucPreset,
            steps: state.naiOptions.steps,
            scale: state.naiOptions.scale,
            cfgRescale: state.naiOptions.cfgRescale,
            seed:
              state.naiOptions.seed !== "" &&
              state.naiOptions.seed !== null &&
              Number.isInteger(Number(state.naiOptions.seed)) &&
              Number(state.naiOptions.seed) > 0
                ? Number(state.naiOptions.seed)
                : undefined,
            sampler: state.naiOptions.sampler,
            noiseSchedule: state.naiOptions.noiseSchedule,
            referenceMode: state.naiOptions.referenceMode,
            preciseRefType: state.naiOptions.preciseRefType,
            preciseStrength: state.naiOptions.preciseStrength,
            preciseFidelity: state.naiOptions.preciseFidelity,
            preferSameOutfit: state.naiOptions.preferSameOutfit,
            vibeStrength: state.naiOptions.vibeStrength,
            vibeInfoExtracted: state.naiOptions.vibeInfoExtracted,
            img2imgStrength: state.naiOptions.img2imgStrength,
            img2imgNoise: state.naiOptions.img2imgNoise,
            useCoords: state.naiOptions.useCoords,
            characters: state.naiOptions.characters,
          }
        : undefined,
    referenceImages,
    routing: routingInfo.payload,
  };
  try {
    const response = await generateImages(payload);
    const newItems = Array.isArray(response?.items) ? response.items : [];
    lastRouteMetaElapsedMs = response?.routeMeta?.elapsedMs || null;

    if (response?.serverStats) {
      state.serverStats = {
        ...state.serverStats,
        ...response.serverStats,
      };
    }
    if (response?.usageSummary) {
      state.quota.usageSummary = response.usageSummary;
    }
    if (response?.telemetry) {
      state.quota.latestTelemetry[state.provider] = response.telemetry;
    }

    if (newItems.length > 0) {
      const newIds = new Set(newItems.map((it) => it.id));
      state.history = [
        ...newItems,
        ...state.history.filter((it) => it && !newIds.has(it.id)),
      ];

      const first = newItems[0];
      state.activeItemId = first.id;
      state.activeBatchId = response.batchId || first.batchId || null;
      state.zoom = "fit";

      if (
        Array.isArray(first.tools) &&
        first.tools.includes("transparent_bg")
      ) {
        state.checkerboard = true;
      }
    }

    renderSessionDownloadControls();
    renderHistorySection();
    renderPreviewStage();
    renderServerStatsSection();
    renderQuotaCards();
    renderHeaderQuotaAndAnlas();
    if (Array.isArray(response?.warnings)) {
      for (const warn of response.warnings) {
        if (warn) showToast(String(warn), { tone: "warning" });
      }
    }
  } catch (err) {
    showPreviewError(err);
    renderRouteStatusPill();
    if (err?.code === "missing_token") {
      showToast(err.message || "API token required.", {
        tone: "warning",
        actionLabel: "Open Settings",
        onAction: () =>
          openSettingsModal({ focusTokenForProvider: state.provider }),
      });
    }
  } finally {
    setGeneratingUiState(false);
  }
}

// ─── Prompt Composer Helpers ────────────────────────────────────────────────

function updatePromptCharCount() {
  if (!dom.promptCharCount || !dom.promptInput) return;
  const len = dom.promptInput.value.length;
  dom.promptCharCount.textContent = `${len.toLocaleString()} / ${PROMPT_MAX_CHARS.toLocaleString()}`;
  dom.promptCharCount.classList.toggle("is-near-limit", len >= 30_000);
}

function setComposerPrompt(text) {
  state.prompt = String(text ?? "");
  if (dom.promptInput) {
    dom.promptInput.value = state.prompt;
  }
  updatePromptCharCount();
}

// ─── Persistent History Section ─────────────────────────────────────────────

function updateHistoryEmptyMessage(filteredCount) {
  const emptyEl = dom.historyEmpty;
  if (!emptyEl) return;

  if (filteredCount > 0) {
    setVisible(emptyEl, false);
    return;
  }

  setVisible(emptyEl, true);

  let title = "No images generated yet";
  let subtitle =
    "Enter a prompt and generate your first frame to persist it here.";

  if (!state.historyLoaded) {
    title = "Loading studio history…";
    subtitle = "Fetching persisted archive from local storage.";
  } else if (state.history.length > 0) {
    const query = state.historySearch.trim();
    if (query) {
      title = "No matches for current filter";
      subtitle = `No persisted images match "${query}".`;
    } else if (state.historyFilter === "session") {
      title = "No images generated in this session yet";
      subtitle =
        "Switch to All History to browse images persisted from earlier sessions.";
    }
  }

  const existingHeading = emptyEl.querySelector(
    "[data-empty-title], .empty-title, h3, h4, strong"
  );
  const existingSub = emptyEl.querySelector(
    "[data-empty-subtitle], .empty-subtitle, .empty-desc, p"
  );

  if (existingHeading && existingSub && existingHeading !== existingSub) {
    existingHeading.textContent = title;
    existingSub.textContent = subtitle;
  } else {
    const preservedSvg = emptyEl.querySelector("svg");
    const svgHtml = preservedSvg ? preservedSvg.outerHTML : "";
    emptyEl.innerHTML = `${svgHtml}<strong class="empty-title">${escapeHtml(
      title
    )}</strong><p class="empty-subtitle">${escapeHtml(subtitle)}</p>`;
  }
}

function renderHistoryActiveHighlight() {
  if (!dom.historyList) return;
  const cards = dom.historyList.querySelectorAll("[data-history-id]");
  for (const card of cards) {
    if (!card.classList.contains("history-card")) continue;
    const isActive = card.dataset.historyId === state.activeItemId;
    card.classList.toggle("is-active", isActive);
  }
}

function populateCategorySelectOptions(selectEl, selectedValue = "") {
  if (!selectEl) return;
  const categories = getAllAvailableCategories();
  const optionsHtml = [
    `<option value="">Date only (No category)</option>`,
    ...categories.map((cat) => {
      const isSel = cat.toLowerCase() === String(selectedValue || "").toLowerCase();
      return `<option value="${escapeHtml(cat)}"${isSel ? " selected" : ""}>${escapeHtml(
        cat
      )}</option>`;
    }),
  ].join("");
  selectEl.innerHTML = optionsHtml;
}

function renderArchiveOrganizationControls() {
  const { dateMarkingEnabled, groupingMode, activeCategory } = state.organization;

  if (dom.archiveToggleMarking) {
    dom.archiveToggleMarking.checked = Boolean(dateMarkingEnabled);
  }
  setVisible(dom.archiveGroupingSwitch, Boolean(dateMarkingEnabled));
  setVisible(dom.archiveCategoryToolbar, Boolean(dateMarkingEnabled));

  for (const [btn, mode] of [
    [dom.groupByDateBtn, "date"],
    [dom.groupByCategoryBtn, "category"],
  ]) {
    if (!btn) continue;
    const active = groupingMode === mode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  }

  populateCategorySelectOptions(dom.activeCategorySelect, activeCategory);
  populateCategorySelectOptions(dom.settingsActiveCategorySelect, activeCategory);
}

function buildHistoryCardHtml(item, availableCategories) {
  const modelCap = getModelCapabilities(item.model);
  const modelLabel = modelCap?.name || item.model;
  const isCurrent = item.id === state.activeItemId;
  const isSession = item.sessionId === state.sessionId;
  const metaParts = [
    item.aspectRatio,
    item.resolution || formatDimensionsLabel(item.dimensions),
  ].filter(Boolean);
  const metaPill = metaParts.join(" · ");
  const timeText = formatTimestamp(item.createdAt);
  const dateKey = item.createdAt ? formatDateKey(item.createdAt) : "";
  const showMarkingControls =
    Boolean(state.organization.dateMarkingEnabled) || Boolean(item.category);

  let categorySelectHtml = "";
  if (showMarkingControls) {
    const catSet = [...availableCategories];
    if (
      item.category &&
      !catSet.some((c) => c.toLowerCase() === item.category.toLowerCase())
    ) {
      catSet.push(item.category);
    }
    const opts = [
      `<option value=""${!item.category ? " selected" : ""}>+ Category</option>`,
      ...catSet.map((c) => {
        const sel =
          item.category && c.toLowerCase() === item.category.toLowerCase();
        return `<option value="${escapeHtml(c)}"${sel ? " selected" : ""}>${escapeHtml(
          c
        )}</option>`;
      }),
    ].join("");
    categorySelectHtml = `<select class="history-category-select" data-action="set-category" data-history-id="${escapeHtml(
      item.id
    )}" aria-label="Assign category for image">${opts}</select>`;
  }

  const showDateBadge =
    Boolean(state.organization.dateMarkingEnabled) &&
    state.organization.groupingMode === "category" &&
    Boolean(dateKey);

  return `<article class="history-card history-item${
    isCurrent ? " is-active" : ""
  }" tabindex="0" data-history-id="${escapeHtml(
    item.id
  )}" data-active="${isCurrent}" data-provider="${escapeHtml(
    item.provider
  )}" aria-label="Preview image: ${escapeHtml(item.prompt.slice(0, 90))}">
    <img class="history-card-thumb history-thumb" src="${escapeHtml(
      item.imageUrl
    )}" alt="${escapeHtml(
    item.prompt.slice(0, 80)
  )}" width="72" height="72" loading="lazy">
    <div class="history-card-body">
      <p class="history-card-prompt history-prompt">${escapeHtml(item.prompt)}</p>
      <div class="history-card-meta">
        <span class="badge provider-badge is-${escapeHtml(
          item.provider
        )}" data-provider="${escapeHtml(item.provider)}">${escapeHtml(
    modelLabel
  )}</span>
        ${metaPill ? `<span class="meta-badge">${escapeHtml(metaPill)}</span>` : ""}
        ${isSession ? `<span class="session-badge">This Session</span>` : ""}
        ${
          showDateBadge
            ? `<span class="history-date-badge">${escapeHtml(dateKey)}</span>`
            : ""
        }
        ${categorySelectHtml}
        ${
          timeText
            ? `<time class="history-time" datetime="${escapeHtml(
                item.createdAt || ""
              )}">${escapeHtml(timeText)}</time>`
            : ""
        }
      </div>
    </div>
    <div class="history-card-actions">
      <button type="button" class="history-action-btn" data-action="load-settings" data-history-id="${escapeHtml(
        item.id
      )}" title="Load prompt and model settings into composer">Load</button>
      <button type="button" class="history-delete-btn history-action-btn" data-action="delete-item" data-history-id="${escapeHtml(
        item.id
      )}" aria-label="Delete image from history" title="Delete image">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5h10M6.2 4.5V3.2c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.4 4.5l.6 8.3c0 .6.5 1 1.1 1h3.8c.6 0 1.1-.4 1.1-1l.6-8.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </div>
  </article>`;
}

function renderHistorySection() {
  const totalCount = state.history.length;
  const filtered = getFilteredHistoryItems();
  const availableCategories = getAllAvailableCategories();

  renderArchiveOrganizationControls();

  // Filter buttons active state
  for (const [btn, mode] of [
    [dom.historyFilterAll, "all"],
    [dom.historyFilterSession, "session"],
  ]) {
    if (!btn) continue;
    const isActive = state.historyFilter === mode;
    btn.classList.toggle("is-active", isActive);
    btn.dataset.active = String(isActive);
    if (btn.getAttribute("role") === "tab") {
      btn.setAttribute("aria-selected", String(isActive));
    } else {
      btn.setAttribute("aria-pressed", String(isActive));
    }
  }

  // Truthful count label
  if (dom.historyCountLabel) {
    const isFiltered =
      state.historyFilter === "session" ||
      Boolean(state.historySearch.trim());
    if (!state.historyLoaded) {
      dom.historyCountLabel.textContent = "Loading…";
    } else if (totalCount === 0) {
      dom.historyCountLabel.textContent = "0 images";
    } else if (!isFiltered) {
      dom.historyCountLabel.textContent = `${totalCount} ${
        totalCount === 1 ? "image" : "images"
      }`;
    } else {
      dom.historyCountLabel.textContent = `Showing ${filtered.length} of ${totalCount}`;
    }
  }

  // Delete all triggers disabled when totalCount === 0
  if (dom.historyClearAllBtn) {
    dom.historyClearAllBtn.disabled = totalCount === 0 || isClearingHistory;
  }
  if (dom.settingsDeleteHistoryBtn) {
    dom.settingsDeleteHistoryBtn.disabled = totalCount === 0 || isClearingHistory;
  }

  const listEl = dom.historyList;
  const emptyEl = dom.historyEmpty;
  const emptyInsideList = Boolean(
    listEl && emptyEl && listEl.contains(emptyEl)
  );

  if (emptyInsideList) {
    emptyEl.remove();
  }

  if (listEl) {
    if (filtered.length === 0) {
      listEl.innerHTML = "";
    } else if (!state.organization.dateMarkingEnabled) {
      listEl.innerHTML = filtered
        .map((item) => buildHistoryCardHtml(item, availableCategories))
        .join("");
    } else {
      const mode = state.organization.groupingMode || "date";
      const groupsMap = new Map();

      if (mode === "category") {
        // Seed user's custom categories in order so sections stay predictable
        for (const cat of availableCategories) {
          groupsMap.set(cat.toLowerCase(), {
            key: cat,
            title: cat,
            items: [],
          });
        }
        for (const item of filtered) {
          const cat = item.category ? item.category.trim() : "";
          if (cat) {
            const mapKey = cat.toLowerCase();
            if (!groupsMap.has(mapKey)) {
              groupsMap.set(mapKey, { key: cat, title: cat, items: [] });
            }
            groupsMap.get(mapKey).items.push(item);
          } else {
            if (!groupsMap.has("__uncategorized__")) {
              groupsMap.set("__uncategorized__", {
                key: "uncategorized",
                title: "Uncategorized (Date Only)",
                items: [],
              });
            }
            groupsMap.get("__uncategorized__").items.push(item);
          }
        }
      } else {
        // Default: Group by local calendar Date (YYYY-MM-DD)
        for (const item of filtered) {
          const dateKey = item.createdAt ? formatDateKey(item.createdAt) : "unknown";
          if (!groupsMap.has(dateKey)) {
            groupsMap.set(dateKey, {
              key: dateKey,
              title: formatDateSectionHeading(dateKey),
              items: [],
            });
          }
          groupsMap.get(dateKey).items.push(item);
        }
      }

      const nonEmptyGroups = Array.from(groupsMap.values()).filter(
        (g) => g.items.length > 0
      );
      listEl.innerHTML = nonEmptyGroups
        .map(
          (group) => `<section class="history-group" data-group-key="${escapeHtml(
            group.key
          )}">
            <header class="history-group-header">
              <span class="history-group-title">${escapeHtml(group.title)}</span>
              <span class="history-group-count">${group.items.length}</span>
            </header>
            <div class="history-group-items">
              ${group.items
                .map((it) => buildHistoryCardHtml(it, availableCategories))
                .join("")}
            </div>
          </section>`
        )
        .join("");
    }

    if (emptyInsideList && emptyEl) {
      listEl.appendChild(emptyEl);
    }
  }

  updateHistoryEmptyMessage(filtered.length);
}

async function handleAssignHistoryCategory(itemId, newCategory) {
  if (!itemId) return;
  try {
    const res = await updateHistoryItemCategory(itemId, newCategory);
    const idx = state.history.findIndex((it) => it.id === itemId);
    if (idx >= 0) {
      state.history[idx] = res?.item || {
        ...state.history[idx],
        category: newCategory || null,
      };
    }
    renderHistorySection();
    updateNamingLivePreview();
    showToast(
      newCategory
        ? `Assigned image to "${newCategory}".`
        : "Cleared category from image.",
      { tone: "info" }
    );
  } catch (err) {
    showToast(err.message || "Unable to update image category.", {
      tone: "error",
    });
    renderHistorySection();
  }
}

function handleAddCategoryFromInput(inputEl, { selectAsActive = false } = {}) {
  if (!inputEl) return;
  const raw = inputEl.value.trim();
  if (!raw) {
    inputEl.focus();
    return;
  }
  const { added, category } = addCustomCategory(raw);
  inputEl.value = "";
  if (selectAsActive && category) {
    updateOrganizationPrefs({ activeCategory: category });
  }
  renderHistorySection();
  renderSettingsCategoryTags();
  showToast(
    added
      ? `Added custom category "${category}".`
      : `Category "${category}" already exists.`,
    { tone: added ? "info" : "warning" }
  );
}

function loadHistoryItemSettingsIntoComposer(itemId) {
  const item = state.history.find((it) => it.id === itemId);
  if (!item) return;

  const { modelCap, trimmedRefCount } = selectModel(item.model);
  setComposerPrompt(item.prompt);

  if (item.aspectRatio && modelCap.aspectRatios.includes(item.aspectRatio)) {
    setParameterToggle("aspectRatio", true);
    state.aspectRatio = item.aspectRatio;
  } else {
    setParameterToggle("aspectRatio", false);
  }

  if (modelCap.resolutions.length > 0) {
    if (
      item.resolution &&
      modelCap.resolutions.some((r) => r.id === item.resolution)
    ) {
      setParameterToggle("resolution", true);
      state.resolution = item.resolution;
    } else if (!item.resolution) {
      setParameterToggle("resolution", false);
    }
  }

  if (modelCap.thinking?.supported) {
    if (
      item.thinkingLevel &&
      modelCap.thinking.levels.some((l) => l.id === item.thinkingLevel)
    ) {
      setParameterToggle("thinking", true);
      state.thinkingLevel = item.thinkingLevel;
    } else if (!item.thinkingLevel) {
      setParameterToggle("thinking", false);
    }
  }

  const supportedTools = new Set((modelCap.tools || []).map((t) => t.id));
  state.selectedTools = Array.isArray(item.tools)
    ? item.tools.filter((t) => supportedTools.has(t))
    : [];

  renderAllCapabilityControls();
  if (trimmedRefCount > 0) {
    showToast(
      `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
      { tone: "warning" }
    );
  }
  showToast(`Loaded prompt & ${modelCap.name} settings.`, { tone: "info" });
  dom.promptInput?.focus();
}

async function handleDeleteSingleHistoryItem(itemId, buttonEl) {
  if (!itemId) return;
  const card = buttonEl?.closest("[data-history-id]");
  if (buttonEl) buttonEl.disabled = true;
  if (card) card.classList.add("is-deleting");

  try {
    await deleteHistoryItem(itemId);
    const oldIdx = state.history.findIndex((it) => it.id === itemId);
    state.history = state.history.filter((it) => it.id !== itemId);

    if (state.activeItemId === itemId) {
      const replacement =
        state.history[oldIdx] ||
        state.history[oldIdx - 1] ||
        state.history[0] ||
        null;
      state.activeItemId = replacement ? replacement.id : null;
      state.activeBatchId = replacement ? replacement.batchId : null;
      state.zoom = "fit";
    }

    renderSessionDownloadControls();
    renderHistorySection();
    renderPreviewStage();
    showToast("Deleted image from history.", { tone: "info" });
  } catch (err) {
    if (buttonEl) buttonEl.disabled = false;
    if (card) card.classList.remove("is-deleting");
    showToast(err.message || "Failed to delete history item.", {
      tone: "error",
    });
  }
}

function toggleHistoryConfirmBar(show) {
  setVisible(dom.historyConfirmBar, show);
  if (show) {
    dom.cancelDeleteHistoryBtn?.focus();
  } else {
    dom.historyClearAllBtn?.focus();
  }
}

function toggleSettingsDeleteConfirm(show) {
  setVisible(dom.settingsDeleteConfirm, show);
  if (show) {
    dom.settingsCancelDeleteBtn?.focus();
  } else {
    dom.settingsDeleteHistoryBtn?.focus();
  }
}

async function executeDeleteAllHistory() {
  if (isClearingHistory) return;
  isClearingHistory = true;

  for (const btn of [
    dom.confirmDeleteHistoryBtn,
    dom.cancelDeleteHistoryBtn,
    dom.settingsConfirmDeleteBtn,
    dom.settingsCancelDeleteBtn,
  ]) {
    if (btn) btn.disabled = true;
  }

  try {
    const res = await deleteAllHistory();
    state.history = [];
    state.activeItemId = null;
    state.activeBatchId = null;
    state.zoom = "fit";

    setVisible(dom.historyConfirmBar, false);
    setVisible(dom.settingsDeleteConfirm, false);

    renderSessionDownloadControls();
    renderHistorySection();
    renderPreviewStage();

    const count = res?.deletedCount ?? 0;
    showToast(
      `Cleared all persisted studio history (${count} ${
        count === 1 ? "image" : "images"
      } removed).`,
      { tone: "info" }
    );
  } catch (err) {
    showToast(err.message || "Failed to clear studio history.", {
      tone: "error",
    });
  } finally {
    isClearingHistory = false;
    for (const btn of [
      dom.confirmDeleteHistoryBtn,
      dom.cancelDeleteHistoryBtn,
      dom.settingsConfirmDeleteBtn,
      dom.settingsCancelDeleteBtn,
    ]) {
      if (btn) btn.disabled = false;
    }
    renderHistorySection();
  }
}

// ─── Session .zip Archive Download ──────────────────────────────────────────

async function handleDownloadSessionZip() {
  if (isDownloadingZip) return;
  const sessionItems = getSessionHistoryItems();
  if (sessionItems.length === 0) {
    showToast("No images generated in this session yet.", { tone: "warning" });
    renderSessionDownloadControls();
    return;
  }

  isDownloadingZip = true;
  renderSessionDownloadControls();

  try {
    const { filename } = await triggerSessionZipDownload(state.sessionId, {
      namingEnabled: Boolean(state.organization.namingEnabled),
      namingTemplate: state.organization.namingTemplate || DEFAULT_NAMING_TEMPLATE,
    });
    showToast(`Downloading session archive (${filename}).`, { tone: "info" });
  } catch (err) {
    showToast(err.message || "Unable to download session archive.", {
      tone: "error",
    });
    if (err?.code === "empty_session") {
      // Re-sync history if session items were deleted externally
      try {
        const latest = await fetchHistory();
        state.history = Array.isArray(latest?.items) ? latest.items : [];
        renderHistorySection();
        renderPreviewStage();
      } catch {
        // Ignore secondary sync error
      }
    }
  } finally {
    isDownloadingZip = false;
    renderSessionDownloadControls();
  }
}

// ─── History Drawer / Rail Toggle ───────────────────────────────────────────

function isHistoryDrawerOpen() {
  return Boolean(dom.historyPanel?.classList.contains("is-open"));
}

function toggleHistoryDrawerOrRail() {
  const panel = dom.historyPanel;
  if (!panel) return;

  if (window.innerWidth < 1120) {
    const opening = !panel.classList.contains("is-open");
    if (opening) {
      lastHistoryTriggerEl = document.activeElement;
      panel.classList.add("is-open");
      if (dom.historyDrawerScrim) {
        dom.historyDrawerScrim.style.pointerEvents = "auto";
      }
      dom.toggleHistoryBtn?.setAttribute("aria-expanded", "true");
      dom.closeHistoryBtn?.focus();
    } else {
      closeHistoryDrawer();
    }
  } else {
    const collapsed = panel.classList.toggle("is-collapsed");
    document.body?.classList.toggle("history-collapsed", collapsed);
    dom.toggleHistoryBtn?.setAttribute("aria-expanded", String(!collapsed));
    window.requestAnimationFrame(applyPreviewZoom);
  }
}

function closeHistoryDrawer() {
  if (!dom.historyPanel) return;
  const wasOpen = dom.historyPanel.classList.contains("is-open");
  dom.historyPanel.classList.remove("is-open");
  if (dom.historyDrawerScrim) {
    dom.historyDrawerScrim.style.pointerEvents = "";
  }
  if (window.innerWidth < 1120) {
    dom.toggleHistoryBtn?.setAttribute("aria-expanded", "false");
  }
  if (
    wasOpen &&
    lastHistoryTriggerEl &&
    typeof lastHistoryTriggerEl.focus === "function"
  ) {
    lastHistoryTriggerEl.focus();
    lastHistoryTriggerEl = null;
  }
}

// ─── Settings Modal & Token Visibility ──────────────────────────────────────

function isSettingsModalOpen() {
  const modal = dom.settingsModal;
  if (!modal) return false;
  if (typeof HTMLDialogElement !== "undefined" && modal instanceof HTMLDialogElement) {
    return modal.open;
  }
  return modal.classList.contains("is-open") && !modal.hidden;
}

function getSelectedRoutingModeRadio() {
  for (const [radio, val] of [
    [dom.modeAutoDirect, "direct-auto"],
    [dom.modeDirectGemini, "direct-gemini"],
    [dom.modeDirectOpenai, "direct-openai"],
    [dom.modeDirectNovelai, "direct-novelai"],
    [dom.modeCustom, "custom"],
  ]) {
    if (radio?.checked) return val;
  }
  const checked = dom.settingsForm?.querySelector(
    'input[name="routingMode"]:checked'
  );
  return checked?.value || state.routing.mode;
}

function getSelectedLayoutThemeRadio() {
  for (const [radio, val] of [
    [dom.layoutThemeAdaptive, "adaptive-dock"],
    [dom.layoutThemeWorkbench, "split-workbench"],
    [dom.layoutThemeHud, "canvas-hud"],
  ]) {
    if (radio?.checked) return val;
  }
  return state.layoutTheme || "adaptive-dock";
}

function syncCustomEndpointFieldsVisibility(modeValue) {
  const isCustom = modeValue === "custom";
  if (dom.customEndpointFields) {
    setVisible(dom.customEndpointFields, isCustom);
    dom.customEndpointFields.classList.toggle("is-disabled", !isCustom);
  }
  if (dom.customEndpointUrl) {
    dom.customEndpointUrl.disabled = !isCustom;
  }
  if (dom.customAuthScheme) {
    dom.customAuthScheme.disabled = !isCustom;
  }
}

function resetTokenVisibilityToPassword() {
  for (const [input, btn] of [
    [dom.openaiTokenInput, dom.toggleOpenaiTokenVis],
    [dom.openaiAdminTokenInput, dom.toggleOpenaiAdminTokenVis],
    [dom.geminiTokenInput, dom.toggleGeminiTokenVis],
    [dom.novelaiTokenInput, dom.toggleNovelaiTokenVis],
    [dom.customTokenInput, dom.toggleCustomTokenVis],
  ]) {
    if (input) input.type = "password";
    if (btn) {
      btn.setAttribute("aria-pressed", "false");
      btn.classList.remove("is-active");
      if (!btn.querySelector("svg")) {
        btn.textContent = "Show";
      }
    }
  }
}

function toggleTokenInputVisibility(input, btn) {
  if (!input || !btn) return;
  const makeVisible = input.type === "password";
  input.type = makeVisible ? "text" : "password";
  btn.setAttribute("aria-pressed", String(makeVisible));
  btn.classList.toggle("is-active", makeVisible);
  btn.setAttribute("aria-label", makeVisible ? "Hide token" : "Show token");
  if (!btn.querySelector("svg")) {
    btn.textContent = makeVisible ? "Hide" : "Show";
  }
}

function renderNamingMacroChips() {
  const container = dom.namingMacroChips;
  if (!container || container.childElementCount > 0) return;
  container.innerHTML = NAMING_MACROS.map(
    (m) =>
      `<button type="button" class="macro-chip" data-macro="${escapeHtml(
        m.token
      )}" title="${escapeHtml(m.desc)}">${escapeHtml(m.token)}</button>`
  ).join("");
}

function updateNamingLivePreview() {
  if (!dom.namingLivePreview) return;
  const templateVal =
    dom.namingTemplateInput?.value.trim() ||
    state.organization.namingTemplate ||
    DEFAULT_NAMING_TEMPLATE;
  const sampleItem = getActiveHistoryItem() || {
    id: "img_1797182400_sample",
    createdAt: new Date().toISOString(),
    provider: state.provider || "gemini",
    model: state.model || "gemini-nano-banana-3",
    category: state.organization.activeCategory || "Concept-Art",
    aspectRatio: state.aspectRatio || "16:9",
    resolution: state.resolution || "2K",
    prompt: state.prompt.trim() || "alpine glass pavilion dusk",
    mimeType: "image/png",
    filename: "img_sample.png",
  };
  dom.namingLivePreview.textContent = formatDownloadFilename(sampleItem, {
    enabled: true,
    template: templateVal,
    index: 1,
  });
}

function renderSettingsCategoryTags() {
  const container = dom.settingsCategoryTags;
  if (!container) return;
  const customCats = state.organization.customCategories;
  if (customCats.length === 0) {
    container.innerHTML = `<span class="micro-field-label">No custom categories added yet (grouping defaults to Date).</span>`;
    return;
  }
  container.innerHTML = customCats
    .map(
      (cat) => `<span class="category-tag-pill">
        <span>${escapeHtml(cat)}</span>
        <button type="button" class="category-tag-remove" data-remove-category="${escapeHtml(
          cat
        )}" aria-label="Remove category ${escapeHtml(cat)}" title="Remove category">×</button>
      </span>`
    )
    .join("");
}

function renderServerStatsSection() {
  const count = Number(state.serverStats?.generationsSinceStart) || 0;
  const imagesCount = Number(state.serverStats?.imagesGeneratedSinceStart) || 0;
  const startedAt = state.serverStats?.serverStartedAt;

  if (dom.serverGenerationsCount) {
    dom.serverGenerationsCount.textContent = count.toLocaleString();
  }
  if (dom.serverGenerationsLabel) {
    dom.serverGenerationsLabel.textContent = `${
      count === 1 ? "generation" : "generations"
    } completed since starting the server`;
  }
  if (dom.serverStatsMeta) {
    const startedText = startedAt ? ` · Server up since ${formatTimestamp(startedAt)}` : "";
    dom.serverStatsMeta.textContent = `${imagesCount.toLocaleString()} ${
      imagesCount === 1 ? "image" : "images"
    } exposed${startedText}`;
  }
}

async function refreshServerStats({ showFeedback = false } = {}) {
  try {
    const res = await fetchStats();
    if (res) {
      state.serverStats = {
        generationsSinceStart: Number(res.generationsSinceStart) || 0,
        imagesGeneratedSinceStart: Number(res.imagesGeneratedSinceStart) || 0,
        serverStartedAt: res.serverStartedAt || state.serverStats.serverStartedAt,
      };
      if (res.usageSummary) {
        state.quota.usageSummary = res.usageSummary;
      }
      if (res.latestTelemetry) {
        state.quota.latestTelemetry = {
          ...state.quota.latestTelemetry,
          ...res.latestTelemetry,
        };
      }
      renderServerStatsSection();
      renderQuotaCards();
      if (showFeedback) {
        showToast("Refreshed server stats.", { tone: "info" });
      }
    }
  } catch (err) {
    if (showFeedback) {
      showToast(err.message || "Unable to fetch server stats.", { tone: "error" });
    }
  }
}

function buildProviderQuotaCardHtml(provider) {
  const isGemini = provider === "gemini";
  const providerTitle = isGemini ? "Google Gemini" : "OpenAI";
  const dotClass = isGemini ? "provider-dot--gemini" : "provider-dot--openai";
  const planId = isGemini
    ? dom.geminiPlanSelect?.value || state.subscription.geminiPlan
    : dom.openaiPlanSelect?.value || state.subscription.openaiPlan;
  const planMeta =
    SUBSCRIPTION_PLANS[provider]?.[planId] || SUBSCRIPTION_PLANS[provider].none;

  const imageCap = isGemini
    ? Math.max(
        0,
        Number(
          dom.geminiImageCapInput?.value ?? state.subscription.geminiMonthlyImageCap
        ) || 0
      )
    : Math.max(
        0,
        Number(
          dom.openaiImageCapInput?.value ?? state.subscription.openaiMonthlyImageCap
        ) || 0
      );

  const usdCap = isGemini
    ? planMeta.monthlyUsd || 0
    : planId === "custom"
    ? Math.max(
        0,
        Number(dom.openaiUsdCapInput?.value ?? state.subscription.openaiMonthlyUsdCap) || 0
      )
    : planMeta.monthlyUsd || 0;

  const localToday = state.quota.usageSummary?.today?.[provider]?.images ?? 0;
  const localMonth = state.quota.usageSummary?.currentMonth?.[provider]?.images ?? 0;
  const upstream = state.quota.upstream?.[provider];
  const rateLimits =
    upstream?.rateLimits || state.quota.latestTelemetry?.[provider]?.rateLimits || null;

  const verifiedOrg = !isGemini && Boolean(upstream?.orgUsageVerified);
  const effectiveMonthImages =
    verifiedOrg && upstream?.monthImagesUsed !== null
      ? upstream.monthImagesUsed
      : localMonth;

  let sourceBadge = "Studio Ledger";
  let sourceVerified = false;
  if (verifiedOrg) {
    sourceBadge = "Verified Org API";
    sourceVerified = true;
  } else if (upstream?.authVerified) {
    sourceBadge =
      isGemini && upstream.authMethod === "oauth-bearer"
        ? "OAuth Verified"
        : "Key Verified";
    sourceVerified = true;
  }

  const metrics = [];
  metrics.push(
    `<div>Used: <strong>${effectiveMonthImages}</strong> ${
      effectiveMonthImages === 1 ? "image" : "images"
    } this month <span class="quota-metric-muted">(${localToday} today)</span></div>`
  );

  let progressPct = null;
  if (!isGemini && verifiedOrg && upstream?.monthSpendUsd !== null) {
    const spent = Number(upstream.monthSpendUsd) || 0;
    if (usdCap > 0) {
      const remUsd = Math.max(0, usdCap - spent);
      progressPct = Math.min(100, Math.round((spent / usdCap) * 100));
      metrics.push(
        `<div>Credit Spend: <strong>$${spent.toFixed(2)}</strong> used · <strong>$${remUsd.toFixed(
          2
        )}</strong> left of $${usdCap.toFixed(0)}</div>`
      );
    } else {
      metrics.push(`<div>Org Spend (Month): <strong>$${spent.toFixed(2)}</strong></div>`);
    }
  } else if (usdCap > 0) {
    metrics.push(
      `<div class="quota-metric-muted">Plan Allowance: $${usdCap}/mo claimed API credit</div>`
    );
  }

  if (imageCap > 0) {
    const remainingImgs = Math.max(0, imageCap - effectiveMonthImages);
    if (progressPct === null) {
      progressPct = Math.min(100, Math.round((effectiveMonthImages / imageCap) * 100));
    }
    metrics.push(
      `<div>Quota Left: <strong>${remainingImgs}</strong> of ${imageCap} images (${
        100 - Math.min(100, Math.round((effectiveMonthImages / imageCap) * 100))
      }%)</div>`
    );
  }

  if (rateLimits && rateLimits.remainingRequests !== null) {
    const limPart =
      rateLimits.limitRequests !== null ? ` / ${rateLimits.limitRequests}` : "";
    metrics.push(
      `<div class="quota-metric-muted">Window Requests Left: ${rateLimits.remainingRequests}${limPart}</div>`
    );
  }

  const progressHtml =
    progressPct !== null
      ? `<div class="quota-progress-track" role="progressbar" aria-valuenow="${progressPct}" aria-valuemin="0" aria-valuemax="100"><div class="quota-progress-fill${
          progressPct >= 90 ? " is-high" : ""
        }" style="width:${progressPct}%"></div></div>`
      : "";

  const noteText = isGemini
    ? upstream?.quotaNote ||
      "Set a monthly target or click Sync Quota to verify API Key / Google OAuth Bearer access."
    : upstream?.orgUsageNote ||
      "Set a monthly target or enter an sk-admin-… key and click Sync Quota for live billing-cycle spend.";

  return `<div class="quota-card-top">
      <span class="quota-card-provider"><span class="provider-dot ${dotClass}" aria-hidden="true"></span>${escapeHtml(
    providerTitle
  )}</span>
      <span class="quota-source-pill${sourceVerified ? " is-verified" : ""}">${escapeHtml(
    sourceBadge
  )}</span>
    </div>
    <div class="quota-metrics-list">${metrics.join("")}</div>
    ${progressHtml}
    <p class="quota-note">${escapeHtml(noteText)}</p>`;
}

function buildNovelAiQuotaCardHtml() {
  const { acct, estimate, capacity } = computeCurrentNovelAiEstimate();
  const localToday = state.quota.usageSummary?.today?.novelai?.images ?? 0;
  const localMonth = state.quota.usageSummary?.currentMonth?.novelai?.images ?? 0;
  const pct = capacity.quotaPercentLeft;
  const v5Bat = capacity.v5BatterySummary;

  const metrics = [
    `<div>Anlas Left: <strong>${capacity.totalAnlas.toLocaleString()}</strong> (${pct}% of ${capacity.tierName})</div>`,
    `<div class="quota-metric-muted">Sub: ${capacity.fixedAnlas.toLocaleString()} · Purchased: +${capacity.purchasedAnlas.toLocaleString()}</div>`,
    `<div>Est. Capacity: <strong>${escapeHtml(capacity.estimatedGenerationsAtCurrent)}</strong> <span class="quota-metric-muted">(${localMonth} mo / ${localToday} today)</span></div>`,
  ];
  if (v5Bat) {
    metrics.push(
      `<div class="quota-metric-muted">V5 Battery: ${v5Bat.percent}% (~${v5Bat.estimatedFreeGensRange} est. free gens · ${escapeHtml(
        v5Bat.rechargeRateLabel
      )})</div>`
    );
  }

  return `<div class="quota-card-top">
      <span class="quota-card-provider"><span class="provider-dot provider-dot--novelai" aria-hidden="true"></span>NovelAI (${escapeHtml(
    capacity.tierName
  )})</span>
      <span class="quota-source-pill${acct.isLiveVerified ? " is-verified" : ""}">${
    acct.isLiveVerified ? "Subscription API" : "Tier Estimator"
  }</span>
    </div>
    <div class="quota-metrics-list">${metrics.join("")}</div>
    <div class="quota-progress-track" role="progressbar" aria-valuenow="${Math.round(
      pct
    )}" aria-valuemin="0" aria-valuemax="100"><div class="quota-progress-fill" style="width:${Math.min(
    100,
    pct
  )}%"></div></div>
    <p class="quota-note">${escapeHtml(acct.note)} Next gen cost: ${
    estimate.totalAnlas
  } Anlas.</p>`;
}

function renderQuotaCards() {
  if (dom.geminiQuotaCard) {
    dom.geminiQuotaCard.innerHTML = buildProviderQuotaCardHtml("gemini");
  }
  if (dom.openaiQuotaCard) {
    dom.openaiQuotaCard.innerHTML = buildProviderQuotaCardHtml("openai");
  }
  if (dom.novelaiQuotaCard) {
    dom.novelaiQuotaCard.innerHTML = buildNovelAiQuotaCardHtml();
  }
  renderHeaderQuotaAndAnlas();
}

async function handleSyncQuotaProbe() {
  if (state.quota.loading) return;
  state.quota.loading = true;
  if (dom.syncQuotaBtn) {
    dom.syncQuotaBtn.disabled = true;
    dom.syncQuotaBtn.textContent = "Syncing…";
  }

  try {
    const selectedMode = getSelectedRoutingModeRadio();
    const res = await probeQuota({
      probeUpstream: true,
      routing: {
        mode:
          selectedMode === "direct-auto" ? "direct-gemini" : selectedMode,
        savedEndpointId: state.routing.savedEndpointId || "",
        customEndpoint: dom.customEndpointUrl?.value.trim() || state.routing.customEndpoint,
        customAuthScheme: dom.customAuthScheme?.value || state.routing.customAuthScheme,
        geminiAuthType: dom.geminiAuthType?.value || state.routing.geminiAuthType,
        geminiProjectId:
          dom.geminiProjectIdInput?.value.trim() || state.routing.geminiProjectId,
      },
      tokens: {
        openaiToken: dom.openaiTokenInput?.value.trim() || state.tokens.openaiToken,
        openaiAdminToken:
          dom.openaiAdminTokenInput?.value.trim() || state.tokens.openaiAdminToken,
        geminiToken: dom.geminiTokenInput?.value.trim() || state.tokens.geminiToken,
        novelaiToken: dom.novelaiTokenInput?.value.trim() || state.tokens.novelaiToken,
        customToken: dom.customTokenInput?.value.trim() || state.tokens.customToken,
      },
    });

    if (res?.usageSummary) state.quota.usageSummary = res.usageSummary;
    if (res?.latestTelemetry) state.quota.latestTelemetry = res.latestTelemetry;
    if (res?.upstream) state.quota.upstream = res.upstream;
    if (res?.serverStats) state.serverStats = res.serverStats;
    state.quota.lastCheckedAt = new Date().toISOString();

    renderQuotaCards();
    renderServerStatsSection();
    showToast("Synced connection & quota usage telemetry.", { tone: "info" });
  } catch (err) {
    showToast(err.message || "Failed to probe quota status.", { tone: "error" });
  } finally {
    state.quota.loading = false;
    if (dom.syncQuotaBtn) {
      dom.syncQuotaBtn.disabled = false;
      dom.syncQuotaBtn.textContent = "Check Connection & Sync Quota";
    }
  }
}

function populateSettingsFormFromState() {
  const { routing, tokens, subscription, organization } = state;

  const themeMap = {
    "adaptive-dock": dom.layoutThemeAdaptive,
    "split-workbench": dom.layoutThemeWorkbench,
    "canvas-hud": dom.layoutThemeHud,
  };
  for (const [val, radio] of Object.entries(themeMap)) {
    if (radio) radio.checked = state.layoutTheme === val;
  }

  const radioMap = {
    "direct-auto": dom.modeAutoDirect,
    "direct-gemini": dom.modeDirectGemini,
    "direct-openai": dom.modeDirectOpenai,
    "direct-novelai": dom.modeDirectNovelai,
    custom: dom.modeCustom,
  };
  for (const [val, radio] of Object.entries(radioMap)) {
    if (radio) radio.checked = routing.mode === val;
  }

  renderSavedEndpointsUI();
  settingsConnectionsCtrl?.renderAll();
  syncCustomEndpointFieldsVisibility(routing.mode);

  if (dom.customEndpointUrl) {
    dom.customEndpointUrl.value = routing.customEndpoint || "";
  }
  if (dom.customAuthScheme) {
    dom.customAuthScheme.value = routing.customAuthScheme || "auto";
  }
  if (dom.geminiAuthType) {
    dom.geminiAuthType.value = routing.geminiAuthType || "api-key";
  }
  if (dom.geminiProjectIdInput) {
    dom.geminiProjectIdInput.value = routing.geminiProjectId || "";
  }
  if (dom.geminiTransportSelect) {
    dom.geminiTransportSelect.value =
      routing.geminiTransport || "generateContent";
  }
  if (dom.openaiTransportSelect) {
    dom.openaiTransportSelect.value = routing.openaiTransport || "images";
  }

  if (dom.openaiTokenInput) {
    dom.openaiTokenInput.value = tokens.openaiToken || "";
    if (state.health.serverEnvTokens?.openai && !tokens.openaiToken) {
      dom.openaiTokenInput.placeholder =
        "Using server OPENAI_API_KEY fallback (enter to override)";
    }
  }
  if (dom.openaiAdminTokenInput) {
    dom.openaiAdminTokenInput.value = tokens.openaiAdminToken || "";
    if (state.health.serverEnvTokens?.openaiAdmin && !tokens.openaiAdminToken) {
      dom.openaiAdminTokenInput.placeholder =
        "Using server OPENAI_ADMIN_KEY fallback (enter to override)";
    }
  }
  if (dom.geminiTokenInput) {
    dom.geminiTokenInput.value = tokens.geminiToken || "";
    if (state.health.serverEnvTokens?.gemini && !tokens.geminiToken) {
      dom.geminiTokenInput.placeholder =
        "Using server GEMINI_API_KEY fallback (enter to override)";
    }
  }
  if (dom.novelaiTokenInput) {
    dom.novelaiTokenInput.value = tokens.novelaiToken || "";
    if (state.health.serverEnvTokens?.novelai && !tokens.novelaiToken) {
      dom.novelaiTokenInput.placeholder =
        "Using server NOVELAI_API_KEY fallback (enter to override)";
    }
  }
  if (dom.customTokenInput) {
    dom.customTokenInput.value = tokens.customToken || "";
  }
  if (dom.rememberTokensCheckbox) {
    dom.rememberTokensCheckbox.checked = Boolean(routing.rememberTokens);
  }

  // Subscription & Quota
  if (dom.geminiPlanSelect) {
    dom.geminiPlanSelect.value = subscription.geminiPlan || "none";
  }
  if (dom.openaiPlanSelect) {
    dom.openaiPlanSelect.value = subscription.openaiPlan || "none";
  }
  if (dom.geminiImageCapInput) {
    dom.geminiImageCapInput.value = String(subscription.geminiMonthlyImageCap || 0);
  }
  if (dom.openaiImageCapInput) {
    dom.openaiImageCapInput.value = String(subscription.openaiMonthlyImageCap || 0);
  }
  if (dom.openaiUsdCapInput) {
    dom.openaiUsdCapInput.value = String(subscription.openaiMonthlyUsdCap || 0);
  }
  setVisible(dom.customUsdCapWrap, (subscription.openaiPlan || "none") === "custom");
  if (dom.novelaiTierSelect) {
    dom.novelaiTierSelect.value = String(subscription.novelaiFallbackTier ?? 3);
  }
  if (dom.novelaiManualAnlasInput) {
    dom.novelaiManualAnlasInput.value = String(
      subscription.novelaiFallbackAnlas ?? 10000
    );
  }

  // Custom Download Naming Format & Macros
  renderNamingMacroChips();
  if (dom.enableCustomNamingCheckbox) {
    dom.enableCustomNamingCheckbox.checked = Boolean(organization.namingEnabled);
  }
  if (dom.namingTemplateInput) {
    dom.namingTemplateInput.value =
      organization.namingTemplate || DEFAULT_NAMING_TEMPLATE;
  }
  setVisible(dom.customNamingFields, Boolean(organization.namingEnabled));
  updateNamingLivePreview();

  // Date Marking & Categorization
  if (dom.enableDateMarkingCheckbox) {
    dom.enableDateMarkingCheckbox.checked = Boolean(organization.dateMarkingEnabled);
  }
  if (dom.groupingModeSelect) {
    dom.groupingModeSelect.value = organization.groupingMode || "date";
  }
  populateCategorySelectOptions(
    dom.settingsActiveCategorySelect,
    organization.activeCategory
  );
  renderSettingsCategoryTags();
  setVisible(dom.dateMarkingFields, Boolean(organization.dateMarkingEnabled));

  // Stats & Quota cards
  renderServerStatsSection();
  renderQuotaCards();

  resetTokenVisibilityToPassword();
  setVisible(dom.settingsDeleteConfirm, false);

  if (dom.settingsStatusMsg) {
    dom.settingsStatusMsg.textContent = "";
    delete dom.settingsStatusMsg.dataset.tone;
  }
}

function openSettingsModal({ focusTokenForProvider = "", initialTab = "" } = {}) {
  const modal = dom.settingsModal;
  if (!modal) return;

  lastSettingsTriggerEl = document.activeElement;
  populateSettingsFormFromState();
  renderSessionDownloadControls();
  refreshServerStats();
  if (dom.settingsBackdrop) {
    dom.settingsBackdrop.hidden = false;
    dom.settingsBackdrop.removeAttribute("hidden");
    dom.settingsBackdrop.classList.add("is-open");
    dom.settingsBackdrop.setAttribute("aria-hidden", "false");
  }

  modal.hidden = false;
  modal.removeAttribute("hidden");
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");

  if (
    typeof HTMLDialogElement !== "undefined" &&
    modal instanceof HTMLDialogElement &&
    typeof modal.showModal === "function"
  ) {
    if (!modal.open) {
      try {
        modal.showModal();
      } catch {
        modal.setAttribute("open", "");
      }
    }
  }

  document.body?.classList.add("modal-open");

  // Direct focus to requested settings tab (e.g. "llm" from Prompt Composer or "endpoints" from missing_token)
  if (initialTab) {
    settingsConnectionsCtrl?.activateTab(initialTab);
  } else if (focusTokenForProvider) {
    settingsConnectionsCtrl?.activateTab("endpoints");
  }
  window.requestAnimationFrame(() => {
    if (focusTokenForProvider) {
      const effectiveMode = resolveEffectiveRouting(focusTokenForProvider)
        .effectiveMode;
      if (effectiveMode === "custom" && dom.customTokenInput) {
        dom.customTokenInput.focus();
        return;
      }
      if (focusTokenForProvider === "openai" && dom.openaiTokenInput) {
        dom.openaiTokenInput.focus();
        return;
      }
      if (focusTokenForProvider === "novelai" && dom.novelaiTokenInput) {
        dom.novelaiTokenInput.focus();
        return;
      }
      if (dom.geminiTokenInput) {
        dom.geminiTokenInput.focus();
        return;
      }
    }
    const firstFocusable = modal.querySelector(
      'input:not([disabled]):not([type="hidden"]), select:not([disabled]), button:not([disabled])'
    );
    (firstFocusable || dom.closeSettingsBtn || modal).focus();
  });
}

function closeSettingsModal() {
  const modal = dom.settingsModal;
  if (!modal) return;

  resetTokenVisibilityToPassword();
  setVisible(dom.settingsDeleteConfirm, false);
  modal.classList.remove("is-open");

  if (
    typeof HTMLDialogElement !== "undefined" &&
    modal instanceof HTMLDialogElement &&
    typeof modal.close === "function"
  ) {
    if (modal.open) {
      try {
        modal.close();
      } catch {
        modal.removeAttribute("open");
      }
    }
  } else {
    modal.hidden = true;
    modal.setAttribute("hidden", "");
    modal.setAttribute("aria-hidden", "true");
  }

  if (dom.settingsBackdrop) {
    dom.settingsBackdrop.classList.remove("is-open");
    dom.settingsBackdrop.hidden = true;
    dom.settingsBackdrop.setAttribute("hidden", "");
    dom.settingsBackdrop.setAttribute("aria-hidden", "true");
  }

  document.body?.classList.remove("modal-open");

  if (
    lastSettingsTriggerEl &&
    document.contains(lastSettingsTriggerEl) &&
    typeof lastSettingsTriggerEl.focus === "function"
  ) {
    lastSettingsTriggerEl.focus();
    lastSettingsTriggerEl = null;
  }
}

function handleSaveSettings(event) {
  if (event) event.preventDefault();

  const selectedMode = getSelectedRoutingModeRadio();
  const customUrl = dom.customEndpointUrl
    ? dom.customEndpointUrl.value.trim()
    : "";

  if (selectedMode === "custom") {
    if (!customUrl) {
      if (dom.settingsStatusMsg) {
        dom.settingsStatusMsg.textContent =
          "Enter a Custom Endpoint URL (e.g. https://gateway.example.com/v1).";
        dom.settingsStatusMsg.dataset.tone = "error";
      }
      dom.customEndpointUrl?.focus();
      return;
    }
    try {
      const parsed = new URL(customUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Invalid protocol");
      }
    } catch {
      if (dom.settingsStatusMsg) {
        dom.settingsStatusMsg.textContent =
          "Custom Endpoint URL must be a valid http:// or https:// URL.";
        dom.settingsStatusMsg.dataset.tone = "error";
      }
      dom.customEndpointUrl?.focus();
      return;
    }
  }

  setLayoutTheme(getSelectedLayoutThemeRadio());

  // If user explicitly picked a non-custom Direct radio mode, clear savedEndpointId pin unless kept
  const nextSavedEpId =
    selectedMode === "direct-gemini" ||
    selectedMode === "direct-openai" ||
    selectedMode === "direct-novelai" ||
    selectedMode === "custom"
      ? ""
      : state.routing.savedEndpointId;

  updateRoutingAndTokens({
    routingPatch: {
      mode: selectedMode,
      savedEndpointId: nextSavedEpId,
      customEndpoint: customUrl,
      customAuthScheme: dom.customAuthScheme?.value || "auto",
      geminiAuthType: dom.geminiAuthType?.value || "api-key",
      geminiProjectId: dom.geminiProjectIdInput?.value.trim() || "",
      geminiTransport: dom.geminiTransportSelect?.value || "generateContent",
      openaiTransport: dom.openaiTransportSelect?.value || "images",
      rememberTokens: Boolean(dom.rememberTokensCheckbox?.checked),
    },
    tokensPatch: {
      openaiToken: dom.openaiTokenInput?.value || "",
      openaiAdminToken: dom.openaiAdminTokenInput?.value || "",
      geminiToken: dom.geminiTokenInput?.value || "",
      novelaiToken: dom.novelaiTokenInput?.value || "",
      customToken: dom.customTokenInput?.value || "",
    },
  });

  updateSubscriptionPrefs({
    geminiPlan: dom.geminiPlanSelect?.value || "none",
    openaiPlan: dom.openaiPlanSelect?.value || "none",
    geminiMonthlyImageCap: Number(dom.geminiImageCapInput?.value) || 0,
    openaiMonthlyImageCap: Number(dom.openaiImageCapInput?.value) || 0,
    openaiMonthlyUsdCap: Number(dom.openaiUsdCapInput?.value) || 0,
    novelaiFallbackTier: Number(dom.novelaiTierSelect?.value ?? 3),
    novelaiFallbackAnlas: Number(dom.novelaiManualAnlasInput?.value ?? 10000),
  });
  renderSavedEndpointsUI();
  updateOrganizationPrefs({
    namingEnabled: Boolean(dom.enableCustomNamingCheckbox?.checked),
    namingTemplate:
      dom.namingTemplateInput?.value.trim() || DEFAULT_NAMING_TEMPLATE,
    dateMarkingEnabled: Boolean(dom.enableDateMarkingCheckbox?.checked),
    groupingMode: dom.groupingModeSelect?.value || "date",
    activeCategory: dom.settingsActiveCategorySelect?.value || "",
  });

  if (dom.settingsStatusMsg) {
    dom.settingsStatusMsg.textContent = "Settings saved.";
    dom.settingsStatusMsg.dataset.tone = "success";
  }

  renderRouteStatusPill();
  renderHistorySection();
  renderQuotaCards();

  // Clear stale missing_token error banner if user just supplied credentials
  if (
    dom.previewError &&
    !dom.previewError.hidden &&
    (dom.previewError.dataset.code === "missing_token" ||
      dom.previewError.dataset.code === "auth_error") &&
    resolveEffectiveRouting(state.provider).hasAuth
  ) {
    hidePreviewError();
  }

  closeSettingsModal();
  showToast("Studio settings saved.", { tone: "info" });
}

function trapModalTabFocus(event, containerEl) {
  if (event.key !== "Tab" || !containerEl) return;
  const focusables = Array.from(
    containerEl.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hidden && el.offsetParent !== null);

  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// ─── Event Listeners Wiring ─────────────────────────────────────────────────

function bindEvents() {
  // Capture generate button label node once so Ctrl+Enter badge stays intact
  if (dom.generateBtn) {
    const labelChild =
      dom.generateBtn.querySelector(
        ".generate-btn-label, [data-btn-label], .btn-label, .generate-label"
      ) ||
      Array.from(dom.generateBtn.children).find(
        (el) => el.tagName === "SPAN" && !el.querySelector("kbd")
      );
    if (labelChild) {
      generateBtnLabelNode = labelChild;
      generateBtnDefaultLabel = labelChild.textContent.trim() || "Generate";
    }
  }

  // Provider tabs & optional provider select
  dom.providerTabs?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-provider]");
    if (!btn) return;
    const { modelCap, trimmedRefCount, boundEndpoint, connectionSwitched } =
      selectProvider(btn.dataset.provider);
    renderAllCapabilityControls();
    renderSavedEndpointsUI();
    settingsConnectionsCtrl?.renderAll();
    if (connectionSwitched && boundEndpoint) {
      showToast(
        `Auto-connected ${PROVIDERS[btn.dataset.provider]?.name} → Vault "${boundEndpoint.name}".`,
        { tone: "info" }
      );
    }
    if (trimmedRefCount > 0) {
      showToast(
        `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
        { tone: "warning" }
      );
    }
  });

  dom.providerSelect?.addEventListener("change", (e) => {
    if (e.target.tagName !== "SELECT") return;
    const { modelCap, trimmedRefCount, boundEndpoint, connectionSwitched } =
      selectProvider(e.target.value);
    renderAllCapabilityControls();
    renderSavedEndpointsUI();
    settingsConnectionsCtrl?.renderAll();
    if (connectionSwitched && boundEndpoint) {
      showToast(
        `Auto-connected ${PROVIDERS[e.target.value]?.name} → Vault "${boundEndpoint.name}".`,
        { tone: "info" }
      );
    }
    if (trimmedRefCount > 0) {
      showToast(
        `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
        { tone: "warning" }
      );
    }
  });

  // Model selector
  dom.modelSelect?.addEventListener("change", (e) => {
    const { modelCap, trimmedRefCount } = selectModel(e.target.value, state.provider);
    renderAllCapabilityControls();
    if (trimmedRefCount > 0) {
      showToast(
        `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
        { tone: "warning" }
      );
    }
  });

  // Aspect ratio toggle & dropdown selector
  dom.toggleAspectRatio?.addEventListener("change", (e) => {
    setParameterToggle("aspectRatio", e.target.checked);
    const modelCap = getModelCapabilities(state.model, state.provider);
    renderAspectRatioControls(modelCap);
    renderResolutionControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  dom.aspectRatioSelect?.addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.aspectRatio = e.target.value;
    const modelCap = getModelCapabilities(state.model, state.provider);
    renderAspectRatioControls(modelCap);
    renderResolutionControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  // Resolution toggle & dropdown selector
  dom.toggleResolution?.addEventListener("change", (e) => {
    setParameterToggle("resolution", e.target.checked);
    const modelCap = getModelCapabilities(state.model, state.provider);
    renderAspectRatioControls(modelCap);
    renderResolutionControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  dom.resolutionSelect?.addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.resolution = e.target.value;
    const modelCap = getModelCapabilities(state.model, state.provider);
    renderAspectRatioControls(modelCap);
    renderResolutionControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  // Thinking / Complexity toggle & chip delegation
  dom.toggleThinking?.addEventListener("change", (e) => {
    setParameterToggle("thinking", e.target.checked);
    renderThinkingControls(getModelCapabilities(state.model, state.provider));
  });

  dom.thinkingOptions?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-thinking]");
    if (!chip || chip.disabled) return;
    state.thinkingLevel = chip.dataset.thinking;
    renderThinkingControls(getModelCapabilities(state.model, state.provider));
  });

  // Auxiliary model tools chip delegation
  dom.toolsOptions?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-tool]");
    if (!chip || chip.disabled) return;
    const toolId = chip.dataset.tool;
    const modelCap = getModelCapabilities(state.model, state.provider);
    const idx = state.selectedTools.indexOf(toolId);
    if (idx >= 0) {
      state.selectedTools.splice(idx, 1);
    } else {
      state.selectedTools.push(toolId);
      if (toolId === "transparent_bg") {
        state.checkerboard = true;
        renderCheckerboardState();
      }
    }
    renderToolsControls(modelCap);
    renderImageCountControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  // Image count stepper & direct input
  dom.imageCountMinus?.addEventListener("click", () => {
    const modelCap = getModelCapabilities(state.model, state.provider);
    state.count = Math.max(1, (Number(state.count) || 1) - 1);
    renderImageCountControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  dom.imageCountPlus?.addEventListener("click", () => {
    const modelCap = getModelCapabilities(state.model, state.provider);
    const max = getEffectiveMaxImages(modelCap, state.selectedTools);
    state.count = Math.min(max, (Number(state.count) || 1) + 1);
    renderImageCountControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  dom.imageCountInput?.addEventListener("change", (e) => {
    const modelCap = getModelCapabilities(state.model, state.provider);
    const max = getEffectiveMaxImages(modelCap, state.selectedTools);
    const parsed = Math.round(Number(e.target.value) || 1);
    state.count = Math.max(1, Math.min(max, parsed));
    renderImageCountControls(modelCap);
    renderHeaderQuotaAndAnlas();
  });

  // Prompt textarea & Ctrl/Cmd+Enter submit
  dom.promptInput?.addEventListener("input", (e) => {
    state.prompt = e.target.value;
    updatePromptCharCount();
  });

  dom.promptInput?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleGenerateSubmit();
    }
  });

  dom.generationForm?.addEventListener("submit", handleGenerateSubmit);

  // Reference image upload: browse, drag-drop, paste, clear, remove
  dom.refDropzone?.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    const modelCap = getModelCapabilities(state.model, state.provider);
    if (
      (Number(modelCap.maxReferenceImages) || 0) === 0 ||
      state.referenceImages.length >= modelCap.maxReferenceImages
    ) {
      return;
    }
    dom.refFileInput?.click();
  });

  dom.refDropzone?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (e.target.closest("button")) return;
      e.preventDefault();
      dom.refDropzone.click();
    }
  });

  dom.refFileInput?.addEventListener("change", (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      ingestReferenceFiles(files, "upload");
    }
    e.target.value = "";
  });

  dom.refDropzone?.addEventListener("dragenter", (e) => {
    e.preventDefault();
    const modelCap = getModelCapabilities(state.model, state.provider);
    if ((Number(modelCap.maxReferenceImages) || 0) > 0) {
      dom.refDropzone.classList.add("is-dragover");
    }
  });

  dom.refDropzone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    const modelCap = getModelCapabilities(state.model, state.provider);
    if ((Number(modelCap.maxReferenceImages) || 0) > 0) {
      dom.refDropzone.classList.add("is-dragover");
    }
  });

  dom.refDropzone?.addEventListener("dragleave", (e) => {
    if (!dom.refDropzone.contains(e.relatedTarget)) {
      dom.refDropzone.classList.remove("is-dragover");
    }
  });

  dom.refDropzone?.addEventListener("drop", (e) => {
    e.preventDefault();
    dom.refDropzone.classList.remove("is-dragover");
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      ingestReferenceFiles(files, "drop");
    }
  });

  // Global clipboard image paste (does not interfere with plain-text paste)
  document.addEventListener("paste", (e) => {
    if (isSettingsModalOpen() || dropImportCtrl?.isModalOpen()) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter(Boolean);

    if (imageFiles.length === 0) return;
    const plainText = e.clipboardData?.getData("text/plain");
    if (!plainText) {
      e.preventDefault();
    }
    ingestReferenceFiles(imageFiles, "clipboard");
  });

  dom.refClearBtn?.addEventListener("click", () => {
    if (state.referenceImages.length === 0) return;
    state.referenceImages = [];
    renderReferenceControls(getModelCapabilities(state.model, state.provider));
    showToast("Cleared attached reference images.", { tone: "info" });
  });

  dom.refList?.addEventListener("click", (e) => {
    const removeBtn = e.target.closest("[data-remove-ref]");
    if (!removeBtn) return;
    const id = removeBtn.dataset.removeRef;
    state.referenceImages = state.referenceImages.filter((r) => r.id !== id);
    renderReferenceControls(getModelCapabilities(state.model, state.provider));
  });

  // Preview stage controls
  dom.previewImage?.addEventListener("load", () => {
    applyPreviewZoom();
    stagePinOverlay?.syncFrameBounds();
    const activeItem = getActiveHistoryItem();
    if (
      activeItem &&
      !activeItem.dimensions &&
      dom.previewImage.naturalWidth > 0 &&
      dom.previewImage.naturalHeight > 0
    ) {
      activeItem.dimensions = `${dom.previewImage.naturalWidth}x${dom.previewImage.naturalHeight}`;
      renderPreviewMetaBar(activeItem);
    }
  });

  dom.zoomOutBtn?.addEventListener("click", () => stepZoom(-1));
  dom.zoomInBtn?.addEventListener("click", () => stepZoom(1));
  dom.zoomResetBtn?.addEventListener("click", () => {
    if (!getActiveHistoryItem()) return;
    state.zoom = state.zoom === "fit" ? 100 : "fit";
    applyPreviewZoom();
  });

  dom.toggleCheckerboardBtn?.addEventListener("click", () => {
    state.checkerboard = !state.checkerboard;
    renderCheckerboardState();
  });

  dom.useAsRefBtn?.addEventListener("click", handleUseActivePreviewAsReference);
  dom.downloadCurrentBtn?.addEventListener("click", downloadCurrentPreviewImage);
  dom.dismissErrorBtn?.addEventListener("click", hidePreviewError);

  // Provider-Aware Upscale & NovelAI Director Tools
  dom.upscaleOptionSelect?.addEventListener("change", () => {
    renderUpscaleControls(getModelCapabilities(state.model, state.provider));
  });
  dom.stageUpscaleBtn?.addEventListener("click", handleStageUpscaleClick);
  dom.stageUpscaleBtn?.addEventListener("mouseenter", () => {
    state.naiOptions.hoveredTool = "upscale";
    renderHeaderQuotaAndAnlas();
  });
  dom.stageUpscaleBtn?.addEventListener("mouseleave", () => {
    state.naiOptions.hoveredTool = null;
    renderHeaderQuotaAndAnlas();
  });

  dom.naiDirectorToolbar?.addEventListener("mouseover", (e) => {
    const btn = e.target.closest("[data-director-tool]");
    if (!btn) return;
    state.naiOptions.hoveredTool = `director:${btn.dataset.directorTool}`;
    renderHeaderQuotaAndAnlas();
  });
  dom.naiDirectorToolbar?.addEventListener("mouseleave", () => {
    state.naiOptions.hoveredTool = null;
    renderHeaderQuotaAndAnlas();
  });
  dom.naiDirectorToolbar?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-director-tool]");
    if (!btn) return;
    const tool = btn.dataset.directorTool;
    if (tool === "emotion" || tool === "colorize") {
      state.naiOptions.activeDirectorTool = tool;
      if (dom.naiDirectorActiveLabel) {
        dom.naiDirectorActiveLabel.textContent = `Director: ${tool}`;
      }
      setVisible(dom.naiDirectorEmotionSelect, tool === "emotion");
      setVisible(dom.naiDirectorOptionsBar, true);
      return;
    }
    executeNovelAiDirectorTool(tool);
  });
  dom.naiDirectorApplyBtn?.addEventListener("click", () => {
    if (state.naiOptions.activeDirectorTool) {
      executeNovelAiDirectorTool(state.naiOptions.activeDirectorTool);
    }
  });
  dom.naiDirectorCancelBtn?.addEventListener("click", () => {
    setVisible(dom.naiDirectorOptionsBar, false);
  });

  // Header Saved Endpoint Quick-Switcher & Quota Hover/Tap Popover
  dom.savedEndpointSwitcher?.addEventListener("change", (e) => {
    const epId = e.target.value;
    updateRoutingAndTokens({ routingPatch: { savedEndpointId: epId } });
    if (epId) {
      const saved = state.savedEndpoints.find((x) => x.id === epId);
      if (saved) {
        selectProvider(saved.protocolFamily, { skipBranchAutoSwitch: true });
        renderAllCapabilityControls();
        showToast(
          `Switched to Vault endpoint "${saved.name}" (${saved.protocolFamily.toUpperCase()} layout active).`,
          { tone: "info" }
        );
      }
    } else {
      renderProviderAndModelControls();
    }
    renderSavedEndpointsUI();
    settingsConnectionsCtrl?.renderAll();
    renderRouteStatusPill();
  });

  const setHeaderQuotaOpen = (open) => {
    setVisible(dom.headerQuotaPopover, open);
    dom.headerQuotaPill?.setAttribute("aria-expanded", String(open));
  };
  dom.headerQuotaWrap?.addEventListener("mouseenter", () => {
    if (window.matchMedia("(hover: hover)").matches) {
      renderHeaderQuotaAndAnlas();
      setHeaderQuotaOpen(true);
    }
  });
  dom.headerQuotaWrap?.addEventListener("mouseleave", () => {
    if (window.matchMedia("(hover: hover)").matches && !isQuotaPopoverPinned) {
      setHeaderQuotaOpen(false);
    }
  });
  dom.headerQuotaPill?.addEventListener("click", (e) => {
    e.stopPropagation();
    isQuotaPopoverPinned = !isQuotaPopoverPinned;
    if (isQuotaPopoverPinned) renderHeaderQuotaAndAnlas();
    setHeaderQuotaOpen(isQuotaPopoverPinned);
  });
  document.addEventListener("click", (e) => {
    if (isQuotaPopoverPinned && dom.headerQuotaWrap && !dom.headerQuotaWrap.contains(e.target)) {
      isQuotaPopoverPinned = false;
      setHeaderQuotaOpen(false);
    }
  });

  // HUD Floating Parameter Collapse Toggle (Option 3 Layout Theme)
  dom.hudToggleParamsBtn?.addEventListener("click", () => {
    state.hudParamsCollapsed = !state.hudParamsCollapsed;
    dom.controlsDock?.classList.toggle("is-hud-collapsed", state.hudParamsCollapsed);
    dom.hudToggleParamsBtn.setAttribute("aria-expanded", String(!state.hudParamsCollapsed));
    dom.hudToggleParamsBtn.textContent = state.hudParamsCollapsed
      ? "Parameters ▴"
      : "Parameters ▾";
  });

  // NovelAI Sub-Tabs, Sliders, Reference Modes & 2D Character Positioning Pad
  dom.naiSubtabsBar?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-nai-tab]");
    if (!btn) return;
    state.naiOptions.activeSubtab = btn.dataset.naiTab;
    renderNovelAiControls();
  });
  dom.naiUcInput?.addEventListener("input", (e) => {
    state.naiOptions.negativePrompt = e.target.value;
  });
  dom.naiUcPresetSelect?.addEventListener("change", (e) => {
    state.naiOptions.ucPreset = Number(e.target.value) || 0;
  });
  dom.naiStepsInput?.addEventListener("input", (e) => {
    state.naiOptions.steps = Number(e.target.value) || 28;
    renderNovelAiControls();
    renderHeaderQuotaAndAnlas();
  });
  dom.naiScaleInput?.addEventListener("input", (e) => {
    const val = Number(e.target.value);
    if (!Number.isFinite(val)) return;
    state.naiOptions.scale = Math.round(Math.max(0, Math.min(15, val)) * 10) / 10;
    if (dom.naiScaleNumber) {
      dom.naiScaleNumber.value = state.naiOptions.scale.toFixed(1);
    }
    renderNovelAiControls();
  });
  dom.naiScaleNumber?.addEventListener("input", (e) => {
    const raw = String(e.target.value ?? "").trim();
    if (raw === "" || raw === "-" || raw === ".") return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    state.naiOptions.scale = Math.round(Math.max(0, Math.min(15, val)) * 100) / 100;
    renderNovelAiControls();
  });
  dom.naiScaleNumber?.addEventListener("change", (e) => {
    const val = Number(e.target.value);
    const safe = Number.isFinite(val)
      ? Math.round(Math.max(0, Math.min(15, val)) * 100) / 100
      : 5.0;
    state.naiOptions.scale = safe;
    e.target.value = safe.toFixed(1);
    renderNovelAiControls();
  });
  dom.naiRescaleInput?.addEventListener("input", (e) => {
    const val = Number(e.target.value);
    state.naiOptions.cfgRescale = Number.isFinite(val)
      ? Math.round(Math.max(0, Math.min(1, val)) * 100) / 100
      : 0;
    renderNovelAiControls();
  });
  dom.naiSeedInput?.addEventListener("input", (e) => {
    const raw = String(e.target.value ?? "").trim();
    if (raw === "") {
      state.naiOptions.seed = "";
      return;
    }
    const n = Math.floor(Number(raw));
    if (Number.isFinite(n) && n >= 0) {
      state.naiOptions.seed = Math.min(4_294_967_295, n);
    }
  });
  dom.naiSeedRandomBtn?.addEventListener("click", () => {
    const rolled = Math.floor(Math.random() * 4_294_967_294) + 1;
    state.naiOptions.seed = rolled;
    if (dom.naiSeedInput) dom.naiSeedInput.value = String(rolled);
  });
  dom.naiSeedClearBtn?.addEventListener("click", () => {
    state.naiOptions.seed = "";
    if (dom.naiSeedInput) dom.naiSeedInput.value = "";
  });
  dom.naiSamplerSelect?.addEventListener("change", (e) => {
    state.naiOptions.sampler = e.target.value;
  });
  dom.naiNoiseSelect?.addEventListener("change", (e) => {
    state.naiOptions.noiseSchedule = e.target.value;
  });
  dom.naiRefModeSelect?.addEventListener("change", (e) => {
    state.naiOptions.referenceMode = e.target.value;
    renderNovelAiControls();
    renderHeaderQuotaAndAnlas();
  });
  dom.naiPreciseTypeSelect?.addEventListener("change", (e) => {
    state.naiOptions.preciseRefType = e.target.value;
    renderNovelAiControls();
  });
  dom.naiPreciseStrengthInput?.addEventListener("input", (e) => {
    state.naiOptions.preciseStrength = Number(e.target.value) || 1;
    renderNovelAiControls();
  });
  dom.naiPreferOutfitCheckbox?.addEventListener("change", (e) => {
    state.naiOptions.preferSameOutfit = Boolean(e.target.checked);
  });
  dom.naiPreciseFidelityInput?.addEventListener("input", (e) => {
    state.naiOptions.preciseFidelity = Number(e.target.value) || 0.8;
    renderNovelAiControls();
  });
  dom.naiVibeStrengthInput?.addEventListener("input", (e) => {
    state.naiOptions.vibeStrength = Number(e.target.value) || 0.6;
    renderNovelAiControls();
  });
  dom.naiVibeInfoInput?.addEventListener("input", (e) => {
    state.naiOptions.vibeInfoExtracted = Number(e.target.value) || 1.0;
    renderNovelAiControls();
  });
  dom.naiImg2imgStrengthInput?.addEventListener("input", (e) => {
    state.naiOptions.img2imgStrength = Number(e.target.value) || 0.55;
    renderNovelAiControls();
    renderHeaderQuotaAndAnlas();
  });
  dom.naiImg2imgNoiseInput?.addEventListener("input", (e) => {
    state.naiOptions.img2imgNoise = Number(e.target.value) || 0;
    renderNovelAiControls();
  });

  // Prevent summary interactive widgets from collapsing/expanding `<details>` unintentionally
  dom.naiCharsDetails?.querySelector(".nai-chars-summary-actions")?.addEventListener("click", (e) => {
    e.stopPropagation();
  });

  dom.naiUseCoordsCheckbox?.addEventListener("change", (e) => {
    state.naiOptions.useCoords = Boolean(e.target.checked);
    stagePinOverlay?.render();
  });

  dom.naiToggleCanvasPinsBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    stagePinOverlay?.toggle();
  });

  dom.naiAddCharBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (dom.naiCharsDetails) dom.naiCharsDetails.open = true;
    stagePinOverlay?.addPin();
  });

  dom.naiCharList?.addEventListener("click", (e) => {
    const selBtn = e.target.closest("[data-select-char]");
    if (selBtn) {
      state.naiOptions.selectedCharIndex = Number(selBtn.dataset.selectChar) || 0;
      renderNovelAiCharacters(getModelCapabilities(state.model, state.provider));
      return;
    }
    const locateBtn = e.target.closest("[data-locate-char]");
    if (locateBtn) {
      state.naiOptions.selectedCharIndex = Number(locateBtn.dataset.locateChar) || 0;
      state.naiOptions.useCoords = true;
      renderNovelAiCharacters(getModelCapabilities(state.model, state.provider));
      stagePinOverlay?.open();
      return;
    }
    const rmBtn = e.target.closest("[data-remove-char]");
    if (rmBtn) {
      const idx = Number(rmBtn.dataset.removeChar);
      state.naiOptions.characters.splice(idx, 1);
      renderNovelAiCharacters(getModelCapabilities(state.model, state.provider));
    }
  });
  dom.naiCharList?.addEventListener("input", (e) => {
    if (e.target.dataset.charPrompt !== undefined) {
      const idx = Number(e.target.dataset.charPrompt);
      if (state.naiOptions.characters[idx]) {
        state.naiOptions.characters[idx].prompt = e.target.value;
      }
    } else if (e.target.dataset.charUc !== undefined) {
      const idx = Number(e.target.dataset.charUc);
      if (state.naiOptions.characters[idx]) {
        state.naiOptions.characters[idx].uc = e.target.value;
      }
    }
  });
  dom.previewBatchStrip?.addEventListener("click", (e) => {
    const thumb = e.target.closest("[data-batch-item-id]");
    if (!thumb) return;
    selectPreviewItem(thumb.dataset.batchItemId);
  });

  dom.previewBatchStrip?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      cycleBatchItem(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      cycleBatchItem(1);
    }
  });

  dom.previewViewport?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      cycleBatchItem(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      cycleBatchItem(1);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      stepZoom(1);
    } else if (e.key === "-") {
      e.preventDefault();
      stepZoom(-1);
    } else if (e.key === "0") {
      e.preventDefault();
      state.zoom = "fit";
      applyPreviewZoom();
    }
  });

  window.addEventListener("resize", () => {
    if (state.zoom !== "fit") {
      applyPreviewZoom();
    }
  });

  // Session .zip download triggers
  dom.downloadSessionBtn?.addEventListener("click", handleDownloadSessionZip);
  dom.historyDownloadSessionBtn?.addEventListener(
    "click",
    handleDownloadSessionZip
  );
  dom.settingsDownloadSessionBtn?.addEventListener(
    "click",
    handleDownloadSessionZip
  );

  // History panel controls
  dom.toggleHistoryBtn?.addEventListener("click", toggleHistoryDrawerOrRail);
  dom.closeHistoryBtn?.addEventListener("click", closeHistoryDrawer);
  dom.historyDrawerScrim?.addEventListener("click", closeHistoryDrawer);

  dom.historyFilterAll?.addEventListener("click", () => {
    state.historyFilter = "all";
    renderHistorySection();
  });

  dom.historyFilterSession?.addEventListener("click", () => {
    state.historyFilter = "session";
    renderHistorySection();
  });

  dom.historySearchInput?.addEventListener("input", (e) => {
    state.historySearch = e.target.value;
    renderHistorySection();
  });

  // Archive Date Marking & Custom Category controls
  dom.archiveToggleMarking?.addEventListener("change", (e) => {
    updateOrganizationPrefs({
      dateMarkingEnabled: Boolean(e.target.checked),
    });
    if (dom.enableDateMarkingCheckbox) {
      dom.enableDateMarkingCheckbox.checked = Boolean(e.target.checked);
    }
    setVisible(dom.dateMarkingFields, Boolean(e.target.checked));
    renderHistorySection();
  });

  dom.groupByDateBtn?.addEventListener("click", () => {
    updateOrganizationPrefs({ groupingMode: "date" });
    if (dom.groupingModeSelect) dom.groupingModeSelect.value = "date";
    renderHistorySection();
  });

  dom.groupByCategoryBtn?.addEventListener("click", () => {
    updateOrganizationPrefs({ groupingMode: "category" });
    if (dom.groupingModeSelect) dom.groupingModeSelect.value = "category";
    renderHistorySection();
  });

  dom.activeCategorySelect?.addEventListener("change", (e) => {
    updateOrganizationPrefs({ activeCategory: e.target.value });
    if (dom.settingsActiveCategorySelect) {
      dom.settingsActiveCategorySelect.value = e.target.value;
    }
  });

  dom.quickAddCategoryBtn?.addEventListener("click", () => {
    handleAddCategoryFromInput(dom.quickAddCategoryInput, {
      selectAsActive: true,
    });
  });

  dom.quickAddCategoryInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddCategoryFromInput(dom.quickAddCategoryInput, {
        selectAsActive: true,
      });
    }
  });

  dom.historyList?.addEventListener("change", (e) => {
    const catSelect = e.target.closest('[data-action="set-category"]');
    if (catSelect) {
      e.stopPropagation();
      handleAssignHistoryCategory(catSelect.dataset.historyId, catSelect.value);
    }
  });

  dom.historyList?.addEventListener("click", (e) => {
    if (e.target.closest('[data-action="set-category"]')) {
      e.stopPropagation();
      return;
    }

    const deleteBtn = e.target.closest('[data-action="delete-item"]');
    if (deleteBtn) {
      e.stopPropagation();
      handleDeleteSingleHistoryItem(deleteBtn.dataset.historyId, deleteBtn);
      return;
    }

    const loadBtn = e.target.closest('[data-action="load-settings"]');
    if (loadBtn) {
      e.stopPropagation();
      loadHistoryItemSettingsIntoComposer(loadBtn.dataset.historyId);
      return;
    }

    const card = e.target.closest("[data-history-id]");
    if (card) {
      selectPreviewItem(card.dataset.historyId, { closeMobileDrawer: true });
    }
  });

  dom.historyList?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest("button, select")) return;
    const card = e.target.closest("[data-history-id]");
    if (!card) return;
    e.preventDefault();
    selectPreviewItem(card.dataset.historyId, {
      closeMobileDrawer: true,
    });
  });

  // Two-step Delete All History (History panel & Settings modal)
  dom.historyClearAllBtn?.addEventListener("click", () =>
    toggleHistoryConfirmBar(true)
  );
  dom.cancelDeleteHistoryBtn?.addEventListener("click", () =>
    toggleHistoryConfirmBar(false)
  );
  dom.confirmDeleteHistoryBtn?.addEventListener("click", executeDeleteAllHistory);

  dom.settingsDeleteHistoryBtn?.addEventListener("click", () =>
    toggleSettingsDeleteConfirm(true)
  );
  dom.settingsCancelDeleteBtn?.addEventListener("click", () =>
    toggleSettingsDeleteConfirm(false)
  );
  dom.settingsConfirmDeleteBtn?.addEventListener(
    "click",
    executeDeleteAllHistory
  );

  // Settings Modal triggers & controls
  dom.openSettingsBtn?.addEventListener("click", () => openSettingsModal());
  dom.routeStatusPill?.addEventListener("click", () => openSettingsModal());
  dom.closeSettingsBtn?.addEventListener("click", closeSettingsModal);

  dom.settingsBackdrop?.addEventListener("click", (e) => {
    if (e.target === dom.settingsBackdrop) {
      closeSettingsModal();
    }
  });

  dom.settingsModal?.addEventListener("click", (e) => {
    // Support native <dialog> backdrop click outside dialog box
    if (
      e.target === dom.settingsModal &&
      typeof HTMLDialogElement !== "undefined" &&
      dom.settingsModal instanceof HTMLDialogElement
    ) {
      const rect = dom.settingsModal.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) {
        closeSettingsModal();
      }
    }
  });

  dom.settingsModal?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeSettingsModal();
  });

  dom.settingsForm?.addEventListener("change", (e) => {
    if (e.target.name === "routingMode") {
      syncCustomEndpointFieldsVisibility(getSelectedRoutingModeRadio());
    }
    if (e.target.name === "layoutTheme") {
      setLayoutTheme(getSelectedLayoutThemeRadio());
      window.requestAnimationFrame(applyPreviewZoom);
    }
    if (e.target === dom.rememberTokensCheckbox) {
      // Immediately migrate existing persisted tokens between localStorage & sessionStorage
      updateRoutingAndTokens({
        routingPatch: {
          rememberTokens: Boolean(dom.rememberTokensCheckbox.checked),
        },
      });
    }
  });

  dom.settingsForm?.addEventListener("submit", handleSaveSettings);
  dom.saveSettingsBtn?.addEventListener("click", (e) => {
    // If button is type="button" outside/inside form rather than type="submit"
    if (dom.saveSettingsBtn.type !== "submit") {
      handleSaveSettings(e);
    }
  });

  dom.toggleOpenaiTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(dom.openaiTokenInput, dom.toggleOpenaiTokenVis)
  );
  dom.toggleOpenaiAdminTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(
      dom.openaiAdminTokenInput,
      dom.toggleOpenaiAdminTokenVis
    )
  );
  dom.toggleGeminiTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(dom.geminiTokenInput, dom.toggleGeminiTokenVis)
  );
  dom.toggleNovelaiTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(dom.novelaiTokenInput, dom.toggleNovelaiTokenVis)
  );
  dom.toggleCustomTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(dom.customTokenInput, dom.toggleCustomTokenVis)
  );

  // Subscription & Quota controls inside Settings
  for (const el of [
    dom.geminiPlanSelect,
    dom.openaiPlanSelect,
    dom.geminiImageCapInput,
    dom.openaiImageCapInput,
    dom.openaiUsdCapInput,
    dom.novelaiTierSelect,
    dom.novelaiManualAnlasInput,
  ]) {
    el?.addEventListener("change", () => {
      setVisible(
        dom.customUsdCapWrap,
        (dom.openaiPlanSelect?.value || "none") === "custom"
      );
      renderQuotaCards();
    });
    el?.addEventListener("input", () => renderQuotaCards());
  }
  dom.syncQuotaBtn?.addEventListener("click", handleSyncQuotaProbe);

  // Server AES-256-GCM Endpoint Vault controls inside Settings
  dom.vaultSaveEpBtn?.addEventListener("click", handleSaveVaultEndpointClick);
  dom.vaultEndpointsList?.addEventListener("click", async (e) => {
    const useBtn = e.target.closest("[data-vault-use]");
    if (useBtn) {
      const epId = useBtn.dataset.vaultUse;
      const ep = state.savedEndpoints.find((x) => x.id === epId);
      if (ep) {
        updateRoutingAndTokens({ routingPatch: { savedEndpointId: ep.id } });
        selectProvider(ep.protocolFamily, { skipBranchAutoSwitch: true });
        renderAllCapabilityControls();
        renderSavedEndpointsUI();
        settingsConnectionsCtrl?.renderAll();
        renderRouteStatusPill();
        showToast(
          `Activated Vault endpoint "${ep.name}" (${ep.protocolFamily.toUpperCase()} layout active).`,
          { tone: "info" }
        );
      }
      return;
    }
    const delBtn = e.target.closest("[data-vault-delete]");
    if (delBtn) {
      const epId = delBtn.dataset.vaultDelete;
      delBtn.disabled = true;
      try {
        const res = await deleteVaultEndpoint(epId);
        if (Array.isArray(res?.endpoints)) {
          state.savedEndpoints = res.endpoints;
        } else {
          state.savedEndpoints = state.savedEndpoints.filter((x) => x.id !== epId);
        }
        if (res?.branchBindings) {
          state.branchBindings = res.branchBindings;
        }
        if (state.routing.savedEndpointId === epId) {
          updateRoutingAndTokens({ routingPatch: { savedEndpointId: "" } });
        }
        renderSavedEndpointsUI();
        settingsConnectionsCtrl?.renderAll();
        renderProviderAndModelControls();
        renderRouteStatusPill();
        showToast("Removed saved endpoint from server vault.", { tone: "info" });
      } catch (err) {
        delBtn.disabled = false;
        showToast(err.message || "Failed to delete saved endpoint.", { tone: "error" });
      }
    }
  });

  // Custom Download Naming & Macro controls
  dom.enableCustomNamingCheckbox?.addEventListener("change", (e) => {
    setVisible(dom.customNamingFields, Boolean(e.target.checked));
    updateNamingLivePreview();
  });
  dom.namingTemplateInput?.addEventListener("input", updateNamingLivePreview);
  dom.resetNamingTemplateBtn?.addEventListener("click", () => {
    if (dom.namingTemplateInput) {
      dom.namingTemplateInput.value = DEFAULT_NAMING_TEMPLATE;
      updateNamingLivePreview();
      dom.namingTemplateInput.focus();
    }
  });
  dom.namingMacroChips?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-macro]");
    if (!chip || !dom.namingTemplateInput) return;
    const macro = chip.dataset.macro;
    const input = dom.namingTemplateInput;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = `${input.value.slice(0, start)}${macro}${input.value.slice(end)}`;
    const caret = start + macro.length;
    input.focus();
    input.setSelectionRange(caret, caret);
    updateNamingLivePreview();
  });

  // Date Marking & Custom Category controls inside Settings
  dom.enableDateMarkingCheckbox?.addEventListener("change", (e) => {
    setVisible(dom.dateMarkingFields, Boolean(e.target.checked));
  });
  dom.settingsAddCategoryBtn?.addEventListener("click", () => {
    handleAddCategoryFromInput(dom.settingsNewCategoryInput, {
      selectAsActive: false,
    });
  });
  dom.settingsNewCategoryInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddCategoryFromInput(dom.settingsNewCategoryInput, {
        selectAsActive: false,
      });
    }
  });
  dom.settingsCategoryTags?.addEventListener("click", (e) => {
    const removeBtn = e.target.closest("[data-remove-category]");
    if (!removeBtn) return;
    const cat = removeBtn.dataset.removeCategory;
    removeCustomCategory(cat);
    renderSettingsCategoryTags();
    renderHistorySection();
    showToast(`Removed category "${cat}" from custom list.`, { tone: "info" });
  });

  // Server Stats refresh button
  dom.refreshStatsBtn?.addEventListener("click", () =>
    refreshServerStats({ showFeedback: true })
  );
  // Global keyboard priority stack (Escape & Focus Trap)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      const metaModal = document.getElementById("metadata-import-modal");
      const promptDrawer = document.getElementById("prompt-studio-drawer");
      if (dropImportCtrl?.isModalOpen() && metaModal) {
        trapModalTabFocus(e, metaModal);
      } else if (isSettingsModalOpen()) {
        trapModalTabFocus(e, dom.settingsModal);
      } else if (promptStudioCtrl?.isOpen() && promptDrawer) {
        trapModalTabFocus(e, promptDrawer);
      } else if (window.innerWidth < 1120 && isHistoryDrawerOpen()) {
        trapModalTabFocus(e, dom.historyPanel);
      }
      return;
    }

    if (e.key === "Escape") {
      if (dropImportCtrl?.isModalOpen()) {
        return;
      }
      if (dom.settingsDeleteConfirm && !dom.settingsDeleteConfirm.hidden) {
        e.preventDefault();
        toggleSettingsDeleteConfirm(false);
        return;
      }
      if (isSettingsModalOpen()) {
        e.preventDefault();
        closeSettingsModal();
        return;
      }
      if (promptStudioCtrl?.isOpen()) {
        e.preventDefault();
        promptStudioCtrl.close();
        return;
      }
      if (stagePinOverlay?.isOpen()) {
        e.preventDefault();
        stagePinOverlay.close();
        return;
      }
      if (isQuotaPopoverPinned) {
        e.preventDefault();
        isQuotaPopoverPinned = false;
        setVisible(dom.headerQuotaPopover, false);
        dom.headerQuotaPill?.setAttribute("aria-expanded", "false");
        return;
      }
      if (dom.historyConfirmBar && !dom.historyConfirmBar.hidden) {
        e.preventDefault();
        toggleHistoryConfirmBar(false);
        return;
      }
      if (isHistoryDrawerOpen()) {
        e.preventDefault();
        closeHistoryDrawer();
        return;
      }
      if (dom.previewError && !dom.previewError.hidden) {
        e.preventDefault();
        hidePreviewError();
      }
    }
  });
}

// ─── Bootstrap & Backend Hydration ──────────────────────────────────────────

async function hydrateFromBackend() {
  const [healthRes, modelsRes, historyRes] = await Promise.allSettled([
    fetchHealth(),
    fetchModels(),
    fetchHistory(),
  ]);

  if (healthRes.status === "fulfilled" && healthRes.value) {
    state.health = {
      ok: Boolean(healthRes.value.ok),
      checked: true,
      serverEnvTokens: {
        openai: Boolean(healthRes.value.serverEnvTokens?.openai),
        openaiAdmin: Boolean(healthRes.value.serverEnvTokens?.openaiAdmin),
        gemini: Boolean(healthRes.value.serverEnvTokens?.gemini),
        novelai: Boolean(healthRes.value.serverEnvTokens?.novelai),
      },
      historyCount: Number(healthRes.value.historyCount) || 0,
    };
    if (Array.isArray(healthRes.value.savedEndpoints)) {
      state.savedEndpoints = healthRes.value.savedEndpoints;
    }
    if (healthRes.value.branchBindings && typeof healthRes.value.branchBindings === "object") {
      state.branchBindings = { ...state.branchBindings, ...healthRes.value.branchBindings };
    }
    if (healthRes.value.directModels && typeof healthRes.value.directModels === "object") {
      state.directModels = { ...state.directModels, ...healthRes.value.directModels };
    }
    if (Array.isArray(healthRes.value.llmConnections)) {
      state.llmConnections = healthRes.value.llmConnections;
    }
    if (typeof healthRes.value.activeLlmConnectionId === "string") {
      state.activeLlmConnectionId = healthRes.value.activeLlmConnectionId;
    }
    if (healthRes.value.serverStats) {
      state.serverStats = {
        ...state.serverStats,
        ...healthRes.value.serverStats,
      };
    }
    if (healthRes.value.usageSummary) {
      state.quota.usageSummary = healthRes.value.usageSummary;
    }
  } else {
    state.health.checked = true;
  }

  // Sync any runtime model updates if server exposes additional metadata
  if (
    modelsRes.status === "fulfilled" &&
    Array.isArray(modelsRes.value?.models) &&
    modelsRes.value.models.length > 0
  ) {
    if (!MODELS.some((m) => m.id === state.model)) {
      selectModel(modelsRes.value.models[0].id);
    }
  }

  if (
    historyRes.status === "fulfilled" &&
    Array.isArray(historyRes.value?.items)
  ) {
    state.history = historyRes.value.items;
    state.historyLoaded = true;
    if (state.history.length > 0 && !state.activeItemId) {
      const latest = state.history[0];
      state.activeItemId = latest.id;
      state.activeBatchId = latest.batchId || null;
      if (
        Array.isArray(latest.tools) &&
        latest.tools.includes("transparent_bg")
      ) {
        state.checkerboard = true;
      }
    }
  } else {
    state.historyLoaded = true;
    if (historyRes.status === "rejected") {
      showToast(
        historyRes.reason?.message ||
          "Could not load persisted history from the studio server.",
        { tone: "warning" }
      );
    }
  }

  // If an active saved endpoint is pinned, align initial provider to its protocolFamily;
  // otherwise honor branchBindings for the initial provider
  if (state.routing.savedEndpointId) {
    const activeEp = state.savedEndpoints.find(
      (ep) => ep.id === state.routing.savedEndpointId
    );
    if (activeEp && activeEp.protocolFamily !== state.provider) {
      selectProvider(activeEp.protocolFamily, { skipBranchAutoSwitch: true });
      renderAllCapabilityControls();
    }
  } else if (
    state.branchBindings?.[state.provider] &&
    state.branchBindings[state.provider] !== "direct"
  ) {
    selectProvider(state.provider);
    renderAllCapabilityControls();
  }

  renderProviderAndModelControls();
  renderSavedEndpointsUI();
  settingsConnectionsCtrl?.renderAll();
  promptStudioCtrl?.syncFromState();
  renderRouteStatusPill();
  renderSessionDownloadControls();
  renderHistorySection();
  renderPreviewStage();
  renderServerStatsSection();
  renderQuotaCards();
  renderHeaderQuotaAndAnlas();
}

let settingsConnectionsCtrl = null;
let stagePinOverlay = null;
let dropImportCtrl = null;
let promptStudioCtrl = null;

function initStudioApp() {
  cacheDom();
  setLayoutTheme(state.layoutTheme);

  stagePinOverlay = createStagePinOverlay({
    dom,
    state,
    getMaxChars: () => (state.model.startsWith("nai-diffusion-5") ? 22 : 6),
    getActiveAspectRatio: () => {
      const modelCap = getModelCapabilities(state.model, state.provider);
      return state.aspectRatioEnabled
        ? state.aspectRatio
        : modelCap.defaultAspectRatio || "2:3";
    },
    onChange: () => {
      renderNovelAiCharacters(getModelCapabilities(state.model, state.provider));
    },
    onNotify: (msg, opts) => showToast(msg, opts),
  });

  settingsConnectionsCtrl = createSettingsConnectionsController({
    showToast,
    onModelsOrRoutingChanged: () => {
      renderAllCapabilityControls();
      renderSavedEndpointsUI();
      renderRouteStatusPill();
      renderHeaderQuotaAndAnlas();
      promptStudioCtrl?.syncFromState();
    },
  });
  settingsConnectionsCtrl.init();

  promptStudioCtrl = createPromptStudioController({
    state,
    getModelCapabilities,
    selectProvider,
    selectModel,
    renderAllCapabilityControls,
    updatePromptCharCount,
    openLlmSettings: () => openSettingsModal({ initialTab: "llm" }),
    onCharactersApplied: () => {
      if (dom.naiCharsDetails) {
        dom.naiCharsDetails.open = true;
      }
      stagePinOverlay?.render();
      stagePinOverlay?.syncFrameBounds();
    },
    showToast,
  });
  promptStudioCtrl.init();

  dropImportCtrl = createDropAndImportController({
    state,
    getModelCapabilities,
    ingestReferenceFiles,
    selectProvider,
    selectModel,
    renderAllCapabilityControls,
    updatePromptCharCount,
    onCharactersImported: () => {
      if (dom.naiCharsDetails) {
        dom.naiCharsDetails.open = true;
      }
      stagePinOverlay?.render();
      stagePinOverlay?.syncFrameBounds();
      promptStudioCtrl?.syncFromState();
    },
    showToast,
    isOtherModalOpen: () => isSettingsModalOpen(),
  });
  dropImportCtrl.init();

  // Ensure transient overlays & confirm bars start cleanly hidden
  setVisible(dom.previewLoading, false);
  setVisible(dom.previewError, false);
  setVisible(dom.historyConfirmBar, false);
  setVisible(dom.settingsDeleteConfirm, false);
  setVisible(dom.headerQuotaPopover, false);
  setVisible(dom.naiDirectorOptionsBar, false);

  if (dom.toggleHistoryBtn) {
    dom.toggleHistoryBtn.setAttribute(
      "aria-expanded",
      window.innerWidth < 1120 ? "false" : "true"
    );
  }

  renderAllCapabilityControls();
  renderSavedEndpointsUI();
  updatePromptCharCount();
  renderSessionDownloadControls();
  renderHistorySection();
  renderPreviewStage();
  bindEvents();

  hydrateFromBackend();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initStudioApp, { once: true });
} else {
  initStudioApp();
}
