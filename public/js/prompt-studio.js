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
  if (!tag) return { nextText: currentText, action: "noop" };

  const parts = String(currentText || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const lowerTarget = tag.toLowerCase();
  const existingIdx = parts.findIndex((p) => p.toLowerCase() === lowerTarget);

  if (existingIdx >= 0) {
    parts.splice(existingIdx, 1);
    return { nextText: parts.join(", "), action: "removed" };
  }
  parts.push(tag);
  return { nextText: parts.join(", "), action: "added" };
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
  updatePromptCharCount,
  openLlmSettings,
  onCharactersApplied,
  showToast,
}) {
  let isOpenState = false;
  let activeTab = "composer"; // "composer" | "wiki"
  let composerMode = "compile"; // "compile" | "refine" | "diagnose"
  let targetPinnedByUser = false;
  let autoDetectSkills = true;
  let selectedSkills = new Set();
  let skillsMeta = null;
  let isBusy = false;
  let lastComposeResponse = null;
  let undoSnapshot = null;

  // Tag Wiki state
  let wikiQuery = "";
  let wikiCategory = "";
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
    els.llmBadge = document.getElementById("composer-llm-badge");
    els.configLlmBtn = document.getElementById("composer-config-llm-btn");
    els.noLlmBanner = document.getElementById("composer-no-llm-banner");
    els.noLlmSetupBtn = document.getElementById("composer-setup-llm-btn");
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
    els.wikiCatBar = document.getElementById("tag-wiki-categories");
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

    if (els.panelComposer) els.panelComposer.hidden = !isComp;
    if (els.panelWiki) els.panelWiki.hidden = isComp;

    if (isComp) {
      syncLlmConnectionsUI();
    } else {
      renderWikiTargetOptions();
      renderWikiResults();
    }
    updateTriggerAria();
  }

  function open(tabName = "composer") {
    lastTriggerEl = document.activeElement;
    if (!targetPinnedByUser && els.targetSelect) {
      els.targetSelect.value = inferTargetPresetFromStudio(state.provider, state.model);
    }

    isOpenState = true;
    if (els.backdrop) {
      els.backdrop.hidden = false;
      els.backdrop.classList.add("is-open");
      els.backdrop.setAttribute("aria-hidden", "false");
    }
    if (els.drawer) {
      els.drawer.hidden = false;
      els.drawer.classList.add("is-open");
      els.drawer.setAttribute("aria-hidden", "false");
    }

    setTab(tabName);
    syncLlmConnectionsUI();
    renderWikiTargetOptions();
    renderWikiResults();

    if (!skillsMeta) {
      hydrateSkillsMetadata();
    }

    window.requestAnimationFrame(() => {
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
    if (els.backdrop) {
      els.backdrop.classList.remove("is-open");
      els.backdrop.setAttribute("aria-hidden", "true");
      els.backdrop.hidden = true;
    }
    if (els.drawer) {
      els.drawer.classList.remove("is-open");
      els.drawer.setAttribute("aria-hidden", "true");
      els.drawer.hidden = true;
    }
    updateTriggerAria();
    if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
      try {
        lastTriggerEl.focus();
      } catch {
        // Ignore detached focus target
      }
    }
  }

  // ─── Composer Knowledge Base & Connection Sync ──────────────────────────

  async function hydrateSkillsMetadata() {
    try {
      const data = await fetchComposerSkills();
      if (!data?.ok) return;
      skillsMeta = data;
      renderKnowledgeRibbon();
      renderSkillsChips();
    } catch {
      // Non-fatal: fallback UI still works
    }
  }

  function renderKnowledgeRibbon() {
    if (!els.kbRibbon || !skillsMeta?.knowledgeBase) return;
    const kb = skillsMeta.knowledgeBase;
    els.kbRibbon.innerHTML = `
      <span class="composer-kb-pill">${escapeHtml(kb.totalDocs)} V5 Guides (${escapeHtml(kb.totalSections)} sections)</span>
      <span class="composer-kb-pill">${escapeHtml(kb.totalTags)} Danbooru/Gelbooru Tags</span>
      <span class="composer-kb-pill">V5 Auto-Linter Active</span>
    `;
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
    const conns = Array.isArray(state.llmConnections) ? state.llmConnections : [];
    const hasConns = conns.length > 0;

    if (els.noLlmBanner) els.noLlmBanner.hidden = hasConns;
    if (els.runBtn) els.runBtn.disabled = !hasConns || isBusy;

    if (!els.llmSelect) return;
    const prevVal = els.llmSelect.value;
    if (!hasConns) {
      els.llmSelect.innerHTML = `<option value="">No LLM Connection Configured</option>`;
      els.llmSelect.disabled = true;
      if (els.llmBadge) els.llmBadge.textContent = "Not Configured";
      return;
    }

    els.llmSelect.disabled = false;
    els.llmSelect.innerHTML = conns
      .map((c) => {
        const label = `${c.name} (${c.selectedModel || c.providerPreset})`;
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(label)}</option>`;
      })
      .join("");

    const preferredId =
      (prevVal && conns.some((c) => c.id === prevVal) && prevVal) ||
      (state.activeLlmConnectionId &&
        conns.some((c) => c.id === state.activeLlmConnectionId) &&
        state.activeLlmConnectionId) ||
      conns[0].id;

    els.llmSelect.value = preferredId;
    updateSelectedLlmBadge();
  }

  function updateSelectedLlmBadge() {
    if (!els.llmBadge || !els.llmSelect) return;
    const conns = Array.isArray(state.llmConnections) ? state.llmConnections : [];
    const chosen = conns.find((c) => c.id === els.llmSelect.value);
    if (!chosen) {
      els.llmBadge.textContent = "Not Configured";
      return;
    }
    els.llmBadge.textContent = `${String(chosen.providerPreset || "custom").toUpperCase()} · ${
      chosen.selectedModel || "default"
    }`;
  }

  function setComposerMode(mode) {
    composerMode = ["compile", "refine", "diagnose"].includes(mode) ? mode : "compile";
    els.modeBar?.querySelectorAll("[data-composer-mode]").forEach((btn) => {
      const isAct = btn.dataset.composerMode === composerMode;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-pressed", String(isAct));
    });

    if (els.ideaLabel && els.ideaInput) {
      if (composerMode === "compile") {
        els.ideaLabel.textContent = "Image Idea / Creative Brief";
        els.ideaInput.placeholder =
          'e.g. "A blonde witch on the left looming over a small armored boy kneeling on the right, dramatic manga cover, warm rim lighting"';
      } else if (composerMode === "refine") {
        els.ideaLabel.textContent = "Refinement Instruction (keeps current prompt context)";
        els.ideaInput.placeholder =
          'e.g. "Switch lighting to rainy neon night, move Character 2 further right, add soft painterly artist hook"';
      } else {
        els.ideaLabel.textContent = "Reported Issue (or leave blank for full V5 diagnostic audit)";
        els.ideaInput.placeholder =
          'e.g. "Characters are bleeding hair colors and output looks washed out / cropped too close to face"';
      }
    }
  }

  function captureStudioSnapshot() {
    const promptEl = document.getElementById("prompt-input");
    const ucEl = document.getElementById("nai-uc-input");
    return {
      provider: state.provider,
      model: state.model,
      aspectRatio: state.aspectRatio,
      aspectRatioEnabled: state.aspectRatioEnabled,
      resolution: state.resolution,
      resolutionEnabled: state.resolutionEnabled,
      thinkingLevel: state.thinkingLevel,
      selectedTools: [...(state.selectedTools || [])],
      prompt: promptEl ? promptEl.value : "",
      naiOptions: {
        ...state.naiOptions,
        negativePrompt: ucEl ? ucEl.value : state.naiOptions.negativePrompt || "",
        characters: (state.naiOptions.characters || []).map((c) => ({ ...c })),
      },
    };
  }

  function getCurrentStudioPayloadForLlm() {
    const promptEl = document.getElementById("prompt-input");
    const ucEl = document.getElementById("nai-uc-input");
    return {
      provider: state.provider,
      model: state.model,
      aspectRatio: state.aspectRatio,
      resolution: state.resolution,
      tools: [...(state.selectedTools || [])],
      prompt: promptEl ? promptEl.value : "",
      negativePrompt: ucEl ? ucEl.value : state.naiOptions.negativePrompt || "",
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

    const promptEl = document.getElementById("prompt-input");
    if (promptEl) promptEl.value = snap.prompt;
    const ucEl = document.getElementById("nai-uc-input");
    if (ucEl) ucEl.value = state.naiOptions.negativePrompt || "";

    renderAllCapabilityControls();
    updatePromptCharCount();
    onCharactersApplied?.();
    if (els.undoBtn) els.undoBtn.hidden = true;
    showToast("Reverted last Prompt Composer apply.", { tone: "info" });
  }

  // ─── Execute LLM Compose & Offline Lint ─────────────────────────────────

  function setBusy(busy, message = "") {
    isBusy = busy;
    const hasConns = Array.isArray(state.llmConnections) && state.llmConnections.length > 0;
    if (els.runBtn) {
      els.runBtn.disabled = busy || !hasConns;
      els.runBtn.textContent = busy ? "Composing…" : "Compose Prompt";
    }
    if (els.lintBtn) els.lintBtn.disabled = busy;
    if (els.statusMsg) els.statusMsg.textContent = message;
  }

  async function handleRunCompose() {
    const idea = els.ideaInput?.value.trim() || "";
    if (composerMode !== "diagnose" && !idea) {
      showToast(
        composerMode === "refine"
          ? "Enter a refinement instruction first."
          : "Enter an image idea to compose.",
        { tone: "warning" }
      );
      els.ideaInput?.focus();
      return;
    }

    const llmConnectionId = els.llmSelect?.value || state.activeLlmConnectionId || "";
    if (!llmConnectionId) {
      showToast("Add an LLM Connection in Settings → LLM Composer first.", { tone: "warning" });
      openLlmSettings?.();
      return;
    }

    const targetPreset =
      els.targetSelect?.value || inferTargetPresetFromStudio(state.provider, state.model);
    const depth = els.depthSelect?.value || "balanced";

    setBusy(true, "Consulting V5 guides, Tag Wiki catalog & LLM connection…");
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
      setBusy(
        false,
        `Composed in ${data.llmMeta?.elapsedMs || 0}ms via ${data.llmMeta?.model || "LLM"}.`
      );
    } catch (err) {
      setBusy(false, err?.message || "Prompt composition failed.");
      showToast(err?.message || "Prompt composition failed.", { tone: "error" });
    }
  }

  async function handleRunOfflineLint() {
    const cur = getCurrentStudioPayloadForLlm();
    const targetPreset =
      els.targetSelect?.value || inferTargetPresetFromStudio(state.provider, state.model);

    setBusy(true, "Running deterministic V5 prompt linter…");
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

      const synthetic = {
        ok: true,
        mode: "lint",
        targetPreset: data.targetPreset,
        parsedFrom: "local-linter",
        result: {
          ...data.result,
          explanation:
            data.lintFixes.length === 0 && data.lintWarnings.length === 0
              ? "No syntax errors or V5 pitfalls detected in the current studio prompt."
              : `Deterministic V5 Linter found ${data.lintFixes.length} auto-fix(es) and ${data.lintWarnings.length} warning(s).`,
        },
        lintFixes: data.lintFixes,
        lintWarnings: data.lintWarnings,
        skillsUsed: ["local-v5-linter"],
        docsUsed: [],
        tagsInjected: 0,
        llmMeta: { model: "Local V5 Linter (Offline)", elapsedMs: 0 },
      };
      lastComposeResponse = synthetic;
      renderComposeResult(synthetic);
      setBusy(
        false,
        `Lint complete: ${data.lintFixes.length} auto-fix(es), ${data.lintWarnings.length} warning(s).`
      );
    } catch (err) {
      setBusy(false, err?.message || "Lint failed.");
      showToast(err?.message || "Prompt lint failed.", { tone: "error" });
    }
  }

  // ─── Render Structured Compose Result Cards ─────────────────────────────

  function renderComposeResult(data) {
    if (!els.resultPanel || !data?.result) return;
    const res = data.result;
    els.resultPanel.hidden = false;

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
          `<div class="composer-note composer-note--fix"><strong>Auto-fixed (${data.lintFixes.length}):</strong><ul>${data.lintFixes
            .map((f) => `<li>${escapeHtml(f)}</li>`)
            .join("")}</ul></div>`
        );
      }
      if (Array.isArray(data.lintWarnings) && data.lintWarnings.length > 0) {
        blocks.push(
          `<div class="composer-note composer-note--warn"><strong>V5 Warnings (${data.lintWarnings.length}):</strong><ul>${data.lintWarnings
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

    const promptEl = document.getElementById("prompt-input");
    const ucEl = document.getElementById("nai-uc-input");

    if (part === "base-replace" && promptEl) {
      promptEl.value = res.basePrompt || "";
      updatePromptCharCount();
      showToast("Applied Base Prompt to studio.", { tone: "success" });
      return;
    }
    if (part === "base-append" && promptEl) {
      promptEl.value = appendCommaText(promptEl.value, res.basePrompt || "");
      updatePromptCharCount();
      showToast("Appended Base Prompt to studio.", { tone: "success" });
      return;
    }
    if (part === "uc-replace") {
      state.naiOptions.negativePrompt = res.negativePrompt || "";
      if (ucEl) ucEl.value = state.naiOptions.negativePrompt;
      showToast("Applied Undesired Content (UC).", { tone: "success" });
      return;
    }
    if (part === "uc-append") {
      state.naiOptions.negativePrompt = appendCommaText(
        ucEl ? ucEl.value : state.naiOptions.negativePrompt,
        res.negativePrompt || ""
      );
      if (ucEl) ucEl.value = state.naiOptions.negativePrompt;
      showToast("Appended Undesired Content (UC).", { tone: "success" });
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
      showToast(
        `${part === "chars-append" ? "Appended" : "Applied"} ${incoming.length} character box${
          incoming.length === 1 ? "" : "es"
        } with spatial positions.`,
        { tone: "success" }
      );
      return;
    }
    if (part === "settings") {
      applySettingsObject(res.recommendedSettings);
      renderAllCapabilityControls();
      showToast("Applied recommended studio settings.", { tone: "success" });
      return;
    }
    if (part === "all") {
      applySettingsObject(res.recommendedSettings);
      if (promptEl && res.basePrompt) {
        promptEl.value = res.basePrompt;
      }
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
      updatePromptCharCount();
      if (state.provider === "novelai" && Array.isArray(res.characters) && res.characters.length > 0) {
        onCharactersApplied?.();
      }
      renderWikiTargetOptions();
      showToast("Applied all composed prompt fields & settings.", {
        tone: "success",
        actionLabel: "Undo",
        onAction: () => restoreUndoSnapshot(),
      });
    }
  }

  // ─── Tag Wiki Catalog Browser ───────────────────────────────────────────

  function renderWikiCategoryBar() {
    if (!els.wikiCatBar) return;
    const totalTags = TAG_CATEGORIES.reduce((s, c) => s + c.tags.length, 0);
    const pills = [
      `<button type="button" class="wiki-cat-pill ${
        !wikiCategory && !wikiShowPitfalls ? "is-active" : ""
      }" data-wiki-cat="">All (${totalTags})</button>`,
      ...TAG_CATEGORIES.map(
        (cat) => `
          <button
            type="button"
            class="wiki-cat-pill ${wikiCategory === cat.id && !wikiShowPitfalls ? "is-active" : ""}"
            data-wiki-cat="${escapeHtml(cat.id)}"
            title="${escapeHtml(cat.group)}"
          >${escapeHtml(cat.name)} <span>(${cat.tags.length})</span></button>
        `
      ),
    ];
    els.wikiCatBar.innerHTML = pills.join("");
  }

  function renderWikiTargetOptions() {
    if (!els.wikiTargetSelect) return;
    const prev = wikiTarget;
    const chars = Array.isArray(state.naiOptions?.characters) ? state.naiOptions.characters : [];
    const options = [
      { value: "base", label: "Insert into: Base Prompt" },
      { value: "uc", label: "Insert into: Undesired Content (UC)" },
      ...chars.map((c, idx) => {
        const preview = (c.prompt || "").trim().slice(0, 22);
        return {
          value: `char:${idx}`,
          label: `Insert into: Character C${idx + 1}${preview ? ` (${preview}…)` : ""}`,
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
    const promptEl = document.getElementById("prompt-input");
    return promptEl ? promptEl.value : "";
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
    const promptEl = document.getElementById("prompt-input");
    if (promptEl) {
      promptEl.value = nextText;
      updatePromptCharCount();
    }
  }

  function renderWikiResults() {
    if (!els.wikiResults) return;
    const activeTags = parseTagSet(getActiveTargetText());

    if (els.wikiPitfallsBtn) {
      els.wikiPitfallsBtn.classList.toggle("is-active", wikiShowPitfalls);
      els.wikiPitfallsBtn.setAttribute("aria-pressed", String(wikiShowPitfalls));
    }

    if (wikiShowPitfalls) {
      const q = wikiQuery.trim().toLowerCase();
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
        els.wikiCountBadge.textContent = `${renames.length} renames · ${pitfalls.length} pitfalls`;
      }

      const renameHtml = renames.length
        ? `
          <div class="wiki-section-heading">NovelAI V5 Official Tag Renames (Avoid Pipe Syntax)</div>
          <div class="wiki-pitfall-list">
            ${renames
              .map(([oldT, newT]) => {
                const inTarget = activeTags.has(newT.toLowerCase());
                return `
                  <div class="wiki-pitfall-card">
                    <div class="wiki-pitfall-top">
                      <span class="wiki-avoid-chip"><s>${escapeHtml(oldT)}</s></span>
                      <span class="wiki-arrow">→</span>
                      <button
                        type="button"
                        class="wiki-tag-insert-btn ${inTarget ? "is-added" : ""}"
                        data-wiki-insert="${escapeHtml(newT)}"
                      >${inTarget ? "✓ " : "+ "}${escapeHtml(newT)}</button>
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
                const firstRec = p.use.split("/")[0].replace(/\s*\([^)]*\)\s*$/, "").trim();
                const inTarget = activeTags.has(firstRec.toLowerCase());
                return `
                  <div class="wiki-pitfall-card">
                    <div class="wiki-pitfall-top">
                      <span class="wiki-avoid-chip">Avoid: ${escapeHtml(p.avoid)}</span>
                      <span class="wiki-arrow">→</span>
                      <span class="wiki-use-chip">${escapeHtml(p.use)}</span>
                      ${
                        firstRec
                          ? `<button type="button" class="mini-btn wiki-quick-use-btn ${inTarget ? "is-added" : ""}" data-wiki-insert="${escapeHtml(firstRec)}">${
                              inTarget ? "✓" : "+"
                            } ${escapeHtml(firstRec)}</button>`
                          : ""
                      }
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
        `<div class="wiki-empty-state">No pitfalls match "${escapeHtml(wikiQuery)}".</div>`;
      return;
    }

    const matches = searchTagCatalog(wikiQuery, {
      categoryId: wikiCategory,
      limit: 160,
    });

    if (els.wikiCountBadge) {
      els.wikiCountBadge.textContent = `${matches.length} tag${matches.length === 1 ? "" : "s"}`;
    }

    if (matches.length === 0) {
      els.wikiResults.innerHTML = `<div class="wiki-empty-state">No verified tags match "${escapeHtml(
        wikiQuery
      )}". Try a simpler keyword or toggle Pitfalls &amp; V5 Renames.</div>`;
      return;
    }

    els.wikiResults.innerHTML = matches
      .map((item) => {
        const inTarget = activeTags.has(item.tag.toLowerCase());
        const srcLabel =
          item.source === "both"
            ? "Danbooru + Gelbooru"
            : item.source === "danbooru"
            ? "Danbooru"
            : "Gelbooru";
        return `
          <div class="wiki-tag-card ${inTarget ? "is-in-target" : ""}">
            <div class="wiki-tag-card-head">
              <button
                type="button"
                class="wiki-tag-insert-btn ${inTarget ? "is-added" : ""}"
                data-wiki-insert="${escapeHtml(item.tag)}"
                title="${inTarget ? "Click to remove from target field" : "Click to insert into target field"}"
              >${inTarget ? "✓ " : "+ "}${escapeHtml(item.tag)}</button>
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

    els.tabComposerBtn?.addEventListener("click", () => setTab("composer"));
    els.tabWikiBtn?.addEventListener("click", () => setTab("wiki"));

    // Composer events
    els.llmSelect?.addEventListener("change", updateSelectedLlmBadge);
    els.configLlmBtn?.addEventListener("click", () => openLlmSettings?.());
    els.noLlmSetupBtn?.addEventListener("click", () => openLlmSettings?.());

    els.modeBar?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-composer-mode]");
      if (btn) setComposerMode(btn.dataset.composerMode);
    });

    els.targetSelect?.addEventListener("change", () => {
      targetPinnedByUser = true;
    });

    els.autoSkillsChk?.addEventListener("change", () => {
      autoDetectSkills = Boolean(els.autoSkillsChk.checked);
    });

    els.skillsChips?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-skill-id]");
      if (!btn) return;
      const id = btn.dataset.skillId;
      if (selectedSkills.has(id)) selectedSkills.delete(id);
      else selectedSkills.add(id);
      renderSkillsChips();
    });

    els.ideaInput?.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleRunCompose();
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
    els.wikiTargetSelect?.addEventListener("change", () => {
      wikiTarget = els.wikiTargetSelect.value || "base";
      renderWikiResults();
    });

    els.wikiSearchInput?.addEventListener("input", () => {
      wikiQuery = els.wikiSearchInput.value || "";
      if (els.wikiClearBtn) els.wikiClearBtn.hidden = !wikiQuery.trim();
      renderWikiResults();
    });

    els.wikiClearBtn?.addEventListener("click", () => {
      wikiQuery = "";
      if (els.wikiSearchInput) els.wikiSearchInput.value = "";
      if (els.wikiClearBtn) els.wikiClearBtn.hidden = true;
      renderWikiResults();
      els.wikiSearchInput?.focus();
    });

    els.wikiPitfallsBtn?.addEventListener("click", () => {
      wikiShowPitfalls = !wikiShowPitfalls;
      renderWikiCategoryBar();
      renderWikiResults();
    });

    els.wikiCatBar?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-wiki-cat]");
      if (!btn) return;
      wikiShowPitfalls = false;
      wikiCategory = btn.dataset.wikiCat || "";
      renderWikiCategoryBar();
      renderWikiResults();
    });

    els.wikiResults?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-wiki-insert]");
      if (!btn) return;
      const tag = btn.dataset.wikiInsert;
      const current = getActiveTargetText();
      const { nextText, action } = toggleTagInCommaString(current, tag);
      setActiveTargetText(nextText);
      renderWikiResults();
      const targetName =
        wikiTarget === "uc"
          ? "Undesired Content"
          : wikiTarget.startsWith("char:")
          ? `Character C${Number(wikiTarget.slice(5)) + 1}`
          : "Base Prompt";
      showToast(
        action === "added"
          ? `Inserted "${tag}" into ${targetName}.`
          : `Removed "${tag}" from ${targetName}.`,
        { tone: action === "added" ? "success" : "info" }
      );
    });
  }

  function syncFromState() {
    syncLlmConnectionsUI();
    if (!targetPinnedByUser && els.targetSelect) {
      els.targetSelect.value = inferTargetPresetFromStudio(state.provider, state.model);
    }
    if (isOpenState && activeTab === "wiki") {
      renderWikiTargetOptions();
      renderWikiResults();
    }
  }

  function init() {
    cacheDom();
    renderWikiCategoryBar();
    renderSkillsChips();
    setComposerMode("compile");
    syncLlmConnectionsUI();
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
