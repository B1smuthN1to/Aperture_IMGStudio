/**
 * Aperture AI Image Studio — Settings Modal Tabs, Per-Branch Auto-Binding,
 * Endpoint Model Polling (+ Manual Model IDs), and LLM Prompt Composer Connections UI.
 */

import {
  PROVIDERS,
  CUSTOM_MODEL_ID_RE,
  LLM_PROVIDER_PRESETS,
  LLM_CUSTOM_PROTOCOLS,
  getLlmProviderPreset,
} from "/shared/models.js";
import {
  state,
  selectModel,
  applyBranchConnectionForProvider,
} from "./state.js";
import {
  saveBranchBindings,
  pollImageModels,
  patchEndpointModels,
  patchDirectModels,
  saveLlmConnection,
  deleteLlmConnection,
  setActiveLlmConnection,
  pollLlmModels,
  testLlmConnectionApi,
} from "./api.js";

const BRANCH_META = [
  { id: "gemini", label: "Google Gemini", dotClass: "provider-dot--gemini" },
  { id: "openai", label: "OpenAI", dotClass: "provider-dot--openai" },
  { id: "novelai", label: "NovelAI", dotClass: "provider-dot--novelai" },
];

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatShortTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function createSettingsConnectionsController({
  showToast,
  onModelsOrRoutingChanged,
}) {
  let activeSettingsTab = "workspace";
  let editingLlmId = "";
  let draftLlmPolledModels = [];
  let draftLlmManualModels = [];
  let draftLlmPolledAt = null;
  let editorRevision = 0;
  let pollRevision = 0;
  let lastAutoFilledBaseUrl = "";
  let lastAutoFilledModel = "";

  const els = {};

  function cacheElements() {
    els.tabBar = document.getElementById("settings-tabbar");
    els.status = document.getElementById("settings-status-msg");
    els.tabPanels = Array.from(document.querySelectorAll("[data-settings-panel]"));
    els.branchGrid = document.getElementById("branch-bindings-grid");
    els.vaultEditor = document.getElementById("vault-endpoint-editor");
    els.vaultSaveBtn = document.getElementById("vault-save-ep-btn");

    // LLM Composer Connections UI
    els.llmList = document.getElementById("llm-connections-list");
    els.llmEditor = document.getElementById("llm-editor");
    els.llmKeyNote = document.getElementById("llm-key-note");
    els.llmPolledField = document.getElementById("llm-polled-field");
    els.llmFormTitle = document.getElementById("llm-editor-title");
    els.llmName = document.getElementById("llm-conn-name");
    els.llmPreset = document.getElementById("llm-conn-preset");
    els.llmBaseUrl = document.getElementById("llm-conn-url");
    els.llmApiKey = document.getElementById("llm-conn-key");
    els.llmToggleKeyVis = document.getElementById("llm-toggle-key-vis");
    els.llmClearKeyWrap = document.getElementById("llm-clear-key-wrap");
    els.llmClearKey = document.getElementById("llm-conn-clear-key");
    els.llmPresetTogglesWrap = document.getElementById("llm-preset-toggles-wrap");
    els.llmPresetTogglesList = document.getElementById("llm-preset-toggles-list");
    els.llmCustomRoutingWrap = document.getElementById("llm-custom-routing-wrap");
    els.llmCustomProtocol = document.getElementById("llm-custom-protocol");
    els.llmCustomAuthScheme = document.getElementById("llm-custom-auth-scheme");
    els.llmPollBtn = document.getElementById("llm-poll-models-btn");
    els.llmPolledSelect = document.getElementById("llm-polled-model-select");
    els.llmModelInput = document.getElementById("llm-model-manual-input");
    els.llmAddManualBtn = document.getElementById("llm-add-manual-model-btn");
    els.llmManualChips = document.getElementById("llm-manual-models-chips");
    els.llmTemp = document.getElementById("llm-conn-temp");
    els.llmMaxTokens = document.getElementById("llm-conn-max-tokens");
    els.llmPollStatus = document.getElementById("llm-poll-status");
    els.llmTestBtn = document.getElementById("llm-test-conn-btn");
    els.llmSaveBtn = document.getElementById("llm-save-conn-btn");
    els.llmResetBtn = document.getElementById("llm-reset-conn-btn");
    els.llmTestResult = document.getElementById("llm-test-result");
  }

  // ── Settings Modal Tab Navigation ────────────────────────────────────────

  function activateTab(tabId) {
    const selected = els.tabs.find((tab) => tab.dataset.settingsTab === tabId);
    if (!selected) return;
    const changed = activeSettingsTab !== tabId;
    activeSettingsTab = tabId;
    for (const tab of els.tabs) {
      const active = tab === selected;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    for (const panel of els.tabPanels) {
      panel.hidden = panel.dataset.settingsPanel !== tabId;
    }
    if (changed) {
      els.tabPanels[0].parentElement.scrollTop = 0;
      els.status.textContent = "";
    }
    selected.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function bindSettingsTabs() {
    els.tabs = Array.from(els.tabBar.querySelectorAll("[data-settings-tab]"));
    for (const tab of els.tabs) {
      const id = tab.dataset.settingsTab;
      const panel = els.tabPanels.find((el) => el.dataset.settingsPanel === id);
      tab.id ||= `settings-tab-${id}`;
      panel.id ||= `settings-panel-${id}`;
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("aria-labelledby", tab.id);
      tab.addEventListener("click", () => activateTab(id));
    }
    els.tabBar.addEventListener("keydown", (event) => {
      const index = els.tabs.indexOf(event.target);
      if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      const count = els.tabs.length;
      let next;
      switch (event.key) {
        case "ArrowLeft": next = (index + count - 1) % count; break;
        case "ArrowRight": next = (index + 1) % count; break;
        case "Home": next = 0; break;
        case "End": next = count - 1; break;
        default: return;
      }
      event.preventDefault();
      activateTab(els.tabs[next].dataset.settingsTab);
      els.tabs[next].focus({ preventScroll: true });
    });
  }

  // ── Per-Branch Auto-Binding & Model Polling / Manual Entry ───────────────

  function getDirectApiKeyForBranch(providerId) {
    if (providerId === "openai") {
      return (
        document.getElementById("openai-token-input")?.value.trim() ||
        state.tokens.openaiToken ||
        ""
      );
    }
    if (providerId === "novelai") {
      return (
        document.getElementById("novelai-token-input")?.value.trim() ||
        state.tokens.novelaiToken ||
        ""
      );
    }
    return (
      document.getElementById("gemini-token-input")?.value.trim() ||
      state.tokens.geminiToken ||
      ""
    );
  }

  function getBoundEndpoint(providerId) {
    const id = state.branchBindings?.[providerId];
    return id && id !== "direct"
      ? state.savedEndpoints.find((ep) => ep.id === id && ep.protocolFamily === providerId)
      : null;
  }

  function modelOptions(models) {
    if (!models.length) return "";
    return `<option value="">Choose from ${models.length} models</option>` + models.map((m) =>
      `<option value="${escapeHtml(m.id)}">${m.isImageCapable ? "★ " : ""}${escapeHtml(m.label || m.id)}</option>`
    ).join("");
  }

  function modelChips(models, providerId = "") {
    return models.map((model) => {
      const id = escapeHtml(model);
      const use = providerId
        ? `data-branch-use-model="${providerId}" data-model-id="${id}"`
        : `data-llm-use-manual="${id}"`;
      const remove = providerId
        ? `data-branch-rm-manual="${providerId}" data-model-id="${id}"`
        : `data-llm-rm-manual="${id}"`;
      return `<span class="model-id-chip">
        <button type="button" class="model-id-chip-use" ${use} title="Use ${id}">${id}</button>
        <button type="button" class="model-id-chip-rm" ${remove} aria-label="Remove ${id}">×</button>
      </span>`;
    }).join("");
  }

  function branchCard({ id, label, dotClass }) {
    return `<fieldset class="branch-binding-card" data-branch-card="${id}" aria-labelledby="branch-title-${id}">
      <div class="branch-card-title" id="branch-title-${id}">
        <strong><span class="provider-dot ${dotClass}" aria-hidden="true"></span>${label}</strong>
        <span class="branch-current" hidden>Selected</span>
      </div>
      <div class="form-field">
        <label class="field-label" for="branch-bind-select-${id}">Connection</label>
        <div class="branch-controls">
          <select id="branch-bind-select-${id}" class="select-input" data-branch-bind-select="${id}"></select>
          <button type="button" class="mini-btn" data-branch-poll="${id}" aria-label="Poll models for ${label}">Poll models</button>
        </div>
      </div>
      <div class="form-field">
        <label class="field-label" for="branch-manual-input-${id}">Manual model ID</label>
        <div class="masked-input-group">
          <input type="text" id="branch-manual-input-${id}" class="text-input mono-input"
            data-branch-manual-input="${id}" spellcheck="false" autocomplete="off">
          <button type="button" class="mini-btn" data-branch-add-manual="${id}" aria-label="Add ${label} model">Add</button>
        </div>
      </div>
      <div class="branch-discovered form-field" hidden>
        <label class="field-label" for="branch-polled-select-${id}"></label>
        <select id="branch-polled-select-${id}" class="select-input" data-branch-polled-select="${id}"></select>
      </div>
      <div class="model-chip-row"></div>
      <div class="poll-status-line" data-branch-poll-status="${id}" aria-live="polite"></div>
    </fieldset>`;
  }

  function syncBranchSelection() {
    for (const card of els.branchGrid.children) {
      const current = state.provider === card.dataset.branchCard;
      card.classList.toggle("is-active-branch", current);
      card.querySelector(".branch-current").hidden = !current;
      const models = card.querySelector("[data-branch-polled-select]");
      models.value = current ? state.model : "";
      if (models.selectedIndex < 0) models.selectedIndex = 0;
    }
  }

  function useBranchModel(providerId, modelId) {
    applyBranchConnectionForProvider(providerId);
    selectModel(modelId, providerId);
    syncBranchSelection();
    onModelsOrRoutingChanged();
    showToast(`Selected model “${modelId}”.`, { tone: "info" });
  }

  function renderBranchBindingsGrid() {
    if (!els.branchGrid) return;
    // Keep the inputs and live regions mounted while another provider updates.
    if (!els.branchGrid.childElementCount) {
      els.branchGrid.innerHTML = BRANCH_META.map(branchCard).join("");
    }
    for (const card of els.branchGrid.children) {
      const id = card.dataset.branchCard;
      const bound = getBoundEndpoint(id);
      const connection = bound?.id || "direct";
      const source = bound || state.directModels?.[id];
      const polled = source?.polledModels || [];
      const binding = card.querySelector("[data-branch-bind-select]");
      binding.innerHTML = `<option value="direct">Direct API</option>` + state.savedEndpoints
        .filter((ep) => ep.protocolFamily === id)
        .map((ep) => `<option value="${escapeHtml(ep.id)}">${escapeHtml(ep.name)} · ${escapeHtml(ep.baseUrl)}</option>`)
        .join("");
      binding.value = connection;
      binding.title = bound ? `${bound.name} · ${bound.baseUrl}` : `Direct ${PROVIDERS[id].name} API`;
      if (card.dataset.connection !== connection) {
        card.dataset.connection = connection;
        card.querySelector("[data-branch-manual-input]").value = "";
        card.querySelector("[data-branch-poll-status]").textContent = "";
      }
      const discovered = card.querySelector(".branch-discovered");
      discovered.hidden = !polled.length;
      const time = formatShortTime(source?.polledModelsAt);
      discovered.querySelector("label").textContent = time ? `Discovered models · ${time}` : "Discovered models";
      const models = discovered.querySelector("select");
      models.disabled = !polled.length;
      models.innerHTML = modelOptions(polled);
      card.querySelector(".model-chip-row").innerHTML = modelChips(source?.manualModels || [], id);
    }
    syncBranchSelection();
  }

  async function handleBranchBindingChange(providerId, targetVal) {
    const card = els.branchGrid.querySelector(`[data-branch-card="${providerId}"]`);
    card.disabled = true;
    try {
      const res = await saveBranchBindings({ [providerId]: targetVal });
      if (res?.branchBindings) {
        state.branchBindings = res.branchBindings;
      }
      if (state.provider === providerId) {
        applyBranchConnectionForProvider(providerId);
      }
      renderBranchBindingsGrid();
      onModelsOrRoutingChanged();
      const ep =
        targetVal !== "direct"
          ? state.savedEndpoints.find((e) => e.id === targetVal)
          : null;
      showToast(
        ep
          ? `${PROVIDERS[providerId].name} now uses “${ep.name}”.`
          : `${PROVIDERS[providerId].name} now uses its direct API.`,
        { tone: "info" }
      );
    } catch (err) {
      showToast(err.message || "Failed to update branch connection binding.", {
        tone: "error",
      });
      renderBranchBindingsGrid();
    } finally {
      card.disabled = false;
    }
  }

  async function handleBranchPollModels(providerId, triggerBtn) {
    const boundEp = getBoundEndpoint(providerId);
    const card = els.branchGrid.querySelector(`[data-branch-card="${providerId}"]`);
    const statusEl = card.querySelector("[data-branch-poll-status]");
    card.disabled = true;
    if (triggerBtn) triggerBtn.textContent = "Polling…";
    statusEl.textContent = "Checking available models…";
    statusEl.dataset.tone = "info";

    try {
      const res = await pollImageModels(
        boundEp
          ? { endpointId: boundEp.id, persist: true }
          : {
              provider: providerId,
              apiKey: getDirectApiKeyForBranch(providerId),
              geminiProjectId:
                document.getElementById("gemini-project-id-input")?.value.trim() ||
                state.routing.geminiProjectId ||
                "",
              persist: true,
            }
      );

      if (Array.isArray(res?.endpoints)) {
        state.savedEndpoints = res.endpoints;
      }
      if (res?.directModels) {
        state.directModels = res.directModels;
      }

      renderBranchBindingsGrid();
      onModelsOrRoutingChanged();

      const count = res?.models?.length || 0;
      statusEl.textContent = res?.warning || (count ? `${count} models found.` : "No models found. Enter a model ID manually.");
      statusEl.dataset.tone = res?.warning || !count ? "warning" : "success";
    } catch (err) {
      statusEl.textContent = err.message || "Model polling failed.";
      statusEl.dataset.tone = "error";
    } finally {
      card.disabled = false;
      if (triggerBtn) triggerBtn.textContent = "Poll models";
    }
  }

  async function mutateBranchManualModels(providerId, updater) {
    const card = els.branchGrid.querySelector(`[data-branch-card="${providerId}"]`);
    const boundEp = getBoundEndpoint(providerId);
    const source = boundEp || state.directModels?.[providerId];
    const currentList = source?.manualModels || [];
    const nextList = updater(currentList);
    if (nextList === currentList) {
      showToast("That model is already saved.", { tone: "info" });
      return;
    }
    card.disabled = true;
    try {
      if (boundEp) {
        const res = await patchEndpointModels(boundEp.id, {
          manualModels: nextList,
        });
        if (Array.isArray(res?.endpoints)) {
          state.savedEndpoints = res.endpoints;
        }
      } else {
        const res = await patchDirectModels(providerId, {
          manualModels: nextList,
        });
        if (res?.directModels) {
          state.directModels = res.directModels;
        }
      }
      if (nextList.length > currentList.length) {
        card.querySelector("[data-branch-manual-input]").value = "";
      }
      renderBranchBindingsGrid();
      onModelsOrRoutingChanged();
    } catch (err) {
      showToast(err.message || "Failed to update manual models.", {
        tone: "error",
      });
    } finally {
      card.disabled = false;
    }
  }

  // ── LLM Connections Vault & Conditional Routing Editor ───────────────────

  function populateLlmStaticDropdowns() {
    if (els.llmPreset && els.llmPreset.options.length === 0) {
      els.llmPreset.innerHTML = LLM_PROVIDER_PRESETS.map(
        (p) =>
          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`
      ).join("");
    }
    if (els.llmCustomProtocol && els.llmCustomProtocol.options.length === 0) {
      els.llmCustomProtocol.innerHTML = LLM_CUSTOM_PROTOCOLS.map(
        (p) =>
          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`
      ).join("");
    }
  }

  function renderLlmConditionalRoutingSection(presetId, currentOpts = {}) {
    const preset = getLlmProviderPreset(presetId);
    const isCustom = presetId === "custom";

    const toggles = preset.routingToggles;
    const showPresetToggles = !isCustom && toggles.length > 0;
    els.llmCustomRoutingWrap.hidden = !isCustom;
    els.llmPresetTogglesWrap.hidden = !showPresetToggles;
    els.llmPresetTogglesWrap.querySelector("summary").textContent = `${preset.name} routing options`;

    if (els.llmPresetTogglesList) {
      if (!showPresetToggles) {
        els.llmPresetTogglesList.innerHTML = "";
      } else {
        els.llmPresetTogglesList.innerHTML = toggles
          .map((t) => {
            const checked =
              typeof currentOpts[t.key] === "boolean"
                ? currentOpts[t.key]
                : Boolean(t.defaultValue);
            return `<label class="checkbox-card checkbox-card--compact">
              <input
                type="checkbox"
                class="studio-checkbox"
                data-llm-routing-toggle="${escapeHtml(t.key)}"
                ${checked ? "checked" : ""}
              >
              <span class="checkbox-card-copy">
                <span class="checkbox-card-title">${escapeHtml(t.label)}</span>
                <span class="checkbox-card-desc">${escapeHtml(t.hint)}</span>
              </span>
            </label>`;
          })
          .join("");
      }
    }
  }

  function readLlmRoutingTogglesFromDom(presetId) {
    const preset = getLlmProviderPreset(presetId);
    const out = {};
    for (const t of preset?.routingToggles || []) {
      const box = els.llmPresetTogglesList?.querySelector(
        `[data-llm-routing-toggle="${t.key}"]`
      );
      out[t.key] = box ? Boolean(box.checked) : Boolean(t.defaultValue);
    }
    return out;
  }

  function syncLlmModelSelection() {
    const model = els.llmModelInput.value.trim();
    els.llmPolledSelect.value = model;
    if (els.llmPolledSelect.selectedIndex < 0) els.llmPolledSelect.selectedIndex = 0;
    const pinned = draftLlmManualModels.includes(model);
    els.llmAddManualBtn.disabled = pinned || !model;
    els.llmAddManualBtn.textContent = pinned ? "Pinned" : "Pin";
  }

  function renderLlmPolledAndManualModels() {
    els.llmPolledField.hidden = !draftLlmPolledModels.length;
    els.llmPolledSelect.disabled = !draftLlmPolledModels.length;
    els.llmPolledSelect.innerHTML = modelOptions(draftLlmPolledModels);
    els.llmManualChips.innerHTML = modelChips(draftLlmManualModels);
    syncLlmModelSelection();
  }

  function updateLlmKeyField(preset) {
    const removing = els.llmClearKey.checked;
    const saved = !els.llmClearKeyWrap.hidden;
    els.llmKeyNote.textContent = removing ? "Will be removed" : saved
      ? "Leave blank to keep" : preset.requiresKey ? "" : "Optional";
    els.llmApiKey.disabled = removing;
    els.llmToggleKeyVis.disabled = removing;
    els.llmApiKey.placeholder = removing ? "" : saved ? "Replace saved key" :
      preset.requiresKey ? preset.keyPlaceholder : "API key or token";
    els.llmApiKey.type = "password";
    els.llmToggleKeyVis.textContent = "Show";
  }

  function invalidateLlmTest() {
    editorRevision++;
    els.llmTestResult.textContent = "";
  }

  function resetLlmEditor(presetId = "openai") {
    loadLlmConnectionIntoEditor(null, presetId);
  }

  function loadLlmConnectionIntoEditor(conn, presetId = conn.providerPreset) {
    invalidateLlmTest();
    pollRevision++;
    editingLlmId = conn?.id || "";
    const preset = getLlmProviderPreset(presetId);
    draftLlmPolledModels = conn?.polledModels || [];
    draftLlmPolledAt = conn?.polledModelsAt || null;
    draftLlmManualModels = conn ? [...conn.manualModels] : [];
    els.llmFormTitle.textContent = conn ? `Editing ${conn.name}` : "New connection";
    els.llmResetBtn.textContent = conn ? "Cancel edit" : "Reset";
    els.llmSaveBtn.textContent = conn ? "Save changes" : "Save & activate";
    els.llmName.value = conn?.name || "";
    els.llmPreset.value = preset.id;
    els.llmBaseUrl.value = conn?.baseUrl || preset.defaultBaseUrl;
    lastAutoFilledBaseUrl = conn ? "" : preset.defaultBaseUrl;
    els.llmApiKey.value = "";
    els.llmClearKeyWrap.hidden = !conn?.hasKey;
    els.llmClearKey.checked = false;
    updateLlmKeyField(preset);
    els.llmCustomProtocol.value = conn?.customProtocol || "openai-chat";
    els.llmCustomAuthScheme.value = conn?.authScheme || preset.defaultAuthScheme;
    els.llmModelInput.value = conn?.selectedModel || preset.defaultModel;
    lastAutoFilledModel = conn ? "" : preset.defaultModel;
    els.llmTemp.value = String(conn?.temperature ?? 0.4);
    els.llmMaxTokens.value = String(conn?.maxTokens ?? 2048);
    els.llmPollStatus.dataset.tone = "info";
    els.llmPollStatus.textContent = draftLlmPolledAt
      ? `Last polled at ${formatShortTime(draftLlmPolledAt)}.` : "";
    renderLlmConditionalRoutingSection(preset.id, conn?.routingOptions);
    renderLlmPolledAndManualModels();
  }

  function renderLlmConnectionsList() {
    if (!els.llmList) return;
    els.llmList.innerHTML = state.llmConnections.map((conn) => {
      const active = conn.id === state.activeLlmConnectionId;
      const id = escapeHtml(conn.id);
      const preset = getLlmProviderPreset(conn.providerPreset);
      const provider = conn.providerPreset === "custom" ? conn.customProtocol : preset.name;
      return `<div class="vault-ep-item${active ? " is-active" : ""}" role="group" aria-label="${escapeHtml(conn.name)}">
        <div>
          <strong>${escapeHtml(conn.name)}</strong> · ${escapeHtml(provider)}
          ${conn.selectedModel ? ` · <code>${escapeHtml(conn.selectedModel)}</code>` : ""}
          <div class="vault-ep-meta">${escapeHtml(conn.baseUrl)} · ${conn.hasKey ? `Key: ${escapeHtml(conn.maskedKey)}` : "No key"}</div>
        </div>
        <div class="vault-ep-actions">
          ${active ? `<span class="branch-current">Active</span>` :
            `<button type="button" class="mini-btn" data-llm-activate="${id}">Set active</button>`}
          <button type="button" class="mini-btn" data-llm-edit="${id}">Edit</button>
          <button type="button" class="mini-btn" data-llm-quick-test="${id}">Test</button>
          <button type="button" class="mini-btn mini-btn--danger" data-llm-delete="${id}">Delete</button>
        </div>
        <div class="poll-status-line" aria-live="polite"></div>
      </div>`;
    }).join("");
  }

  function handlePresetDropdownChange() {
    const presetId = els.llmPreset?.value || "openai";
    const preset = getLlmProviderPreset(presetId);

    // Smart-update URL & default model only if empty or previously auto-filled from another preset
    if (els.llmBaseUrl) {
      const cur = els.llmBaseUrl.value.trim();
      if (!cur || cur === lastAutoFilledBaseUrl) {
        els.llmBaseUrl.value = preset.defaultBaseUrl || "";
        lastAutoFilledBaseUrl = preset.defaultBaseUrl || "";
      }
    }
    if (els.llmModelInput) {
      const curModel = els.llmModelInput.value.trim();
      if (!curModel || curModel === lastAutoFilledModel) {
        els.llmModelInput.value = preset.defaultModel || "";
        lastAutoFilledModel = preset.defaultModel || "";
      }
    }
    updateLlmKeyField(preset);
    if (presetId !== "custom") els.llmCustomAuthScheme.value = preset.defaultAuthScheme;
    renderLlmConditionalRoutingSection(presetId);
    syncLlmModelSelection();
  }

  function buildDraftLlmPayload() {
    const providerPreset = els.llmPreset?.value || "openai";
    const preset = getLlmProviderPreset(providerPreset);
    const isCustom = providerPreset === "custom";
    const authScheme = isCustom
      ? els.llmCustomAuthScheme?.value || "bearer"
      : preset.defaultAuthScheme;
    const customProtocol = isCustom
      ? els.llmCustomProtocol?.value || "openai-chat"
      : "openai-chat";
    const routingOptions = isCustom ? {} : readLlmRoutingTogglesFromDom(providerPreset);
    const selectedModel = els.llmModelInput?.value.trim() || "";

    return {
      id: editingLlmId || undefined,
      name: els.llmName?.value.trim() || "",
      providerPreset,
      baseUrl: els.llmBaseUrl?.value.trim() || "",
      authScheme,
      customProtocol,
      routingOptions,
      selectedModel,
      polledModels: draftLlmPolledModels,
      polledModelsAt: draftLlmPolledAt,
      manualModels: draftLlmManualModels,
      temperature: Number(els.llmTemp?.value ?? 0.4),
      maxTokens: Number(els.llmMaxTokens?.value ?? 2048),
      apiKey: els.llmClearKey.checked ? undefined : els.llmApiKey.value.trim() || undefined,
      clearKey: Boolean(els.llmClearKey?.checked),
    };
  }

  async function handlePollLlmModelsClick() {
    const payload = buildDraftLlmPayload();
    const revision = pollRevision;
    if (!payload.baseUrl) {
      showToast("Enter a base URL to poll models.", { tone: "warning" });
      els.llmBaseUrl.focus();
      return;
    }
    const connectionId = payload.clearKey ? undefined : payload.id;
    els.llmPollBtn.disabled = true;
    els.llmPollBtn.textContent = "Polling…";
    els.llmSaveBtn.disabled = true;
    const status = els.llmPollStatus;
    status.textContent = "Checking available models…";
    status.dataset.tone = "info";
    try {
      const res = await pollLlmModels({
        connectionId,
        providerPreset: payload.providerPreset,
        baseUrl: payload.baseUrl,
        authScheme: payload.authScheme,
        customProtocol: payload.customProtocol,
        routingOptions: payload.routingOptions,
        apiKey: payload.apiKey,
        persist: Boolean(connectionId),
      });
      if (connectionId) state.llmConnections = res.connections;
      if (revision !== pollRevision) return;
      draftLlmPolledModels = res.models;
      draftLlmPolledAt = res.polledAt;
      const count = draftLlmPolledModels.length;
      if (count && !els.llmModelInput.value.trim()) {
        els.llmModelInput.value = draftLlmPolledModels[0].id;
        invalidateLlmTest();
      }
      renderLlmPolledAndManualModels();
      status.textContent = res.warning || (count
        ? (connectionId ? "Updated the saved model list." : "Save the connection to keep this list.")
        : "No models found. Enter a model ID manually.");
      status.dataset.tone = res.warning || !count ? "warning" : "success";
    } catch (err) {
      if (revision !== pollRevision) return;
      status.textContent = err.message || "Failed to poll models.";
      status.dataset.tone = "error";
    } finally {
      els.llmPollBtn.disabled = false;
      els.llmPollBtn.textContent = "Poll models";
      els.llmSaveBtn.disabled = false;
    }
  }

  async function handleTestLlmClick(quickTestBtn) {
    const revision = editorRevision;
    const button = quickTestBtn || els.llmTestBtn;
    const status = quickTestBtn
      ? button.closest(".vault-ep-item").querySelector(".poll-status-line")
      : els.llmTestResult;
    const payload = quickTestBtn
      ? { connectionId: quickTestBtn.dataset.llmQuickTest }
      : buildDraftLlmPayload();
    if (!quickTestBtn) {
      if (!payload.baseUrl) {
        showToast("Enter a base URL to test the connection.", { tone: "warning" });
        els.llmBaseUrl.focus();
        return;
      }
      if (!payload.clearKey) payload.connectionId = payload.id;
    }
    button.disabled = true;
    status.textContent = "Testing connection…";
    status.dataset.tone = "info";
    try {
      const res = await testLlmConnectionApi(payload);
      if (!quickTestBtn && revision !== editorRevision) return;
      status.textContent = `Connected in ${res.elapsedMs} ms · ${res.protocol} · ${res.model} · “${res.replyPreview}”`;
      status.dataset.tone = "success";
    } catch (err) {
      if (!quickTestBtn && revision !== editorRevision) return;
      status.textContent = err.hint ? `${err.message} (${err.hint})` : err.message || "Connection test failed.";
      status.dataset.tone = "error";
    } finally {
      button.disabled = false;
    }
  }

  async function handleSaveLlmClick() {
    const payload = buildDraftLlmPayload();
    if (!payload.name) {
      showToast("Enter a connection name.", {
        tone: "warning",
      });
      els.llmName?.focus();
      return;
    }
    if (!payload.baseUrl) {
      showToast("Enter a base URL.", { tone: "warning" });
      els.llmBaseUrl?.focus();
      return;
    }

    els.llmEditor.inert = true;
    els.llmList.inert = true;
    els.llmSaveBtn.textContent = "Saving…";
    try {
      const res = await saveLlmConnection({
        ...payload,
        setActive: !state.activeLlmConnectionId || !editingLlmId,
      });
      if (Array.isArray(res?.connections)) {
        state.llmConnections = res.connections;
      }
      if (typeof res?.activeLlmConnectionId === "string") {
        state.activeLlmConnectionId = res.activeLlmConnectionId;
      }
      renderLlmConnectionsList();
      resetLlmEditor(payload.providerPreset);
      onModelsOrRoutingChanged();
      showToast(
        `Saved connection “${res.connection.name}”.`,
        { tone: "info" }
      );
    } catch (err) {
      els.llmSaveBtn.textContent = editingLlmId ? "Save changes" : "Save & activate";
      showToast(err.message || "Failed to save the connection.", { tone: "error" });
    } finally {
      els.llmEditor.inert = false;
      els.llmList.inert = false;
    }
  }

  function bindEvents() {
    bindSettingsTabs();
    // The connection editors save independently of the surrounding settings form.
    for (const [editor, save] of [[els.vaultEditor, els.vaultSaveBtn], [els.llmEditor, els.llmSaveBtn]]) {
      editor.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing || !event.target.matches("input:not([type=checkbox])")) return;
        event.preventDefault();
        if (event.repeat) return;
        if (event.target === els.llmModelInput) els.llmAddManualBtn.click();
        else save.click();
      });
    }

    // Branch auto-binding grid events
    els.branchGrid?.addEventListener("change", (e) => {
      const bindSel = e.target.closest("[data-branch-bind-select]");
      if (bindSel) {
        handleBranchBindingChange(bindSel.dataset.branchBindSelect, bindSel.value);
        return;
      }
      const polledSel = e.target.closest("[data-branch-polled-select]");
      if (polledSel && polledSel.value) {
        const providerId = polledSel.dataset.branchPolledSelect;
        const modelId = polledSel.value;
        useBranchModel(providerId, modelId);
      }
    });

    els.branchGrid?.addEventListener("click", (e) => {
      const pollBtn = e.target.closest("[data-branch-poll]");
      if (pollBtn) {
        handleBranchPollModels(pollBtn.dataset.branchPoll, pollBtn);
        return;
      }
      const addManualBtn = e.target.closest("[data-branch-add-manual]");
      if (addManualBtn) {
        const providerId = addManualBtn.dataset.branchAddManual;
        const input = els.branchGrid.querySelector(
          `[data-branch-manual-input="${providerId}"]`
        );
        const val = input?.value.trim() || "";
        if (!val || !CUSTOM_MODEL_ID_RE.test(val)) {
          showToast(
            "Enter a valid model ID (letters, numbers, . _ : / @ - only).",
            { tone: "warning" }
          );
          input?.focus();
          return;
        }
        mutateBranchManualModels(providerId, (list) =>
          list.includes(val) ? list : [...list, val]
        );
        return;
      }
      const rmManualBtn = e.target.closest("[data-branch-rm-manual]");
      if (rmManualBtn) {
        const providerId = rmManualBtn.dataset.branchRmManual;
        const modelId = rmManualBtn.dataset.modelId;
        mutateBranchManualModels(providerId, (list) =>
          list.filter((x) => x !== modelId)
        );
        return;
      }
      const useManualBtn = e.target.closest("[data-branch-use-model]");
      if (useManualBtn) {
        const providerId = useManualBtn.dataset.branchUseModel;
        const modelId = useManualBtn.dataset.modelId;
        useBranchModel(providerId, modelId);
      }
    });

    els.branchGrid?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const input = e.target.closest("[data-branch-manual-input]");
      if (!input) return;
      e.preventDefault();
      const providerId = input.dataset.branchManualInput;
      const btn = els.branchGrid.querySelector(
        `[data-branch-add-manual="${providerId}"]`
      );
      btn?.click();
    });

    // LLM Connections list actions
    els.llmList?.addEventListener("click", async (e) => {
      const actBtn = e.target.closest("[data-llm-activate]");
      if (actBtn) {
        const id = actBtn.dataset.llmActivate;
        actBtn.disabled = true;
        try {
          const res = await setActiveLlmConnection(id);
          state.activeLlmConnectionId = res?.activeLlmConnectionId || id;
          renderLlmConnectionsList();
          onModelsOrRoutingChanged();
          showToast("Composer connection updated.", {
            tone: "info",
          });
        } catch (err) {
          actBtn.disabled = false;
          showToast(err.message || "Failed to activate LLM connection.", {
            tone: "error",
          });
        }
        return;
      }
      const editBtn = e.target.closest("[data-llm-edit]");
      if (editBtn) {
        const conn = state.llmConnections.find((c) => c.id === editBtn.dataset.llmEdit);
        if (conn) {
          loadLlmConnectionIntoEditor(conn);
          els.llmName.focus({ preventScroll: true });
          els.llmEditor.scrollIntoView({ block: "start" });
        }
        return;
      }
      const testBtn = e.target.closest("[data-llm-quick-test]");
      if (testBtn) {
        handleTestLlmClick(testBtn);
        return;
      }
      const delBtn = e.target.closest("[data-llm-delete]");
      if (delBtn) {
        const id = delBtn.dataset.llmDelete;
        delBtn.disabled = true;
        try {
          const res = await deleteLlmConnection(id);
          if (Array.isArray(res?.connections)) {
            state.llmConnections = res.connections;
          }
          if (typeof res?.activeLlmConnectionId === "string") {
            state.activeLlmConnectionId = res.activeLlmConnectionId;
          }
          if (editingLlmId === id) {
            resetLlmEditor();
          }
          renderLlmConnectionsList();
          onModelsOrRoutingChanged();
          showToast("Removed LLM connection from server vault.", {
            tone: "info",
          });
        } catch (err) {
          delBtn.disabled = false;
          showToast(err.message || "Failed to delete LLM connection.", {
            tone: "error",
          });
        }
      }
    });

    // LLM Editor events
    els.llmEditor.addEventListener("input", (event) => {
      invalidateLlmTest();
      const field = event.target;
      if (field === els.llmPreset || field === els.llmBaseUrl || field === els.llmApiKey ||
          field === els.llmClearKey || field === els.llmCustomProtocol ||
          field === els.llmCustomAuthScheme || field.hasAttribute("data-llm-routing-toggle")) {
        pollRevision++;
        els.llmPollStatus.textContent = "";
        if (draftLlmPolledModels.length) {
          draftLlmPolledModels = [];
          draftLlmPolledAt = null;
          renderLlmPolledAndManualModels();
        }
      }
    });
    els.llmClearKey.addEventListener("change", () => {
      updateLlmKeyField(getLlmProviderPreset(els.llmPreset.value));
    });
    els.llmPreset?.addEventListener("change", handlePresetDropdownChange);
    els.llmToggleKeyVis?.addEventListener("click", () => {
      if (!els.llmApiKey) return;
      const show = els.llmApiKey.type === "password";
      els.llmApiKey.type = show ? "text" : "password";
      if (els.llmToggleKeyVis) {
        els.llmToggleKeyVis.textContent = show ? "Hide" : "Show";
      }
    });
    els.llmPollBtn?.addEventListener("click", handlePollLlmModelsClick);
    els.llmModelInput.addEventListener("input", syncLlmModelSelection);
    els.llmPolledSelect.addEventListener("change", () => {
      if (els.llmPolledSelect.value) els.llmModelInput.value = els.llmPolledSelect.value;
      syncLlmModelSelection();
    });
    els.llmAddManualBtn?.addEventListener("click", () => {
      const val = els.llmModelInput?.value.trim() || "";
      if (!val || !CUSTOM_MODEL_ID_RE.test(val)) {
        showToast("Enter a valid manual LLM model ID first.", {
          tone: "warning",
        });
        els.llmModelInput?.focus();
        return;
      }
      if (!draftLlmManualModels.includes(val)) {
        draftLlmManualModels.push(val);
        els.llmManualChips.innerHTML = modelChips(draftLlmManualModels);
        syncLlmModelSelection();
      }
    });
    els.llmManualChips?.addEventListener("click", (e) => {
      const useBtn = e.target.closest("[data-llm-use-manual]");
      if (useBtn && els.llmModelInput) {
        els.llmModelInput.value = useBtn.dataset.llmUseManual;
        invalidateLlmTest();
        syncLlmModelSelection();
        return;
      }
      const rmBtn = e.target.closest("[data-llm-rm-manual]");
      if (rmBtn) {
        draftLlmManualModels = draftLlmManualModels.filter(
          (m) => m !== rmBtn.dataset.llmRmManual
        );
        rmBtn.closest(".model-id-chip").remove();
        syncLlmModelSelection();
      }
    });
    els.llmTestBtn?.addEventListener("click", () => handleTestLlmClick());
    els.llmSaveBtn?.addEventListener("click", handleSaveLlmClick);
    els.llmResetBtn?.addEventListener("click", () => resetLlmEditor());
  }

  function init() {
    cacheElements();
    populateLlmStaticDropdowns();
    bindEvents();
    activateTab(activeSettingsTab);
    resetLlmEditor("openai");
    renderAll();
  }

  function renderAll() {
    renderBranchBindingsGrid();
    renderLlmConnectionsList();
  }

  return {
    init,
    renderAll,
    activateTab,
    pollBranch: handleBranchPollModels,
    resetLlmEditor,
  };
}
