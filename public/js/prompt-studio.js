/**
 * Aperture AI Image Studio — Prompt Studio Slide-Over Drawer
 *
 * Dual-tab workspace docked to the right viewport edge:
 *   1. AI Prompt Composer — Leverages saved LLM connections, NovelAI V5 guides
 *      (v12 instructions, UC presets, artist shortlist, positioning), specialist
 *      skills, verified Danbooru/Gelbooru tag retrieval, deterministic V5 linter,
 *      per-field Apply/Append controls, and 1-step Undo rollback.
 *   2. Tag Wiki Catalog — Instant searchable browser across all 20 categories
 *      (457 verified Danbooru & Gelbooru tags) + V5 renames & pitfalls, with
 *      dedup-aware toggle insertion into Base Prompt, UC, or Character C1..Cn.
 */

import {
  TAG_CATALOG_META,
  TAG_CATEGORIES,
  searchTagCatalog,
} from "/shared/tag-catalog.js";
import {
  NAI_V5_UC_PRESETS,
  sanitizeNovelAiCoordinate,
} from "/shared/novelai-presets.js";
import {
  fetchComposerSkills,
  composePromptApi,
  lintPromptApi,
} from "./api.js";

const WIKI_PAGE_SIZE = 32;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inferTargetPresetFromStudio(provider, model) {
  const p = String(provider || "").toLowerCase();
  const m = String(model || "").toLowerCase();
  if (p === "gemini" || m.includes("gemini")) return "gemini-image-director";
  if (p === "openai" || m.includes("gpt-image") || m.includes("dall-e")) {
    return "openai-image-director";
  }
  if (m.includes("4-5") || m.includes("4.5")) return "novelai-v45-compiler";
  return "novelai-v5-compiler";
}

function parseTagSet(text) {
  const set = new Set();
  for (const part of String(text || "").split(",")) {
    const clean = part.trim().toLowerCase();
    if (clean) set.add(clean);
  }
  return set;
}

function toggleTagInCommaString(currentText, rawTag) {
  const tag = String(rawTag || "").trim();
  if (!tag) return currentText;

  const parts = String(currentText || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const lowerTarget = tag.toLowerCase();
  const existingIdx = parts.findIndex((p) => p.toLowerCase() === lowerTarget);

  if (existingIdx >= 0) parts.splice(existingIdx, 1);
  else parts.push(tag);
  return parts.join(", ");
}

function appendCommaText(existing, addition) {
  const a = String(existing || "").trim();
  const b = String(addition || "").trim();
  if (!b) return a;
  if (!a) return b;
  const sep = /[.!?]$/.test(a) ? " " : ", ";
  return `${a.replace(/,\s*$/, "")}${sep}${b}`;
}

export function createPromptStudioController({
  state,
  getModelCapabilities,
  selectProvider,
  selectModel,
  renderAllCapabilityControls,
  setComposerPrompt,
  openLlmSettings,
  onCharactersApplied,
}) {
  let isOpenState = false;
  let activeTab = "composer"; // "composer" | "wiki"
  let composerMode = "compile"; // "compile" | "refine" | "diagnose"
  let targetPinnedByUser = false;
  let autoDetectSkills = true;
  const selectedSkills = new Set();
  let skillsMeta = null;
  let loadingSkills = false;
  let lastActiveLlmId = "";
  let operation = "";
  let lastComposeResponse = null;
  let undoSnapshot = null;

  // Tag Wiki state
  let wikiQuery = "";
  let wikiMatches = null;
  let wikiStart = 0;
  let wikiShowPitfalls = false;
  let wikiTarget = "base"; // "base" | "uc" | "char:0" | ...
  let lastTriggerEl = null;

  const els = {};

  function cacheDom() {
    els.backdrop = document.getElementById("prompt-studio-backdrop");
    els.drawer = document.getElementById("prompt-studio-drawer");
    els.closeBtn = document.getElementById("close-prompt-studio-btn");
    els.openComposerBtn = document.getElementById("open-composer-btn");
    els.openTagWikiBtn = document.getElementById("open-tag-wiki-btn");

    els.tabComposerBtn = document.getElementById("studio-tab-composer");
    els.tabWikiBtn = document.getElementById("studio-tab-wiki");
    els.panelComposer = document.getElementById("studio-panel-composer");
    els.panelWiki = document.getElementById("studio-panel-wiki");

    // Composer DOM
    els.kbRibbon = document.getElementById("composer-kb-ribbon");
    els.llmSelect = document.getElementById("composer-llm-select");
    els.connection = document.getElementById("composer-connection");
    els.configLlmBtn = document.getElementById("composer-config-llm-btn");
    els.noLlmBanner = document.getElementById("composer-no-llm-banner");
    els.options = document.getElementById("composer-options");
    els.optionsSummary = document.getElementById("composer-options-summary");
    els.lintGuidance = document.getElementById("composer-lint-guidance");
    els.modeBar = document.getElementById("composer-mode-bar");
    els.targetSelect = document.getElementById("composer-target-select");
    els.depthSelect = document.getElementById("composer-depth-select");
    els.autoSkillsChk = document.getElementById("composer-auto-skills-chk");
    els.skillsChips = document.getElementById("composer-skills-chips");
    els.ideaLabel = document.getElementById("composer-idea-label");
    els.ideaInput = document.getElementById("composer-idea-input");
    els.runBtn = document.getElementById("composer-run-btn");
    els.lintBtn = document.getElementById("composer-lint-btn");
    els.statusMsg = document.getElementById("composer-status-msg");
    els.resultPanel = document.getElementById("composer-result-panel");
    els.resultTitle = document.getElementById("composer-result-title");
    els.resultMeta = document.getElementById("composer-result-meta");
    els.resultNotes = document.getElementById("composer-result-notes");
    els.resultCards = document.getElementById("composer-result-cards");
    els.applyAllBtn = document.getElementById("composer-apply-all-btn");
    els.undoBtn = document.getElementById("composer-undo-btn");

    // Tag Wiki DOM
    els.wikiTargetSelect = document.getElementById("tag-wiki-target-select");
    els.wikiCountBadge = document.getElementById("tag-wiki-count-badge");
    els.wikiSearchInput = document.getElementById("tag-wiki-search");
    els.wikiClearBtn = document.getElementById("tag-wiki-clear-btn");
    els.wikiPitfallsBtn = document.getElementById("tag-wiki-pitfalls-btn");
    els.wikiPitfallsLabel = document.getElementById("tag-wiki-pitfalls-label");
    els.wikiCategory = document.getElementById("tag-wiki-categories");
    els.wikiPrevBtn = document.getElementById("tag-wiki-prev-btn");
    els.wikiNextBtn = document.getElementById("tag-wiki-next-btn");
    els.wikiResults = document.getElementById("tag-wiki-results");
  }

  function isOpen() {
    return isOpenState;
  }

  function updateTriggerAria() {
    els.openComposerBtn?.setAttribute(
      "aria-expanded",
      String(isOpenState && activeTab === "composer")
    );
    els.openTagWikiBtn?.setAttribute(
      "aria-expanded",
      String(isOpenState && activeTab === "wiki")
    );
  }

  function setTab(tabName) {
    activeTab = tabName === "wiki" ? "wiki" : "composer";
    const isComp = activeTab === "composer";

    els.tabComposerBtn?.classList.toggle("is-active", isComp);
    els.tabComposerBtn?.setAttribute("aria-selected", String(isComp));
    els.tabWikiBtn?.classList.toggle("is-active", !isComp);
    els.tabWikiBtn?.setAttribute("aria-selected", String(!isComp));
    els.tabComposerBtn.tabIndex = isComp ? 0 : -1;
    els.tabWikiBtn.tabIndex = isComp ? -1 : 0;

    if (els.panelComposer) els.panelComposer.hidden = !isComp;
    if (els.panelWiki) els.panelWiki.hidden = isComp;

    syncFromState();
    if (isComp && !skillsMeta && !loadingSkills) hydrateSkillsMetadata();
    updateTriggerAria();
  }

  function open(tabName = "composer") {
    if (!isOpenState) lastTriggerEl = tabName === "wiki" ? els.openTagWikiBtn : els.openComposerBtn;

    isOpenState = true;
    els.backdrop.hidden = false;
    els.drawer.hidden = false;
    setTab(tabName);
    window.requestAnimationFrame(() => {
      if (!isOpenState) return;
      if (activeTab === "wiki") {
        els.wikiSearchInput?.focus();
      } else {
        els.ideaInput?.focus();
      }
    });
  }

  function close() {
    if (!isOpenState) return;
    isOpenState = false;
    els.backdrop.hidden = true;
    els.drawer.hidden = true;
    updateTriggerAria();
    lastTriggerEl.focus();
    lastTriggerEl = null;
  }

  // ─── Composer Knowledge Base & Connection Sync ──────────────────────────

  async function hydrateSkillsMetadata() {
    loadingSkills = true;
    try {
      const data = await fetchComposerSkills();
      if (!data?.ok) return;
      skillsMeta = data;
      const kb = data.knowledgeBase;
      if (kb) {
        els.kbRibbon.textContent = `${kb.totalDocs} V5 guides (${kb.totalSections} sections) · ${kb.totalTags} Danbooru/Gelbooru entries`;
      }
      const focusedSkill = document.activeElement?.dataset.skillId;
      renderSkillsChips();
      if (focusedSkill) els.skillsChips.querySelector(`[data-skill-id="${CSS.escape(focusedSkill)}"]`)?.focus();
    } catch {
      // Local skill choices remain available without guide metadata.
    } finally {
      loadingSkills = false;
    }
  }

  function renderSkillsChips() {
    if (!els.skillsChips) return;
    const list = skillsMeta?.specialistSkills || [
      { id: "positioning-multi-char", name: "Multi-Char & Positions" },
      { id: "artist-style-blending", name: "Artist & Style Blending" },
      { id: "text-speech-bubbles", name: "Text & Speech Bubbles" },
      { id: "comic-multipanel", name: "Comic & Multi-Panel" },
      { id: "uc-diagnose-refine", name: "UC & 29-Point Diagnostics" },
      { id: "precise-ref-inpaint", name: "Precise Ref & Inpaint" },
      { id: "transparent-rgba", name: "Native RGBA Alpha" },
    ];

    els.skillsChips.innerHTML = list
      .map((skill) => {
        const active = selectedSkills.has(skill.id);
        return `
          <button
            type="button"
            class="composer-skill-chip ${active ? "is-active" : ""}"
            data-skill-id="${escapeHtml(skill.id)}"
            aria-pressed="${String(active)}"
            title="${escapeHtml(skill.description || skill.name)}"
          >${escapeHtml(skill.name)}</button>
        `;
      })
      .join("");
  }

  function syncLlmConnectionsUI() {
    const conns = state.llmConnections || [];
    const hasConns = conns.length > 0;
    const activeId = state.activeLlmConnectionId || "";
    // Keep a local selection across unrelated studio updates, but follow Settings
    // when a new connection becomes active.
    const preferredId = activeId === lastActiveLlmId ? els.llmSelect.value : activeId;
    lastActiveLlmId = activeId;
    els.connection.hidden = !hasConns;
    els.noLlmBanner.hidden = hasConns;
    els.runBtn.hidden = !hasConns;
    els.configLlmBtn.classList.toggle("btn-primary", !hasConns);
    els.configLlmBtn.classList.toggle("btn-secondary", hasConns);
    els.configLlmBtn.textContent = hasConns ? "Manage LLM" : "Set up LLM";
    els.llmSelect.innerHTML = conns
      .map((c) => {
        const label = `${c.name} (${c.selectedModel || c.providerPreset})`;
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(label)}</option>`;
      })
      .join("");
    if (hasConns) {
      els.llmSelect.value = conns.find((c) => c.id === preferredId)?.id ||
        conns.find((c) => c.id === activeId)?.id || conns[0].id;
    }
  }

  function updateOptionsSummary() {
    els.optionsSummary.textContent = els.targetSelect.selectedOptions[0].textContent;
    els.lintGuidance.hidden = els.targetSelect.value.startsWith("novelai");
  }

  function setComposerMode(mode) {
    composerMode = ["compile", "refine", "diagnose"].includes(mode) ? mode : "compile";
    els.modeBar?.querySelectorAll("[data-composer-mode]").forEach((btn) => {
      const isAct = btn.dataset.composerMode === composerMode;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-pressed", String(isAct));
    });

    const refine = composerMode === "refine";
    const diagnose = composerMode === "diagnose";
    els.ideaLabel.textContent = diagnose ? "What went wrong? (optional)" : refine ? "Changes to the current prompt" : "Image idea";
    els.ideaInput.placeholder = diagnose
      ? "Describe an issue or leave blank for a full review of the current prompt."
      : refine
      ? "Move the second character to the right and switch to rainy neon lighting."
      : "A witch towers over a kneeling knight, dramatic manga cover, warm rim light…";
    updateRunLabel();
  }

  function updateRunLabel() {
    els.runBtn.textContent = operation === "compose" ? "Working…"
      : composerMode === "refine" ? "Refine prompt"
      : composerMode === "diagnose" ? "Diagnose & fix" : "Compose prompt";
  }

  function captureStudioSnapshot() {
    return {
      provider: state.provider,
      model: state.model,
      aspectRatio: state.aspectRatio,
      aspectRatioEnabled: state.aspectRatioEnabled,
      resolution: state.resolution,
      resolutionEnabled: state.resolutionEnabled,
      thinkingLevel: state.thinkingLevel,
      selectedTools: [...(state.selectedTools || [])],
      prompt: state.prompt,
      naiOptions: {
        ...state.naiOptions,
        characters: (state.naiOptions.characters || []).map((c) => ({ ...c })),
      },
    };
  }

  function getCurrentStudioPayloadForLlm() {
    return {
      provider: state.provider,
      model: state.model,
      aspectRatio: state.aspectRatio,
      resolution: state.resolution,
      tools: [...(state.selectedTools || [])],
      prompt: state.prompt,
      negativePrompt: state.naiOptions.negativePrompt,
      ucPreset: state.naiOptions.ucPreset,
      steps: state.naiOptions.steps,
      scale: state.naiOptions.scale,
      cfgRescale: state.naiOptions.cfgRescale,
      sampler: state.naiOptions.sampler,
      seed: state.naiOptions.seed,
      useCoords: state.naiOptions.useCoords,
      characters: (state.naiOptions.characters || []).map((c) => ({ ...c })),
      referenceCount: Array.isArray(state.referenceImages) ? state.referenceImages.length : 0,
      referenceMode: state.naiOptions.referenceMode || "precise",
    };
  }

  function restoreUndoSnapshot() {
    if (!undoSnapshot) return;
    const snap = undoSnapshot;
    undoSnapshot = null;

    if (snap.provider !== state.provider) {
      selectProvider(snap.provider);
    }
    if (snap.model !== state.model) {
      selectModel(snap.model);
    }
    state.aspectRatio = snap.aspectRatio;
    state.aspectRatioEnabled = snap.aspectRatioEnabled;
    state.resolution = snap.resolution;
    state.resolutionEnabled = snap.resolutionEnabled;
    state.thinkingLevel = snap.thinkingLevel;
    state.selectedTools = [...(snap.selectedTools || [])];
    state.naiOptions = {
      ...state.naiOptions,
      ...snap.naiOptions,
      characters: (snap.naiOptions.characters || []).map((c) => ({ ...c })),
    };

    setComposerPrompt(snap.prompt);
    renderAllCapabilityControls();
    if (els.undoBtn) els.undoBtn.hidden = true;
    els.statusMsg.textContent = "Reverted the last change.";
    els.lintBtn.focus();
  }

  // ─── Execute LLM Compose & Offline Lint ─────────────────────────────────

  function setOperation(next, message) {
    operation = next;
    // Keep keyboard focus on the initiating button while the request is in flight.
    els.runBtn.setAttribute("aria-disabled", String(Boolean(operation)));
    els.lintBtn.setAttribute("aria-disabled", String(Boolean(operation)));
    els.lintBtn.textContent = operation === "lint" ? "Checking…" : "Lint current";
    updateRunLabel();
    els.statusMsg.textContent = message;
    els.resultPanel.hidden = Boolean(operation) || !lastComposeResponse;
    if (operation && lastComposeResponse) els.resultTitle.textContent = "Previous result";
  }

  async function handleRunCompose() {
    if (operation) return;
    const llmConnectionId = els.llmSelect.value;
    if (!llmConnectionId) {
      openLlmSettings?.();
      return;
    }
    const idea = els.ideaInput?.value.trim() || "";
    if (composerMode !== "diagnose" && !idea) {
      els.statusMsg.textContent = composerMode === "refine"
        ? "Enter a refinement instruction first."
        : "Enter an image idea to compose.";
      els.ideaInput?.focus();
      return;
    }

    const targetPreset =
      els.targetSelect?.value || inferTargetPresetFromStudio(state.provider, state.model);
    const depth = els.depthSelect?.value || "balanced";

    setOperation("compose", "Preparing your prompt…");
    try {
      const data = await composePromptApi({
        llmConnectionId,
        idea,
        mode: composerMode,
        targetPreset,
        depth,
        skills: [...selectedSkills],
        autoDetectSkills,
        currentState: getCurrentStudioPayloadForLlm(),
      });
      lastComposeResponse = data;
      renderComposeResult(data);
      setOperation("", "Prompt ready to review.");
    } catch (err) {
      setOperation("", err?.message || "Prompt composition failed.");
    }
  }

  async function handleRunOfflineLint() {
    if (operation) return;
    const targetPreset = els.targetSelect.value;
    if (!targetPreset.startsWith("novelai")) {
      els.options.open = true;
      els.targetSelect.focus();
      return;
    }
    const cur = getCurrentStudioPayloadForLlm();
    setOperation("lint", "Checking the studio prompt…");
    try {
      const data = await lintPromptApi({
        basePrompt: cur.prompt,
        negativePrompt: cur.negativePrompt,
        characters: cur.characters,
        provider: cur.provider,
        model: cur.model,
        targetPreset,
        ucPreset: cur.ucPreset,
        qualityTags: cur.tools.includes("quality_tags"),
      });

      lastComposeResponse = data;
      renderComposeResult(data);
      setOperation("", data.lintFixes.length || data.lintWarnings.length
        ? "Review the lint report before applying changes."
        : "No fixes or warnings for the current studio prompt.");
    } catch (err) {
      setOperation("", err?.message || "Prompt lint failed.");
    }
  }

  // ─── Render Structured Compose Result Cards ─────────────────────────────

  function renderComposeResult(data) {
    if (!els.resultPanel || !data?.result) return;
    const res = data.result;
    els.resultTitle.textContent = operation === "lint" ? "Offline lint report" : "Prompt preview";

    // Telemetry pills
    if (els.resultMeta) {
      const metaPills = [];
      if (data.llmMeta?.model) {
        metaPills.push(`<span class="mono-badge meta-badge--accent">${escapeHtml(data.llmMeta.model)}</span>`);
      }
      if (data.llmMeta?.elapsedMs > 0) {
        metaPills.push(`<span class="mono-badge">${escapeHtml(data.llmMeta.elapsedMs)} ms</span>`);
      }
      if (Array.isArray(data.skillsUsed) && data.skillsUsed.length > 0) {
        metaPills.push(
          `<span class="mono-badge" title="Active skills: ${escapeHtml(data.skillsUsed.join(", "))}">${escapeHtml(data.skillsUsed.length)} skill${data.skillsUsed.length === 1 ? "" : "s"}</span>`
        );
      }
      if (Array.isArray(data.docsUsed) && data.docsUsed.length > 0) {
        metaPills.push(
          `<span class="mono-badge" title="${escapeHtml(data.docsUsed.join("\n"))}">${escapeHtml(data.docsUsed.length)} V5 doc section${data.docsUsed.length === 1 ? "" : "s"}</span>`
        );
      }
      if (data.tagsInjected > 0) {
        metaPills.push(`<span class="mono-badge">${escapeHtml(data.tagsInjected)} wiki tags</span>`);
      }
      els.resultMeta.innerHTML = metaPills.join("");
    }

    // Explanation, Lint Auto-Fixes & Warnings
    if (els.resultNotes) {
      const blocks = [];
      if (res.explanation) {
        blocks.push(
          `<div class="composer-note composer-note--info"><strong>Notes:</strong> ${escapeHtml(res.explanation)}</div>`
        );
      }
      if (Array.isArray(data.lintFixes) && data.lintFixes.length > 0) {
        blocks.push(
          `<div class="composer-note composer-note--fix"><strong>Proposed fixes (${data.lintFixes.length}):</strong><ul>${data.lintFixes
            .map((f) => `<li>${escapeHtml(f)}</li>`)
            .join("")}</ul></div>`
        );
      }
      if (Array.isArray(data.lintWarnings) && data.lintWarnings.length > 0) {
        blocks.push(
          `<div class="composer-note composer-note--warn"><strong>Warnings (${data.lintWarnings.length}):</strong><ul>${data.lintWarnings
            .map((w) => `<li>${escapeHtml(w)}</li>`)
            .join("")}</ul></div>`
        );
      }
      els.resultNotes.innerHTML = blocks.join("");
    }

    // Field Cards
    if (els.resultCards) {
      const cards = [];

      // 1. Base Prompt
      cards.push(`
        <div class="composer-field-card">
          <div class="composer-field-head">
            <span class="composer-field-title">Base Prompt</span>
            <div class="composer-field-actions">
              <button type="button" class="mini-btn" data-apply-part="base-replace">Apply</button>
              <button type="button" class="mini-btn" data-apply-part="base-append">Append</button>
            </div>
          </div>
          <pre class="composer-code-block">${escapeHtml(res.basePrompt || "(empty)")}</pre>
        </div>
      `);

      // 2. Undesired Content (UC)
      if (res.negativePrompt || data.targetPreset?.startsWith("novelai")) {
        cards.push(`
          <div class="composer-field-card">
            <div class="composer-field-head">
              <span class="composer-field-title">Undesired Content (UC)</span>
              <div class="composer-field-actions">
                <button type="button" class="mini-btn" data-apply-part="uc-replace">Apply</button>
                <button type="button" class="mini-btn" data-apply-part="uc-append">Append</button>
              </div>
            </div>
            <pre class="composer-code-block">${escapeHtml(res.negativePrompt || "(empty — rely on UC Preset)")}</pre>
          </div>
        `);
      }

      // 3. Multi-Character Prompts & Positions
      if (Array.isArray(res.characters) && res.characters.length > 0) {
        const charHtml = res.characters
          .map((c, idx) => {
            const cx = sanitizeNovelAiCoordinate(c.x, 0.5).toFixed(2);
            const cy = sanitizeNovelAiCoordinate(c.y, 0.5).toFixed(2);
            return `
              <div class="composer-char-item">
                <div class="composer-char-head">
                  <span class="mono-badge meta-badge--accent">C${idx + 1} (${cx}, ${cy})</span>
                  <span class="composer-char-label">${escapeHtml(c.label || `Character ${idx + 1}`)}</span>
                </div>
                <div class="composer-char-text">${escapeHtml(c.prompt || "")}</div>
                ${c.uc ? `<div class="composer-char-uc">UC: ${escapeHtml(c.uc)}</div>` : ""}
              </div>
            `;
          })
          .join("");

        cards.push(`
          <div class="composer-field-card">
            <div class="composer-field-head">
              <span class="composer-field-title">Characters &amp; Stage Positions (${res.characters.length})</span>
              <div class="composer-field-actions">
                <button type="button" class="mini-btn" data-apply-part="chars-overwrite">Overwrite</button>
                <button type="button" class="mini-btn" data-apply-part="chars-append">Append</button>
              </div>
            </div>
            <div class="composer-char-list">${charHtml}</div>
          </div>
        `);
      }

      // 4. Recommended Settings
      const s = res.recommendedSettings || {};
      const settingChips = [];
      if (s.model) settingChips.push(`Model: ${s.model}`);
      if (s.aspectRatio) settingChips.push(`Ratio: ${s.aspectRatio}`);
      if (s.resolution) settingChips.push(`Res: ${s.resolution}`);
      if (Number.isFinite(Number(s.steps)) && Number(s.steps) > 0) settingChips.push(`Steps: ${s.steps}`);
      if (Number.isFinite(Number(s.scale))) settingChips.push(`CFG: ${Number(s.scale).toFixed(1)}`);
      if (Number.isFinite(Number(s.cfgRescale))) settingChips.push(`Rescale: ${Number(s.cfgRescale).toFixed(2)}`);
      if (s.sampler) settingChips.push(`Sampler: ${s.sampler}`);
      if (Number.isInteger(Number(s.ucPreset))) {
        const presetName = NAI_V5_UC_PRESETS[Number(s.ucPreset)]?.name || s.ucPreset;
        settingChips.push(`UC Preset: ${presetName}`);
      }
      if (typeof s.qualityTags === "boolean") settingChips.push(`Quality Tags: ${s.qualityTags ? "ON" : "OFF"}`);
      if (s.transparentBg) settingChips.push("Native RGBA");
      if (s.thinkingLevel) settingChips.push(`Thinking: ${s.thinkingLevel}`);

      if (settingChips.length > 0) {
        cards.push(`
          <div class="composer-field-card">
            <div class="composer-field-head">
              <span class="composer-field-title">Recommended Settings</span>
              <div class="composer-field-actions">
                <button type="button" class="mini-btn" data-apply-part="settings">Apply Settings</button>
              </div>
            </div>
            <div class="meta-settings-chips">
              ${settingChips.map((ch) => `<span class="mono-badge">${escapeHtml(ch)}</span>`).join("")}
            </div>
          </div>
        `);
      }

      els.resultCards.innerHTML = cards.join("");
    }
  }

  // ─── Apply Composed Fields to Studio ────────────────────────────────────

  function applySettingsObject(s) {
    if (!s || typeof s !== "object") return;
    if (s.provider && ["gemini", "openai", "novelai"].includes(s.provider) && s.provider !== state.provider) {
      selectProvider(s.provider);
    }
    if (s.model && typeof s.model === "string") {
      selectModel(s.model);
    }

    const cap = getModelCapabilities(state.model, state.provider);
    if (s.aspectRatio && Array.isArray(cap.aspectRatios) && cap.aspectRatios.includes(s.aspectRatio)) {
      state.aspectRatio = s.aspectRatio;
      state.aspectRatioEnabled = true;
    }
    if (s.resolution && Array.isArray(cap.resolutions) && cap.resolutions.some((r) => r.id === s.resolution)) {
      state.resolution = s.resolution;
      state.resolutionEnabled = true;
    }
    if (s.thinkingLevel && cap.thinking?.supported) {
      if (cap.thinking.levels.some((l) => l.id === s.thinkingLevel)) {
        state.thinkingLevel = s.thinkingLevel;
      }
    }

    if (state.provider === "novelai") {
      if (Number.isFinite(Number(s.steps)) && Number(s.steps) >= 1) {
        state.naiOptions.steps = Math.max(1, Math.min(50, Math.round(Number(s.steps))));
      }
      if (Number.isFinite(Number(s.scale))) {
        state.naiOptions.scale = Math.round(Math.max(0, Math.min(15, Number(s.scale))) * 10) / 10;
      }
      if (Number.isFinite(Number(s.cfgRescale))) {
        state.naiOptions.cfgRescale = Math.round(Math.max(0, Math.min(1, Number(s.cfgRescale))) * 100) / 100;
      }
      if (typeof s.sampler === "string" && s.sampler) {
        state.naiOptions.sampler = s.sampler;
      }
      if (Number.isInteger(Number(s.ucPreset))) {
        state.naiOptions.ucPreset = Math.max(0, Math.min(4, Number(s.ucPreset)));
      }
      if (typeof s.useCoords === "boolean") {
        state.naiOptions.useCoords = s.useCoords;
      }
      if (typeof s.qualityTags === "boolean") {
        const set = new Set(state.selectedTools || []);
        if (s.qualityTags) set.add("quality_tags");
        else set.delete("quality_tags");
        state.selectedTools = [...set];
      }
    }

    if (typeof s.transparentBg === "boolean" && cap.tools?.some((t) => t.id === "transparent_bg")) {
      const set = new Set(state.selectedTools || []);
      if (s.transparentBg) set.add("transparent_bg");
      else set.delete("transparent_bg");
      state.selectedTools = [...set];
    }
  }

  function applyComposerPart(part) {
    const res = lastComposeResponse?.result;
    if (!res) return;

    undoSnapshot = captureStudioSnapshot();
    if (els.undoBtn) els.undoBtn.hidden = false;

    const ucEl = document.getElementById("nai-uc-input");

    if (part === "base-replace") {
      setComposerPrompt(res.basePrompt);
      els.statusMsg.textContent = "Replaced the base prompt.";
      return;
    }
    if (part === "base-append") {
      setComposerPrompt(appendCommaText(state.prompt, res.basePrompt));
      els.statusMsg.textContent = "Appended to the base prompt.";
      return;
    }
    if (part === "uc-replace") {
      state.naiOptions.negativePrompt = res.negativePrompt || "";
      if (ucEl) ucEl.value = state.naiOptions.negativePrompt;
      els.statusMsg.textContent = "Replaced undesired content.";
      return;
    }
    if (part === "uc-append") {
      state.naiOptions.negativePrompt = appendCommaText(
        ucEl ? ucEl.value : state.naiOptions.negativePrompt,
        res.negativePrompt || ""
      );
      if (ucEl) ucEl.value = state.naiOptions.negativePrompt;
      els.statusMsg.textContent = "Appended to undesired content.";
      return;
    }
    if (part === "chars-overwrite" || part === "chars-append") {
      if (state.provider !== "novelai") {
        selectProvider("novelai");
      }
      const maxChars = state.model.startsWith("nai-diffusion-5") ? 22 : 6;
      const incoming = (res.characters || []).map((c) => ({
        prompt: String(c.prompt || "").trim(),
        uc: String(c.uc || "").trim(),
        x: sanitizeNovelAiCoordinate(c.x, 0.5),
        y: sanitizeNovelAiCoordinate(c.y, 0.5),
      }));
      const next =
        part === "chars-append"
          ? [...(state.naiOptions.characters || []), ...incoming].slice(0, maxChars)
          : incoming.slice(0, maxChars);
      state.naiOptions.characters = next;
      state.naiOptions.selectedCharIndex = 0;
      state.naiOptions.useCoords = next.length > 0;
      renderAllCapabilityControls();
      onCharactersApplied?.();
      renderWikiTargetOptions();
      els.statusMsg.textContent = `${next.length} of ${maxChars} character slots in use.`;
      return;
    }
    if (part === "settings") {
      applySettingsObject(res.recommendedSettings);
      renderAllCapabilityControls();
      els.statusMsg.textContent = "Applied recommended settings.";
      return;
    }
    if (part === "all") {
      applySettingsObject(res.recommendedSettings);
      if (res.basePrompt) setComposerPrompt(res.basePrompt);
      if (state.provider === "novelai") {
        state.naiOptions.negativePrompt = res.negativePrompt || "";
        if (ucEl) ucEl.value = state.naiOptions.negativePrompt;
        if (Array.isArray(res.characters) && res.characters.length > 0) {
          const maxChars = state.model.startsWith("nai-diffusion-5") ? 22 : 6;
          state.naiOptions.characters = res.characters.slice(0, maxChars).map((c) => ({
            prompt: String(c.prompt || "").trim(),
            uc: String(c.uc || "").trim(),
            x: sanitizeNovelAiCoordinate(c.x, 0.5),
            y: sanitizeNovelAiCoordinate(c.y, 0.5),
          }));
          state.naiOptions.selectedCharIndex = 0;
          state.naiOptions.useCoords = true;
        }
      }
      renderAllCapabilityControls();
      if (state.provider === "novelai" && Array.isArray(res.characters) && res.characters.length > 0) {
        onCharactersApplied?.();
      }
      renderWikiTargetOptions();
      els.statusMsg.textContent = "Applied prompt and settings.";
      els.undoBtn.focus();
    }
  }

  // ─── Tag Wiki Catalog Browser ───────────────────────────────────────────

  function renderWikiCategories() {
    els.wikiCategory.add(new Option("All categories", ""));
    let group;
    for (const cat of TAG_CATEGORIES) {
      if (group?.label !== cat.group) {
        group = document.createElement("optgroup");
        group.label = cat.group;
        els.wikiCategory.append(group);
      }
      group.append(new Option(`${cat.name} (${cat.tags.length})`, cat.id));
    }
  }

  function renderWikiTargetOptions() {
    if (!els.wikiTargetSelect) return;
    const prev = wikiTarget;
    const chars = Array.isArray(state.naiOptions?.characters) ? state.naiOptions.characters : [];
    const options = [
      { value: "base", label: "Base prompt" },
      ...(state.provider === "novelai" && state.model !== "nai-diffusion-5-full-medium"
        ? [{ value: "uc", label: "Undesired content (UC)" }] : []),
      ...(state.provider === "novelai" ? chars : []).map((c, idx) => {
        const prompt = (c.prompt || "").trim();
        const preview = prompt.length > 22 ? `${prompt.slice(0, 22)}…` : prompt;
        return {
          value: `char:${idx}`,
          label: `Character C${idx + 1}${preview ? ` (${preview})` : ""}`,
        };
      }),
    ];

    els.wikiTargetSelect.innerHTML = options
      .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
      .join("");

    if (options.some((o) => o.value === prev)) {
      wikiTarget = prev;
    } else {
      wikiTarget = "base";
    }
    els.wikiTargetSelect.value = wikiTarget;
  }

  function getActiveTargetText() {
    if (wikiTarget === "uc") {
      const ucEl = document.getElementById("nai-uc-input");
      return ucEl ? ucEl.value : state.naiOptions?.negativePrompt || "";
    }
    if (wikiTarget.startsWith("char:")) {
      const idx = Number(wikiTarget.slice(5));
      return state.naiOptions?.characters?.[idx]?.prompt || "";
    }
    return state.prompt;
  }

  function setActiveTargetText(nextText) {
    if (wikiTarget === "uc") {
      state.naiOptions.negativePrompt = nextText;
      const ucEl = document.getElementById("nai-uc-input");
      if (ucEl) ucEl.value = nextText;
      return;
    }
    if (wikiTarget.startsWith("char:")) {
      const idx = Number(wikiTarget.slice(5));
      if (state.naiOptions?.characters?.[idx]) {
        state.naiOptions.characters[idx].prompt = nextText;
        renderAllCapabilityControls();
        onCharactersApplied?.();
      }
      return;
    }
    setComposerPrompt(nextText);
  }

  function wikiTagButton(tag, activeTags) {
    const safeTag = escapeHtml(tag);
    return `<button type="button" class="wiki-tag-insert-btn" data-wiki-insert="${safeTag}"
      aria-pressed="${activeTags.has(tag.toLowerCase())}" aria-label="${safeTag}">${safeTag}</button>`;
  }

  // Updating the field should not rebuild results, lose keyboard focus or reset scroll.
  function syncWikiSelection() {
    const activeTags = parseTagSet(getActiveTargetText());
    for (const btn of els.wikiResults.querySelectorAll("[data-wiki-insert]")) {
      btn.setAttribute("aria-pressed", String(activeTags.has(btn.dataset.wikiInsert.toLowerCase())));
    }
  }

  function filterWikiResults() {
    wikiStart = 0;
    wikiQuery = els.wikiSearchInput.value.trim();
    els.wikiClearBtn.hidden = !els.wikiSearchInput.value;
    if (!wikiShowPitfalls) {
      // searchTagCatalog deduplicates global results across categories. Count
      // those matches, not raw category entries or just the displayed page.
      wikiMatches = searchTagCatalog(wikiQuery, { categoryId: els.wikiCategory.value, limit: Infinity });
    }
    renderWikiPage();
  }

  function renderWikiPage() {
    const activeTags = parseTagSet(getActiveTargetText());
    const paged = !wikiShowPitfalls && wikiMatches.length > WIKI_PAGE_SIZE;
    els.wikiPrevBtn.hidden = els.wikiNextBtn.hidden = !paged;
    els.wikiResults.scrollTop = 0;

    if (wikiShowPitfalls) {
      const q = wikiQuery.toLowerCase();
      const renames = Object.entries(TAG_CATALOG_META.naiV5Renames).filter(
        ([oldT, newT]) => !q || oldT.toLowerCase().includes(q) || newT.toLowerCase().includes(q)
      );
      const pitfalls = TAG_CATALOG_META.pitfalls.filter(
        (p) =>
          !q ||
          p.avoid.toLowerCase().includes(q) ||
          p.use.toLowerCase().includes(q) ||
          p.reason.toLowerCase().includes(q)
      );

      if (els.wikiCountBadge) {
        els.wikiCountBadge.textContent = `${renames.length} rename${renames.length === 1 ? "" : "s"} · ${pitfalls.length} pitfall${pitfalls.length === 1 ? "" : "s"}`;
      }

      const renameHtml = renames.length
        ? `
          <div class="wiki-section-heading">NovelAI V5 Official Tag Renames (Avoid Pipe Syntax)</div>
          <div class="wiki-pitfall-list">
            ${renames
              .map(([oldT, newT]) => {
                return `
                  <div class="wiki-pitfall-card">
                    <div class="wiki-pitfall-top">
                      <span class="wiki-avoid-chip"><s>${escapeHtml(oldT)}</s></span>
                      <span class="wiki-arrow">→</span>
                      ${wikiTagButton(newT, activeTags)}
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
        : "";

      const pitfallHtml = pitfalls.length
        ? `
          <div class="wiki-section-heading">Danbooru &amp; Gelbooru Tag Pitfalls</div>
          <div class="wiki-pitfall-list">
            ${pitfalls
              .map((p) => {
                // Keep canonical qualifiers such as “rouge (makeup)”, not extra
                // alternatives, suggested combinations or medium annotations.
                const firstRec = p.use.split(/\s+(?:\/|\+|\(\+|\(\d+D\))/, 1)[0];
                return `
                  <div class="wiki-pitfall-card">
                    <div class="wiki-pitfall-top">
                      <span class="wiki-avoid-chip">Avoid: ${escapeHtml(p.avoid)}</span>
                      <span class="wiki-arrow">→</span>
                      ${wikiTagButton(firstRec, activeTags)}
                      <span class="wiki-use-chip">${escapeHtml(p.use.slice(firstRec.length))}</span>
                    </div>
                    <p class="wiki-pitfall-reason">${escapeHtml(p.reason)}</p>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
        : "";

      els.wikiResults.innerHTML =
        renameHtml + pitfallHtml ||
        `<div class="wiki-empty-state">No renames or pitfalls match “${escapeHtml(wikiQuery)}”.</div>`;
      return;
    }

    const count = wikiMatches.length;
    const end = Math.min(wikiStart + WIKI_PAGE_SIZE, count);
    const range = paged ? `${wikiStart + 1}–${end} of ` : "";
    els.wikiCountBadge.textContent = `${range}${count} tag${count === 1 ? "" : "s"}`;
    const focused = document.activeElement;
    els.wikiPrevBtn.disabled = wikiStart === 0;
    els.wikiNextBtn.disabled = end === count;
    if (paged && focused === els.wikiNextBtn && focused.disabled) els.wikiPrevBtn.focus();
    if (paged && focused === els.wikiPrevBtn && focused.disabled) els.wikiNextBtn.focus();

    if (!count) {
      els.wikiResults.innerHTML = `<div class="wiki-empty-state">No tags match “${escapeHtml(
        wikiQuery
      )}”. Try another keyword or category.</div>`;
      return;
    }

    els.wikiResults.innerHTML = wikiMatches.slice(wikiStart, end)
      .map((item) => {
        const srcLabel =
          item.source === "both"
            ? "Danbooru + Gelbooru"
            : item.source === "danbooru"
            ? "Danbooru"
            : "Gelbooru";
        return `
          <div class="wiki-tag-card">
            <div class="wiki-tag-card-head">
              ${wikiTagButton(item.tag, activeTags)}
              <div class="wiki-tag-badges">
                <span class="wiki-cat-badge">${escapeHtml(item.categoryName)}</span>
                <span class="wiki-src-badge">${escapeHtml(srcLabel)}</span>
              </div>
            </div>
            <p class="wiki-tag-desc">${escapeHtml(item.desc || "")}</p>
            ${item.note ? `<p class="wiki-tag-note">${escapeHtml(item.note)}</p>` : ""}
          </div>
        `;
      })
      .join("");
  }

  // ─── Event Wiring ───────────────────────────────────────────────────────

  function bindEvents() {
    els.openComposerBtn?.addEventListener("click", () => {
      if (isOpenState && activeTab === "composer") close();
      else open("composer");
    });
    els.openTagWikiBtn?.addEventListener("click", () => {
      if (isOpenState && activeTab === "wiki") close();
      else open("wiki");
    });
    els.closeBtn?.addEventListener("click", close);
    els.backdrop?.addEventListener("click", close);

    els.tabComposerBtn.addEventListener("click", () => setTab("composer"));
    els.tabWikiBtn.addEventListener("click", () => setTab("wiki"));
    els.tabComposerBtn.closest('[role="tablist"]').addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const toWiki = e.key === "End" || (e.key !== "Home" && activeTab === "composer");
      setTab(toWiki ? "wiki" : "composer");
      (toWiki ? els.tabWikiBtn : els.tabComposerBtn).focus();
    });

    // Composer events
    els.configLlmBtn.addEventListener("click", () => openLlmSettings?.());

    els.modeBar?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-composer-mode]");
      if (btn) setComposerMode(btn.dataset.composerMode);
    });

    els.targetSelect?.addEventListener("change", () => {
      targetPinnedByUser = true;
      updateOptionsSummary();
      if (!operation) els.statusMsg.textContent = "";
    });

    els.autoSkillsChk?.addEventListener("change", () => {
      autoDetectSkills = Boolean(els.autoSkillsChk.checked);
    });

    els.skillsChips?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-skill-id]");
      if (!btn) return;
      const id = btn.dataset.skillId;
      const selected = !selectedSkills.has(id);
      if (selected) selectedSkills.add(id);
      else selectedSkills.delete(id);
      btn.classList.toggle("is-active", selected);
      btn.setAttribute("aria-pressed", String(selected));
    });

    els.ideaInput?.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        if (!e.repeat) handleRunCompose();
      }
    });

    els.runBtn?.addEventListener("click", handleRunCompose);
    els.lintBtn?.addEventListener("click", handleRunOfflineLint);
    els.applyAllBtn?.addEventListener("click", () => applyComposerPart("all"));
    els.undoBtn?.addEventListener("click", restoreUndoSnapshot);

    els.resultCards?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-apply-part]");
      if (!btn) return;
      applyComposerPart(btn.dataset.applyPart);
    });

    // Tag Wiki events
    els.wikiTargetSelect.addEventListener("change", () => {
      wikiTarget = els.wikiTargetSelect.value;
      syncWikiSelection();
    });
    els.wikiSearchInput.addEventListener("input", filterWikiResults);
    els.wikiClearBtn.addEventListener("click", () => {
      els.wikiSearchInput.value = "";
      filterWikiResults();
      els.wikiSearchInput.focus();
    });
    els.wikiPitfallsBtn.addEventListener("click", () => {
      wikiShowPitfalls = !wikiShowPitfalls;
      els.wikiCategory.hidden = wikiShowPitfalls;
      els.wikiPitfallsLabel.hidden = !wikiShowPitfalls;
      els.wikiPitfallsBtn.textContent = wikiShowPitfalls ? "Back to tags" : "V5 pitfalls";
      const searchLabel = wikiShowPitfalls ? "Search renames and pitfalls" : "Search tags and descriptions";
      els.wikiSearchInput.placeholder = `${searchLabel}…`;
      els.wikiSearchInput.setAttribute("aria-label", searchLabel);
      filterWikiResults();
    });
    els.wikiCategory.addEventListener("change", filterWikiResults);
    els.wikiPrevBtn.addEventListener("click", () => {
      wikiStart -= WIKI_PAGE_SIZE;
      renderWikiPage();
    });
    els.wikiNextBtn.addEventListener("click", () => {
      wikiStart += WIKI_PAGE_SIZE;
      renderWikiPage();
    });

    els.wikiResults?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-wiki-insert]");
      if (!btn) return;
      const tag = btn.dataset.wikiInsert;
      const current = getActiveTargetText();
      setActiveTargetText(toggleTagInCommaString(current, tag));
      syncWikiSelection();
    });
  }

  function syncFromState() {
    syncLlmConnectionsUI();
    if (!targetPinnedByUser && els.targetSelect) {
      els.targetSelect.value = inferTargetPresetFromStudio(state.provider, state.model);
    }
    updateOptionsSummary();
    if (isOpenState && activeTab === "wiki") {
      renderWikiTargetOptions();
      if (wikiMatches === null) filterWikiResults();
      else syncWikiSelection();
    }
  }

  function init() {
    cacheDom();
    renderWikiCategories();
    renderSkillsChips();
    setComposerMode("compile");
    syncFromState();
    bindEvents();
  }

  return {
    init,
    open,
    close,
    isOpen,
    syncFromState,
  };
}
