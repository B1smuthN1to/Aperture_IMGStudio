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
} from "/shared/models.js";

import {
  state,
  updateRoutingAndTokens,
  setParameterToggle,
  getEffectiveMaxImages,
  selectModel,
  selectProvider,
  resolveEffectiveRouting,
  getSessionHistoryItems,
  getFilteredHistoryItems,
  getActiveHistoryItem,
  getBatchHistoryItems,
} from "./state.js";

import {
  ApiError,
  fetchHealth,
  fetchModels,
  fetchHistory,
  generateImages,
  deleteAllHistory,
  deleteHistoryItem,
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
    "route-status-pill",
    "download-session-btn",
    "session-count-badge",
    "open-settings-btn",
    "toggle-history-btn",

    // Preview Window
    "preview-stage",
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
    "use-as-ref-btn",
    "download-current-btn",
    "preview-meta-bar",
    "preview-notes-panel",

    // Prompt & Capability Controls
    "generation-form",
    "prompt-input",
    "prompt-char-count",
    "generate-btn",
    "ref-upload-section",
    "ref-unsupported-note",
    "ref-dropzone",
    "ref-file-input",
    "ref-count-badge",
    "ref-clear-btn",
    "ref-list",
    "toggle-aspect-ratio",
    "aspect-ratio-options",
    "resolution-control-group",
    "toggle-resolution",
    "resolution-options",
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

    // Persistent History Section
    "history-panel",
    "close-history-btn",
    "history-filter-all",
    "history-filter-session",
    "history-search-input",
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
    "mode-auto-direct",
    "mode-direct-gemini",
    "mode-direct-openai",
    "mode-custom",
    "custom-endpoint-fields",
    "custom-endpoint-url",
    "custom-auth-scheme",
    "gemini-transport-select",
    "openai-transport-select",
    "openai-token-input",
    "toggle-openai-token-vis",
    "gemini-token-input",
    "toggle-gemini-token-vis",
    "custom-token-input",
    "toggle-custom-token-vis",
    "remember-tokens-checkbox",
    "settings-download-session-btn",
    "settings-delete-history-btn",
    "settings-delete-confirm",
    "settings-confirm-delete-btn",
    "settings-cancel-delete-btn",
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
  const modelCap = getModelCapabilities(state.model);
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

  // Populate #model-select with models for active provider
  if (dom.modelSelect) {
    const providerModels = getModelsByProvider(state.provider);
    const existingIds = Array.from(dom.modelSelect.options).map((o) => o.value);
    const nextIds = providerModels.map((m) => m.id);
    const sameList =
      existingIds.length === nextIds.length &&
      existingIds.every((id, idx) => id === nextIds[idx]);

    if (!sameList) {
      dom.modelSelect.innerHTML = providerModels
        .map(
          (m) =>
            `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`
        )
        .join("");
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

function renderAspectRatioControls(modelCap) {
  if (dom.toggleAspectRatio) {
    dom.toggleAspectRatio.checked = Boolean(state.aspectRatioEnabled);
    dom.toggleAspectRatio.disabled = false;
  }

  const container = dom.aspectRatioOptions;
  if (!container) return;

  const enabled = Boolean(state.aspectRatioEnabled);
  container.classList.toggle("is-disabled", !enabled);
  container.setAttribute("aria-disabled", String(!enabled));

  const chipsHtml = modelCap.aspectRatios
    .map((ratio) => {
      const isActive = enabled && state.aspectRatio === ratio;
      return `<button type="button" class="chip ratio-chip${
        isActive ? " is-active" : ""
      }${!enabled ? " is-disabled" : ""}" data-ratio="${escapeHtml(
        ratio
      )}" data-active="${isActive}" aria-pressed="${isActive}" ${
        !enabled ? "disabled" : ""
      }>${buildAspectRatioSvg(ratio)}<span class="chip-label mono">${escapeHtml(
        ratio
      )}</span></button>`;
    })
    .join("");

  const autoNote = !enabled
    ? `<span class="control-auto-note mono">Auto</span>`
    : "";

  container.innerHTML = autoNote + chipsHtml;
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

  const container = dom.resolutionOptions;
  let hintNode = dom.resolvedDimensionsHint;
  const hintWasInsideContainer = Boolean(
    container && hintNode && container.contains(hintNode)
  );

  if (hintWasInsideContainer) {
    hintNode.remove();
  }

  if (container) {
    const enabled = Boolean(hasResolutions && state.resolutionEnabled);
    container.classList.toggle("is-disabled", !enabled);
    container.setAttribute("aria-disabled", String(!enabled));

    if (!hasResolutions) {
      container.innerHTML = `<span class="control-unavailable-note">Fixed 1K native output</span>`;
    } else {
      const autoNote = !enabled
        ? `<span class="control-auto-note mono">Auto</span>`
        : "";
      const chipsHtml = modelCap.resolutions
        .map((res) => {
          const isActive = enabled && state.resolution === res.id;
          return `<button type="button" class="chip resolution-chip${
            isActive ? " is-active" : ""
          }${!enabled ? " is-disabled" : ""}" data-resolution="${escapeHtml(
            res.id
          )}" data-active="${isActive}" aria-pressed="${isActive}" title="${escapeHtml(
            res.hint || ""
          )}" ${!enabled ? "disabled" : ""}><span class="chip-label">${escapeHtml(
            res.label
          )}</span></button>`;
        })
        .join("");
      container.innerHTML = autoNote + chipsHtml;
    }

    if (!hintNode) {
      hintNode = document.createElement("span");
      hintNode.id = "resolved-dimensions-hint";
      hintNode.className = "resolved-dimensions-hint mono";
      dom.resolvedDimensionsHint = hintNode;
      container.appendChild(hintNode);
    } else if (hintWasInsideContainer) {
      container.appendChild(hintNode);
    }
  }

  if (hintNode) {
    const fullHint = !hasResolutions
      ? "Fixed 1K native output (1024×1024 eq.)"
      : computeResolvedDimensionsHint(modelCap);
    hintNode.textContent = !hasResolutions ? "1K Fixed" : fullHint;
    hintNode.title = fullHint;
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
}

function renderAllCapabilityControls() {
  const modelCap = getModelCapabilities(state.model);
  renderProviderAndModelControls();
  renderAspectRatioControls(modelCap);
  renderResolutionControls(modelCap);
  renderThinkingControls(modelCap);
  renderToolsControls(modelCap);
  renderImageCountControls(modelCap);
  renderReferenceControls(modelCap);
}

// ─── Reference Image Ingestion (Browse, Drag & Drop, Paste, Use-as-Ref) ────

async function ingestReferenceFiles(fileList, sourceLabel = "upload") {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const modelCap = getModelCapabilities(state.model);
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

  const modelCap = getModelCapabilities(state.model);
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
  const modelCap = getModelCapabilities(state.model);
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

  const anchor = document.createElement("a");
  anchor.href = activeItem.imageUrl;
  anchor.download = activeItem.filename || `${activeItem.id}.png`;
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
    const modelCap = getModelCapabilities(state.model);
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

  const modelCap = getModelCapabilities(state.model);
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

  const payload = {
    sessionId: state.sessionId,
    provider: state.provider,
    model: modelCap.id,
    prompt,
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
    referenceImages,
    routing: routingInfo.payload,
  };

  try {
    const response = await generateImages(payload);
    const newItems = Array.isArray(response?.items) ? response.items : [];
    lastRouteMetaElapsedMs = response?.routeMeta?.elapsedMs || null;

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

function renderHistorySection() {
  const totalCount = state.history.length;
  const filtered = getFilteredHistoryItems();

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
    } else {
      listEl.innerHTML = filtered
        .map((item) => {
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

          return `<article class="history-card history-item${
            isCurrent ? " is-active" : ""
          }" tabindex="0" data-history-id="${escapeHtml(
            item.id
          )}" data-active="${isCurrent}" data-provider="${escapeHtml(
            item.provider
          )}" aria-label="Preview image: ${escapeHtml(
            item.prompt.slice(0, 90)
          )}">
            <img class="history-card-thumb history-thumb" src="${escapeHtml(
              item.imageUrl
            )}" alt="${escapeHtml(
            item.prompt.slice(0, 80)
          )}" width="72" height="72" loading="lazy">
            <div class="history-card-body">
              <p class="history-card-prompt history-prompt">${escapeHtml(
                item.prompt
              )}</p>
              <div class="history-card-meta">
                <span class="badge provider-badge is-${escapeHtml(
                  item.provider
                )}" data-provider="${escapeHtml(item.provider)}">${escapeHtml(
            modelLabel
          )}</span>
                ${
                  metaPill
                    ? `<span class="meta-badge">${escapeHtml(metaPill)}</span>`
                    : ""
                }
                ${
                  isSession
                    ? `<span class="session-badge">This Session</span>`
                    : ""
                }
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
        })
        .join("");
    }

    if (emptyInsideList && emptyEl) {
      listEl.appendChild(emptyEl);
    }
  }

  updateHistoryEmptyMessage(filtered.length);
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
    const { filename } = await triggerSessionZipDownload(state.sessionId);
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
    [dom.modeCustom, "custom"],
  ]) {
    if (radio?.checked) return val;
  }
  const checked = dom.settingsForm?.querySelector(
    'input[name="routingMode"]:checked'
  );
  return checked?.value || state.routing.mode;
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
    [dom.geminiTokenInput, dom.toggleGeminiTokenVis],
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

function populateSettingsFormFromState() {
  const { routing, tokens } = state;

  const radioMap = {
    "direct-auto": dom.modeAutoDirect,
    "direct-gemini": dom.modeDirectGemini,
    "direct-openai": dom.modeDirectOpenai,
    custom: dom.modeCustom,
  };
  for (const [val, radio] of Object.entries(radioMap)) {
    if (radio) radio.checked = routing.mode === val;
  }

  syncCustomEndpointFieldsVisibility(routing.mode);

  if (dom.customEndpointUrl) {
    dom.customEndpointUrl.value = routing.customEndpoint || "";
  }
  if (dom.customAuthScheme) {
    dom.customAuthScheme.value = routing.customAuthScheme || "auto";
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
  if (dom.geminiTokenInput) {
    dom.geminiTokenInput.value = tokens.geminiToken || "";
    if (state.health.serverEnvTokens?.gemini && !tokens.geminiToken) {
      dom.geminiTokenInput.placeholder =
        "Using server GEMINI_API_KEY fallback (enter to override)";
    }
  }
  if (dom.customTokenInput) {
    dom.customTokenInput.value = tokens.customToken || "";
  }
  if (dom.rememberTokensCheckbox) {
    dom.rememberTokensCheckbox.checked = Boolean(routing.rememberTokens);
  }

  resetTokenVisibilityToPassword();
  setVisible(dom.settingsDeleteConfirm, false);

  if (dom.settingsStatusMsg) {
    dom.settingsStatusMsg.textContent = "";
    delete dom.settingsStatusMsg.dataset.tone;
  }
}

function openSettingsModal({ focusTokenForProvider = "" } = {}) {
  const modal = dom.settingsModal;
  if (!modal) return;

  lastSettingsTriggerEl = document.activeElement;
  populateSettingsFormFromState();
  renderSessionDownloadControls();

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

  // Direct focus to relevant token field when triggered from missing_token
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

  updateRoutingAndTokens({
    routingPatch: {
      mode: selectedMode,
      customEndpoint: customUrl,
      customAuthScheme: dom.customAuthScheme?.value || "auto",
      geminiTransport: dom.geminiTransportSelect?.value || "generateContent",
      openaiTransport: dom.openaiTransportSelect?.value || "images",
      rememberTokens: Boolean(dom.rememberTokensCheckbox?.checked),
    },
    tokensPatch: {
      openaiToken: dom.openaiTokenInput?.value || "",
      geminiToken: dom.geminiTokenInput?.value || "",
      customToken: dom.customTokenInput?.value || "",
    },
  });

  if (dom.settingsStatusMsg) {
    dom.settingsStatusMsg.textContent = "Settings saved.";
    dom.settingsStatusMsg.dataset.tone = "success";
  }

  renderRouteStatusPill();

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
  showToast("Routing & API key settings saved.", { tone: "info" });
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
    const { modelCap, trimmedRefCount } = selectProvider(btn.dataset.provider);
    renderAllCapabilityControls();
    if (trimmedRefCount > 0) {
      showToast(
        `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
        { tone: "warning" }
      );
    }
  });

  dom.providerSelect?.addEventListener("change", (e) => {
    if (e.target.tagName !== "SELECT") return;
    const { modelCap, trimmedRefCount } = selectProvider(e.target.value);
    renderAllCapabilityControls();
    if (trimmedRefCount > 0) {
      showToast(
        `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
        { tone: "warning" }
      );
    }
  });

  // Model selector
  dom.modelSelect?.addEventListener("change", (e) => {
    const { modelCap, trimmedRefCount } = selectModel(e.target.value);
    renderAllCapabilityControls();
    if (trimmedRefCount > 0) {
      showToast(
        `Trimmed reference images to ${modelCap.maxReferenceImages} max for ${modelCap.name}.`,
        { tone: "warning" }
      );
    }
  });

  // Aspect ratio toggle & chip delegation
  dom.toggleAspectRatio?.addEventListener("change", (e) => {
    setParameterToggle("aspectRatio", e.target.checked);
    const modelCap = getModelCapabilities(state.model);
    renderAspectRatioControls(modelCap);
    renderResolutionControls(modelCap);
  });

  dom.aspectRatioOptions?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-ratio]");
    if (!chip || chip.disabled) return;
    state.aspectRatio = chip.dataset.ratio;
    const modelCap = getModelCapabilities(state.model);
    renderAspectRatioControls(modelCap);
    renderResolutionControls(modelCap);
  });

  // Resolution toggle & chip delegation
  dom.toggleResolution?.addEventListener("change", (e) => {
    setParameterToggle("resolution", e.target.checked);
    renderResolutionControls(getModelCapabilities(state.model));
  });

  dom.resolutionOptions?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-resolution]");
    if (!chip || chip.disabled) return;
    state.resolution = chip.dataset.resolution;
    renderResolutionControls(getModelCapabilities(state.model));
  });

  // Thinking / Complexity toggle & chip delegation
  dom.toggleThinking?.addEventListener("change", (e) => {
    setParameterToggle("thinking", e.target.checked);
    renderThinkingControls(getModelCapabilities(state.model));
  });

  dom.thinkingOptions?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-thinking]");
    if (!chip || chip.disabled) return;
    state.thinkingLevel = chip.dataset.thinking;
    renderThinkingControls(getModelCapabilities(state.model));
  });

  // Auxiliary model tools chip delegation
  dom.toolsOptions?.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-tool]");
    if (!chip || chip.disabled) return;
    const toolId = chip.dataset.tool;
    const modelCap = getModelCapabilities(state.model);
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
  });

  // Image count stepper & direct input
  dom.imageCountMinus?.addEventListener("click", () => {
    const modelCap = getModelCapabilities(state.model);
    state.count = Math.max(1, (Number(state.count) || 1) - 1);
    renderImageCountControls(modelCap);
  });

  dom.imageCountPlus?.addEventListener("click", () => {
    const modelCap = getModelCapabilities(state.model);
    const max = getEffectiveMaxImages(modelCap, state.selectedTools);
    state.count = Math.min(max, (Number(state.count) || 1) + 1);
    renderImageCountControls(modelCap);
  });

  dom.imageCountInput?.addEventListener("change", (e) => {
    const modelCap = getModelCapabilities(state.model);
    const max = getEffectiveMaxImages(modelCap, state.selectedTools);
    const parsed = Math.round(Number(e.target.value) || 1);
    state.count = Math.max(1, Math.min(max, parsed));
    renderImageCountControls(modelCap);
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
    const modelCap = getModelCapabilities(state.model);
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
    const modelCap = getModelCapabilities(state.model);
    if ((Number(modelCap.maxReferenceImages) || 0) > 0) {
      dom.refDropzone.classList.add("is-dragover");
    }
  });

  dom.refDropzone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    const modelCap = getModelCapabilities(state.model);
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
    if (isSettingsModalOpen()) return;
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
    renderReferenceControls(getModelCapabilities(state.model));
    showToast("Cleared attached reference images.", { tone: "info" });
  });

  dom.refList?.addEventListener("click", (e) => {
    const removeBtn = e.target.closest("[data-remove-ref]");
    if (!removeBtn) return;
    const id = removeBtn.dataset.removeRef;
    state.referenceImages = state.referenceImages.filter((r) => r.id !== id);
    renderReferenceControls(getModelCapabilities(state.model));
  });

  // Preview stage controls
  dom.previewImage?.addEventListener("load", () => {
    applyPreviewZoom();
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

  dom.historyList?.addEventListener("click", (e) => {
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
    if (e.target.closest("button")) return;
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
  dom.toggleGeminiTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(dom.geminiTokenInput, dom.toggleGeminiTokenVis)
  );
  dom.toggleCustomTokenVis?.addEventListener("click", () =>
    toggleTokenInputVisibility(dom.customTokenInput, dom.toggleCustomTokenVis)
  );

  // Global keyboard priority stack (Escape & Focus Trap)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      if (isSettingsModalOpen()) {
        trapModalTabFocus(e, dom.settingsModal);
      } else if (window.innerWidth < 1120 && isHistoryDrawerOpen()) {
        trapModalTabFocus(e, dom.historyPanel);
      }
      return;
    }

    if (e.key === "Escape") {
      if (dom.settingsDeleteConfirm && !dom.settingsDeleteConfirm.hidden) {
        e.preventDefault();
        toggleSettingsDeleteConfirm(false);
        return;
      }
      if (dom.historyConfirmBar && !dom.historyConfirmBar.hidden) {
        e.preventDefault();
        toggleHistoryConfirmBar(false);
        return;
      }
      if (isSettingsModalOpen()) {
        e.preventDefault();
        closeSettingsModal();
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
        gemini: Boolean(healthRes.value.serverEnvTokens?.gemini),
      },
      historyCount: Number(healthRes.value.historyCount) || 0,
    };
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

  renderRouteStatusPill();
  renderSessionDownloadControls();
  renderHistorySection();
  renderPreviewStage();
}

function initStudioApp() {
  cacheDom();

  // Ensure transient overlays & confirm bars start cleanly hidden
  setVisible(dom.previewLoading, false);
  setVisible(dom.previewError, false);
  setVisible(dom.historyConfirmBar, false);
  setVisible(dom.settingsDeleteConfirm, false);

  if (dom.toggleHistoryBtn) {
    dom.toggleHistoryBtn.setAttribute(
      "aria-expanded",
      window.innerWidth < 1120 ? "false" : "true"
    );
  }

  renderAllCapabilityControls();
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
