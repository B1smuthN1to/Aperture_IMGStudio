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
  updateRoutingAndTokens,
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
  let draftLlmRoutingOptions = {};
  let lastAutoFilledBaseUrl = "";
  let lastAutoFilledModel = "";

  const els = {};

  function cacheElements() {
    els.tabBar = document.getElementById("settings-tabbar");
    els.tabPanels = Array.from(document.querySelectorAll("[data-settings-panel]"));
    els.branchGrid = document.getElementById("branch-bindings-grid");

    // LLM Composer Connections UI
    els.llmList = document.getElementById("llm-connections-list");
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
    if (!tabId) return;
    activeSettingsTab = tabId;
    if (els.tabBar) {
      const tabs = els.tabBar.querySelectorAll("[data-settings-tab]");
      for (const tab of tabs) {
        const isAct = tab.dataset.settingsTab === tabId;
        tab.classList.toggle("is-active", isAct);
        tab.setAttribute("aria-selected", String(isAct));
        tab.tabIndex = isAct ? 0 : -1;
      }
    }
    for (const panel of els.tabPanels) {
      const match = panel.dataset.settingsPanel === tabId;
      panel.hidden = !match;
      if (match) panel.removeAttribute("hidden");
      else panel.setAttribute("hidden", "");
    }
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

  function renderBranchBindingsGrid() {
    if (!els.branchGrid) return;

    els.branchGrid.innerHTML = BRANCH_META.map((branch) => {
      const boundId = state.branchBindings?.[branch.id] || "direct";
      const matchingVaultEps = (state.savedEndpoints || []).filter(
        (ep) => ep.protocolFamily === branch.id
      );
      const boundEp =
        boundId !== "direct"
          ? matchingVaultEps.find((ep) => ep.id === boundId) || null
          : null;

      const modelSource = boundEp
        ? {
            polledModels: boundEp.polledModels || [],
            polledModelsAt: boundEp.polledModelsAt || null,
            manualModels: boundEp.manualModels || [],
          }
        : state.directModels?.[branch.id] || {
            polledModels: [],
            polledModelsAt: null,
            manualModels: [],
          };

      const isCurrentBranch = state.provider === branch.id;
      const selectOpts = [
        `<option value="direct"${!boundEp ? " selected" : ""}>Direct Official ${escapeHtml(
          PROVIDERS[branch.id]?.name || branch.id
        )} API</option>`,
        ...matchingVaultEps.map(
          (ep) =>
            `<option value="${escapeHtml(ep.id)}"${
              boundEp?.id === ep.id ? " selected" : ""
            }>Vault · ${escapeHtml(ep.name)} (${escapeHtml(ep.baseUrl)})</option>`
        ),
      ].join("");

      const polledCount = modelSource.polledModels.length;
      const polledAtText = modelSource.polledModelsAt
        ? ` · polled ${formatShortTime(modelSource.polledModelsAt)}`
        : "";
      const polledSelectOpts =
        polledCount > 0
          ? [
              `<option value="">Polled models (${polledCount}) — click to select…</option>`,
              ...modelSource.polledModels.map((m) => {
                const tag = m.isImageCapable ? "★ " : "";
                return `<option value="${escapeHtml(m.id)}">${tag}${escapeHtml(
                  m.label || m.id
                )}</option>`;
              }),
            ].join("")
          : `<option value="">No polled models yet — click Poll Models</option>`;

      const manualChipsHtml =
        modelSource.manualModels.length > 0
          ? modelSource.manualModels
              .map(
                (mid) => `<span class="model-id-chip">
                  <button type="button" class="model-id-chip-use" data-branch-use-model="${escapeHtml(
                    branch.id
                  )}" data-model-id="${escapeHtml(mid)}" title="Use model ${escapeHtml(
                  mid
                )}">${escapeHtml(mid)}</button>
                  <button type="button" class="model-id-chip-rm" data-branch-rm-manual="${escapeHtml(
                    branch.id
                  )}" data-model-id="${escapeHtml(mid)}" aria-label="Remove manual model ${escapeHtml(
                  mid
                )}">×</button>
                </span>`
              )
              .join("")
          : `<span class="micro-field-label">No manual model IDs saved for this connection.</span>`;

      return `<div class="branch-binding-card${
        isCurrentBranch ? " is-active-branch" : ""
      }" data-branch-card="${escapeHtml(branch.id)}">
        <div class="branch-card-header">
          <div class="branch-card-title">
            <span class="provider-dot ${branch.dotClass}" aria-hidden="true"></span>
            <strong>${escapeHtml(branch.label)} Branch</strong>
            ${
              isCurrentBranch
                ? `<span class="quota-source-pill is-verified">Active Branch</span>`
                : ""
            }
          </div>
          <button type="button" class="mini-btn" data-branch-poll="${escapeHtml(
            branch.id
          )}">Poll Models</button>
        </div>

        <div class="form-field">
          <label class="micro-field-label" for="branch-bind-select-${escapeHtml(
            branch.id
          )}">Assigned Connection (auto-activates when switching to ${escapeHtml(
        branch.label
      )})</label>
          <select id="branch-bind-select-${escapeHtml(
            branch.id
          )}" class="select-input select-input--compact" data-branch-bind-select="${escapeHtml(
        branch.id
      )}">
            ${selectOpts}
          </select>
        </div>

        <div class="branch-models-row">
          <div class="form-field">
            <label class="micro-field-label" for="branch-polled-select-${escapeHtml(
              branch.id
            )}">Polled Models (${polledCount}${escapeHtml(polledAtText)})</label>
            <select id="branch-polled-select-${escapeHtml(
              branch.id
            )}" class="select-input select-input--compact" data-branch-polled-select="${escapeHtml(
        branch.id
      )}"${polledCount === 0 ? " disabled" : ""}>
              ${polledSelectOpts}
            </select>
          </div>
          <div class="form-field">
            <label class="micro-field-label" for="branch-manual-input-${escapeHtml(
              branch.id
            )}">Add Manual Model ID</label>
            <div class="masked-input-group">
              <input
                type="text"
                id="branch-manual-input-${escapeHtml(branch.id)}"
                class="text-input mono-input text-input--compact"
                placeholder="e.g. custom-model-v2"
                data-branch-manual-input="${escapeHtml(branch.id)}"
                spellcheck="false"
              >
              <button type="button" class="mini-btn" data-branch-add-manual="${escapeHtml(
                branch.id
              )}">Add</button>
            </div>
          </div>
        </div>

        <div class="model-chip-row">${manualChipsHtml}</div>
        <div class="poll-status-line" data-branch-poll-status="${escapeHtml(
          branch.id
        )}" aria-live="polite"></div>
      </div>`;
    }).join("");
  }

  async function handleBranchBindingChange(providerId, targetVal) {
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
          ? `Bound ${PROVIDERS[providerId]?.name} branch → Vault "${ep.name}".`
          : `Bound ${PROVIDERS[providerId]?.name} branch → Direct Official API.`,
        { tone: "info" }
      );
    } catch (err) {
      showToast(err.message || "Failed to update branch connection binding.", {
        tone: "error",
      });
      renderBranchBindingsGrid();
    }
  }

  async function handleBranchPollModels(providerId, triggerBtn) {
    const boundId = state.branchBindings?.[providerId] || "direct";
    const boundEp =
      boundId !== "direct"
        ? state.savedEndpoints.find(
            (e) => e.id === boundId && e.protocolFamily === providerId
          )
        : null;

    const statusEl = els.branchGrid?.querySelector(
      `[data-branch-poll-status="${providerId}"]`
    );
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "Polling…";
    }
    if (statusEl) {
      statusEl.textContent = "Querying upstream /models catalog…";
      statusEl.dataset.tone = "info";
    }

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

      const freshStatus = els.branchGrid?.querySelector(
        `[data-branch-poll-status="${providerId}"]`
      );
      const count = Array.isArray(res?.models) ? res.models.length : 0;
      const summary = res?.warning
        ? `${count} models loaded — ${res.warning}`
        : `Discovered ${count} models from ${res?.resolvedUrl || "endpoint"}.`;
      if (freshStatus) {
        freshStatus.textContent = summary;
        freshStatus.dataset.tone = res?.warning ? "warning" : "success";
      }
      showToast(
        `Polled ${count} ${PROVIDERS[providerId]?.name} models.`,
        { tone: res?.warning ? "warning" : "info" }
      );
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err.message || "Model polling failed.";
        statusEl.dataset.tone = "error";
      }
      showToast(err.message || "Model polling failed.", { tone: "error" });
    } finally {
      if (triggerBtn && document.contains(triggerBtn)) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = "Poll Models";
      }
    }
  }

  async function mutateBranchManualModels(providerId, updater) {
    const boundId = state.branchBindings?.[providerId] || "direct";
    const boundEp =
      boundId !== "direct"
        ? state.savedEndpoints.find(
            (e) => e.id === boundId && e.protocolFamily === providerId
          )
        : null;

    const currentList = boundEp
      ? [...(boundEp.manualModels || [])]
      : [...(state.directModels?.[providerId]?.manualModels || [])];

    const nextList = updater(currentList);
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
      renderBranchBindingsGrid();
      onModelsOrRoutingChanged();
    } catch (err) {
      showToast(err.message || "Failed to update manual models.", {
        tone: "error",
      });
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

    // Strictly show ONLY custom dropdowns when Custom is selected;
    // otherwise show ONLY the endpoint-specific routing toggles for the selected preset!
    if (els.llmCustomRoutingWrap) {
      els.llmCustomRoutingWrap.hidden = !isCustom;
      if (isCustom) els.llmCustomRoutingWrap.removeAttribute("hidden");
      else els.llmCustomRoutingWrap.setAttribute("hidden", "");
    }

    const toggles = preset?.routingToggles || [];
    const showPresetToggles = !isCustom && toggles.length > 0;
    if (els.llmPresetTogglesWrap) {
      els.llmPresetTogglesWrap.hidden = !showPresetToggles;
      if (showPresetToggles) els.llmPresetTogglesWrap.removeAttribute("hidden");
      else els.llmPresetTogglesWrap.setAttribute("hidden", "");
    }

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

  function renderLlmPolledAndManualModels() {
    if (els.llmPolledSelect) {
      const count = draftLlmPolledModels.length;
      const curModel = els.llmModelInput?.value.trim() || "";
      if (count === 0) {
        els.llmPolledSelect.innerHTML = `<option value="">Click "Poll Models" to discover models…</option>`;
        els.llmPolledSelect.disabled = true;
      } else {
        els.llmPolledSelect.disabled = false;
        els.llmPolledSelect.innerHTML = [
          `<option value="">Select from ${count} polled models…</option>`,
          ...draftLlmPolledModels.map((m) => {
            const sel = m.id === curModel ? " selected" : "";
            return `<option value="${escapeHtml(m.id)}"${sel}>${escapeHtml(
              m.label || m.id
            )}</option>`;
          }),
        ].join("");
      }
    }

    if (els.llmManualChips) {
      if (draftLlmManualModels.length === 0) {
        els.llmManualChips.innerHTML = `<span class="micro-field-label">Manual model presets appear here for 1-click switching.</span>`;
      } else {
        els.llmManualChips.innerHTML = draftLlmManualModels
          .map(
            (mid) => `<span class="model-id-chip">
              <button type="button" class="model-id-chip-use" data-llm-use-manual="${escapeHtml(
                mid
              )}">${escapeHtml(mid)}</button>
              <button type="button" class="model-id-chip-rm" data-llm-rm-manual="${escapeHtml(
                mid
              )}" aria-label="Remove manual LLM model ${escapeHtml(mid)}">×</button>
            </span>`
          )
          .join("");
      }
    }
  }

  function resetLlmEditor(presetId = "openai") {
    editingLlmId = "";
    const preset = getLlmProviderPreset(presetId);
    draftLlmPolledModels = [];
    draftLlmManualModels = [];
    draftLlmRoutingOptions = {};
    for (const t of preset.routingToggles || []) {
      draftLlmRoutingOptions[t.key] = Boolean(t.defaultValue);
    }

    if (els.llmFormTitle) els.llmFormTitle.textContent = "Add LLM Prompt Composer Connection";
    if (els.llmName) els.llmName.value = "";
    if (els.llmPreset) els.llmPreset.value = preset.id;
    if (els.llmBaseUrl) els.llmBaseUrl.value = preset.defaultBaseUrl || "";
    lastAutoFilledBaseUrl = preset.defaultBaseUrl || "";
    if (els.llmApiKey) {
      els.llmApiKey.value = "";
      els.llmApiKey.type = "password";
      els.llmApiKey.placeholder = preset.keyPlaceholder || "API Key";
    }
    if (els.llmClearKeyWrap) els.llmClearKeyWrap.hidden = true;
    if (els.llmClearKey) els.llmClearKey.checked = false;
    if (els.llmCustomProtocol) els.llmCustomProtocol.value = "openai-chat";
    if (els.llmCustomAuthScheme) els.llmCustomAuthScheme.value = preset.defaultAuthScheme || "bearer";
    if (els.llmModelInput) els.llmModelInput.value = preset.defaultModel || "";
    lastAutoFilledModel = preset.defaultModel || "";
    if (els.llmTemp) els.llmTemp.value = "0.4";
    if (els.llmMaxTokens) els.llmMaxTokens.value = "2048";
    if (els.llmPollStatus) els.llmPollStatus.textContent = "";
    if (els.llmTestResult) els.llmTestResult.textContent = "";
    if (els.llmSaveBtn) els.llmSaveBtn.textContent = "Seal & Save LLM Connection";

    renderLlmConditionalRoutingSection(preset.id, draftLlmRoutingOptions);
    renderLlmPolledAndManualModels();
  }

  function loadLlmConnectionIntoEditor(conn) {
    if (!conn) return;
    editingLlmId = conn.id;
    const preset = getLlmProviderPreset(conn.providerPreset);
    draftLlmPolledModels = Array.isArray(conn.polledModels) ? [...conn.polledModels] : [];
    draftLlmManualModels = Array.isArray(conn.manualModels) ? [...conn.manualModels] : [];
    draftLlmRoutingOptions = { ...(conn.routingOptions || {}) };

    if (els.llmFormTitle) {
      els.llmFormTitle.textContent = `Editing LLM Connection: ${conn.name}`;
    }
    if (els.llmName) els.llmName.value = conn.name || "";
    if (els.llmPreset) els.llmPreset.value = conn.providerPreset || "custom";
    if (els.llmBaseUrl) els.llmBaseUrl.value = conn.baseUrl || "";
    lastAutoFilledBaseUrl = "";
    if (els.llmApiKey) {
      els.llmApiKey.value = "";
      els.llmApiKey.type = "password";
      els.llmApiKey.placeholder = conn.hasKey
        ? `Saved (${conn.maskedKey}) — leave blank to keep`
        : preset.keyPlaceholder || "Enter API key";
    }
    if (els.llmClearKeyWrap) {
      els.llmClearKeyWrap.hidden = !conn.hasKey;
      if (conn.hasKey) els.llmClearKeyWrap.removeAttribute("hidden");
      else els.llmClearKeyWrap.setAttribute("hidden", "");
    }
    if (els.llmClearKey) els.llmClearKey.checked = false;
    if (els.llmCustomProtocol) els.llmCustomProtocol.value = conn.customProtocol || "openai-chat";
    if (els.llmCustomAuthScheme) els.llmCustomAuthScheme.value = conn.authScheme || preset.defaultAuthScheme;
    if (els.llmModelInput) els.llmModelInput.value = conn.selectedModel || "";
    lastAutoFilledModel = "";
    if (els.llmTemp) els.llmTemp.value = String(conn.temperature ?? 0.4);
    if (els.llmMaxTokens) els.llmMaxTokens.value = String(conn.maxTokens ?? 2048);
    if (els.llmPollStatus) {
      els.llmPollStatus.textContent = conn.polledModelsAt
        ? `${draftLlmPolledModels.length} cached models (polled ${formatShortTime(
            conn.polledModelsAt
          )})`
        : "";
    }
    if (els.llmTestResult) els.llmTestResult.textContent = "";
    if (els.llmSaveBtn) els.llmSaveBtn.textContent = "Update LLM Connection";

    renderLlmConditionalRoutingSection(conn.providerPreset, draftLlmRoutingOptions);
    renderLlmPolledAndManualModels();
  }

  function renderLlmConnectionsList() {
    if (!els.llmList) return;
    const list = state.llmConnections || [];
    const activeId = state.activeLlmConnectionId || "";

    if (list.length === 0) {
      els.llmList.innerHTML = `<span class="micro-field-label">No LLM Prompt Composer connections configured yet. Add OpenAI, Gemini, Claude, OpenRouter, DeepSeek, Ollama, or a Custom endpoint below.</span>`;
      return;
    }

    els.llmList.innerHTML = list
      .map((conn) => {
        const isAct = conn.id === activeId;
        const preset = getLlmProviderPreset(conn.providerPreset);
        const routeBadge =
          conn.providerPreset === "custom"
            ? conn.customProtocol
            : Object.entries(conn.routingOptions || {})
                .filter(([, v]) => v === true)
                .map(([k]) => k)
                .slice(0, 2)
                .join(", ") || "standard";

        return `<div class="vault-ep-item${isAct ? " is-active" : ""}">
          <div>
            <strong>${escapeHtml(conn.name)}</strong>
            <span class="quota-source-pill is-verified">${escapeHtml(preset.name)}</span>
            ${
              conn.selectedModel
                ? `<span class="quota-source-pill mono">${escapeHtml(conn.selectedModel)}</span>`
                : ""
            }
            <div class="vault-ep-meta">${escapeHtml(conn.baseUrl)} · Route: ${escapeHtml(
          routeBadge
        )} · Key: ${escapeHtml(conn.hasKey ? conn.maskedKey : "None")}</div>
          </div>
          <div class="vault-ep-actions">
            <button type="button" class="mini-btn${
              isAct ? " is-accent-btn" : ""
            }" data-llm-activate="${escapeHtml(conn.id)}">${
          isAct ? "Active" : "Set Active"
        }</button>
            <button type="button" class="mini-btn" data-llm-edit="${escapeHtml(
              conn.id
            )}">Edit</button>
            <button type="button" class="mini-btn" data-llm-quick-test="${escapeHtml(
              conn.id
            )}">Test</button>
            <button type="button" class="mini-btn mini-btn--danger" data-llm-delete="${escapeHtml(
              conn.id
            )}">Delete</button>
          </div>
        </div>`;
      })
      .join("");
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
    if (els.llmApiKey && !editingLlmId) {
      els.llmApiKey.placeholder = preset.keyPlaceholder || "API key";
    }
    if (els.llmCustomAuthScheme && presetId !== "custom") {
      els.llmCustomAuthScheme.value = preset.defaultAuthScheme || "bearer";
    }

    draftLlmRoutingOptions = {};
    for (const t of preset.routingToggles || []) {
      draftLlmRoutingOptions[t.key] = Boolean(t.defaultValue);
    }
    renderLlmConditionalRoutingSection(presetId, draftLlmRoutingOptions);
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
      manualModels: draftLlmManualModels,
      temperature: Number(els.llmTemp?.value ?? 0.4),
      maxTokens: Number(els.llmMaxTokens?.value ?? 2048),
      apiKey: els.llmApiKey?.value.trim() || undefined,
      clearKey: Boolean(els.llmClearKey?.checked),
    };
  }

  async function handlePollLlmModelsClick() {
    const payload = buildDraftLlmPayload();
    if (!payload.baseUrl) {
      showToast("Enter the LLM Endpoint Base URL before polling models.", {
        tone: "warning",
      });
      els.llmBaseUrl?.focus();
      return;
    }

    if (els.llmPollBtn) {
      els.llmPollBtn.disabled = true;
      els.llmPollBtn.textContent = "Polling…";
    }
    if (els.llmPollStatus) {
      els.llmPollStatus.textContent = "Polling models from LLM endpoint…";
      els.llmPollStatus.dataset.tone = "info";
    }

    try {
      const res = await pollLlmModels({
        connectionId: editingLlmId || undefined,
        providerPreset: payload.providerPreset,
        baseUrl: payload.baseUrl,
        authScheme: payload.authScheme,
        customProtocol: payload.customProtocol,
        routingOptions: payload.routingOptions,
        apiKey: payload.apiKey,
        persist: Boolean(editingLlmId),
      });

      draftLlmPolledModels = Array.isArray(res?.models) ? res.models : [];
      if (Array.isArray(res?.connections)) {
        state.llmConnections = res.connections;
      }
      if (
        els.llmModelInput &&
        !els.llmModelInput.value.trim() &&
        draftLlmPolledModels.length > 0
      ) {
        els.llmModelInput.value = draftLlmPolledModels[0].id;
      }
      renderLlmPolledAndManualModels();
      renderLlmConnectionsList();

      if (els.llmPollStatus) {
        els.llmPollStatus.textContent = res?.warning
          ? `${draftLlmPolledModels.length} models — ${res.warning}`
          : `Discovered ${draftLlmPolledModels.length} models from ${res?.resolvedUrl || "endpoint"}.`;
        els.llmPollStatus.dataset.tone = res?.warning ? "warning" : "success";
      }
      showToast(
        `Discovered ${draftLlmPolledModels.length} LLM models.`,
        { tone: "info" }
      );
    } catch (err) {
      if (els.llmPollStatus) {
        els.llmPollStatus.textContent = err.message || "Failed to poll LLM models.";
        els.llmPollStatus.dataset.tone = "error";
      }
      showToast(err.message || "Failed to poll LLM models.", { tone: "error" });
    } finally {
      if (els.llmPollBtn) {
        els.llmPollBtn.disabled = false;
        els.llmPollBtn.textContent = "Poll Models";
      }
    }
  }

  async function handleTestLlmClick(overrideConnectionId = "") {
    const payload = overrideConnectionId
      ? { connectionId: overrideConnectionId }
      : {
          ...buildDraftLlmPayload(),
          connectionId: editingLlmId || undefined,
        };

    if (!overrideConnectionId && !payload.baseUrl) {
      showToast("Enter the LLM Endpoint Base URL before testing.", {
        tone: "warning",
      });
      return;
    }

    if (els.llmTestBtn) els.llmTestBtn.disabled = true;
    if (els.llmTestResult) {
      els.llmTestResult.textContent = "Testing live LLM handshake…";
      els.llmTestResult.dataset.tone = "info";
    }

    try {
      const res = await testLlmConnectionApi(payload);
      const msg = `Connected (${res.protocol}, ${res.elapsedMs}ms) · Model: ${res.model} · Reply: "${res.replyPreview}"`;
      if (els.llmTestResult) {
        els.llmTestResult.textContent = msg;
        els.llmTestResult.dataset.tone = "success";
      }
      showToast(`LLM Connection OK (${res.elapsedMs}ms)`, { tone: "info" });
    } catch (err) {
      const msg = err.hint ? `${err.message} (${err.hint})` : err.message || "LLM connection test failed.";
      if (els.llmTestResult) {
        els.llmTestResult.textContent = msg;
        els.llmTestResult.dataset.tone = "error";
      }
      showToast(err.message || "LLM connection test failed.", { tone: "error" });
    } finally {
      if (els.llmTestBtn) els.llmTestBtn.disabled = false;
    }
  }

  async function handleSaveLlmClick() {
    const payload = buildDraftLlmPayload();
    if (!payload.name) {
      showToast("Enter a name for the LLM connection (e.g. Claude Sonnet Composer).", {
        tone: "warning",
      });
      els.llmName?.focus();
      return;
    }
    if (!payload.baseUrl) {
      showToast("Enter the LLM Endpoint Base URL.", { tone: "warning" });
      els.llmBaseUrl?.focus();
      return;
    }

    if (els.llmSaveBtn) els.llmSaveBtn.disabled = true;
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
        `Sealed LLM connection "${res?.connection?.name || payload.name}" in Server AES-256-GCM Vault.`,
        { tone: "info" }
      );
    } catch (err) {
      showToast(err.message || "Failed to save LLM connection.", { tone: "error" });
    } finally {
      if (els.llmSaveBtn) els.llmSaveBtn.disabled = false;
    }
  }

  function bindEvents() {
    // Tab switching
    els.tabBar?.addEventListener("click", (e) => {
      const tab = e.target.closest("[data-settings-tab]");
      if (!tab) return;
      activateTab(tab.dataset.settingsTab);
    });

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
        selectModel(modelId, providerId);
        onModelsOrRoutingChanged();
        showToast(`Selected polled model "${modelId}".`, { tone: "info" });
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
        if (input) input.value = "";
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
        selectModel(modelId, providerId);
        onModelsOrRoutingChanged();
        showToast(`Selected manual model "${modelId}".`, { tone: "info" });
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
        try {
          const res = await setActiveLlmConnection(id);
          state.activeLlmConnectionId = res?.activeLlmConnectionId || id;
          renderLlmConnectionsList();
          onModelsOrRoutingChanged();
          showToast("Updated active LLM Prompt Composer connection.", {
            tone: "info",
          });
        } catch (err) {
          showToast(err.message || "Failed to activate LLM connection.", {
            tone: "error",
          });
        }
        return;
      }
      const editBtn = e.target.closest("[data-llm-edit]");
      if (editBtn) {
        const conn = state.llmConnections.find((c) => c.id === editBtn.dataset.llmEdit);
        if (conn) loadLlmConnectionIntoEditor(conn);
        return;
      }
      const testBtn = e.target.closest("[data-llm-quick-test]");
      if (testBtn) {
        handleTestLlmClick(testBtn.dataset.llmQuickTest);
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
    els.llmPolledSelect?.addEventListener("change", () => {
      if (els.llmPolledSelect.value && els.llmModelInput) {
        els.llmModelInput.value = els.llmPolledSelect.value;
      }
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
        renderLlmPolledAndManualModels();
      }
    });
    els.llmManualChips?.addEventListener("click", (e) => {
      const useBtn = e.target.closest("[data-llm-use-manual]");
      if (useBtn && els.llmModelInput) {
        els.llmModelInput.value = useBtn.dataset.llmUseManual;
        return;
      }
      const rmBtn = e.target.closest("[data-llm-rm-manual]");
      if (rmBtn) {
        draftLlmManualModels = draftLlmManualModels.filter(
          (m) => m !== rmBtn.dataset.llmRmManual
        );
        renderLlmPolledAndManualModels();
      }
    });
    els.llmTestBtn?.addEventListener("click", () => handleTestLlmClick(""));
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
