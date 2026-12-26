/**
 * Full-Window Drag & Drop Overlay (Reference Images vs Metadata Import)
 * + Selective Image Metadata Import Modal Controller
 */

import {
  parseImageMetadata,
  cleanEmphasisWeights,
} from "/shared/image-metadata.js";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;
const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);

const UC_PRESET_LABELS = {
  0: "Heavy",
  1: "Light",
  2: "Furry Focus",
  3: "Human Focus",
  4: "None",
};

const SOURCE_CHANNEL_LABELS = {
  "png-text": "PNG tEXt",
  "png-itxt": "PNG iTXt",
  "png-ztxt": "PNG zTXt",
  "png-exif": "PNG eXIf",
  "webp-exif": "WebP EXIF",
  "webp-xmp": "WebP XMP",
  "jpeg-exif": "JPEG EXIF",
  "jpeg-xmp": "JPEG XMP",
  "stealth-alpha": "NovelAI Stealth Alpha",
  "stealth-rgb": "NovelAI Stealth RGB",
};

function isAcceptedImageFile(file) {
  if (!file) return false;
  const mime = (file.type || "").toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(mime)) return true;
  if (!mime && IMAGE_EXT_RE.test(file.name || "")) return true;
  return false;
}

function hasFileTransfer(e) {
  const types = e?.dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i++) {
    if (types[i] === "Files") return true;
  }
  return false;
}

async function decodeImageRgbaInBrowser(bytes, mimeType) {
  const blob = new Blob([bytes], { type: mimeType || "image/png" });

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, {
        premultiplyAlpha: "none",
        colorSpaceConversion: "none",
      });
      const width = bitmap.width;
      const height = bitmap.height;
      const canvas =
        typeof OffscreenCanvas === "function"
          ? new OffscreenCanvas(width, height)
          : Object.assign(document.createElement("canvas"), { width, height });
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const imgData = ctx.getImageData(0, 0, width, height);
        if (typeof bitmap.close === "function") bitmap.close();
        return { rgba: imgData.data, width, height };
      }
      if (typeof bitmap.close === "function") bitmap.close();
    } catch {
      // Fall through to HTMLImageElement decode
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const width = img.naturalWidth;
        const height = img.naturalHeight;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error("Canvas 2D context unavailable"));
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, width, height);
        URL.revokeObjectURL(url);
        resolve({ rgba: imgData.data, width, height });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export async function parseImageMetadataFromFile(file) {
  const buf = await file.arrayBuffer();
  return parseImageMetadata(new Uint8Array(buf), {
    decodeRgba: decodeImageRgbaInBrowser,
  });
}

function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = hidden;
  if (hidden) el.setAttribute("hidden", "");
  else el.removeAttribute("hidden");
}

function createChipEl(label, value) {
  const span = document.createElement("span");
  span.className = "meta-setting-chip";
  const k = document.createElement("span");
  k.className = "meta-setting-chip-k";
  k.textContent = label;
  const v = document.createElement("strong");
  v.className = "meta-setting-chip-v mono-readout";
  v.textContent = value;
  span.append(k, v);
  return span;
}

export function createDropAndImportController({
  state,
  getModelCapabilities,
  ingestReferenceFiles,
  selectProvider,
  selectModel,
  renderAllCapabilityControls,
  updatePromptCharCount,
  onCharactersImported,
  showToast,
  isOtherModalOpen = () => false,
}) {
  const els = {
    overlay: document.getElementById("window-drop-overlay"),
    zoneRef: document.getElementById("drop-zone-reference"),
    zoneMeta: document.getElementById("drop-zone-metadata"),
    zoneRefSub: document.getElementById("drop-zone-ref-sub"),
    importMetaBtn: document.getElementById("import-metadata-btn"),
    metaFileInput: document.getElementById("metadata-file-input"),

    backdrop: document.getElementById("metadata-import-backdrop"),
    modal: document.getElementById("metadata-import-modal"),
    form: document.getElementById("metadata-import-form"),
    closeBtn: document.getElementById("close-metadata-modal-btn"),
    cancelBtn: document.getElementById("cancel-metadata-modal-btn"),
    applyBtn: document.getElementById("apply-metadata-modal-btn"),
    thumb: document.getElementById("meta-import-thumb"),
    filename: document.getElementById("meta-import-filename"),
    formatBadge: document.getElementById("meta-import-format-badge"),
    channelBadge: document.getElementById("meta-import-channel-badge"),
    dimsBadge: document.getElementById("meta-import-dims-badge"),
    warningsBox: document.getElementById("meta-import-warnings"),
    selectAllBtn: document.getElementById("meta-select-all-btn"),
    promptOnlyBtn: document.getElementById("meta-prompt-only-btn"),
    selectNoneBtn: document.getElementById("meta-select-none-btn"),

    rowPositive: document.getElementById("meta-row-positive"),
    chkPositive: document.getElementById("meta-chk-positive"),
    previewPositive: document.getElementById("meta-preview-positive"),

    rowNegative: document.getElementById("meta-row-negative"),
    chkNegative: document.getElementById("meta-chk-negative"),
    previewNegative: document.getElementById("meta-preview-negative"),

    rowSettings: document.getElementById("meta-row-settings"),
    chkSettings: document.getElementById("meta-chk-settings"),
    previewSettings: document.getElementById("meta-preview-settings"),

    rowCharacters: document.getElementById("meta-row-characters"),
    chkCharacters: document.getElementById("meta-chk-characters"),
    charCountBadge: document.getElementById("meta-char-count-badge"),
    charModeWrap: document.getElementById("meta-char-mode-wrap"),
    previewCharacters: document.getElementById("meta-preview-characters"),

    rowSeed: document.getElementById("meta-row-seed"),
    chkSeed: document.getElementById("meta-chk-seed"),
    previewSeed: document.getElementById("meta-preview-seed"),

    chkCleanWeights: document.getElementById("meta-chk-clean-weights"),
    cleanWeightsHint: document.getElementById("meta-clean-weights-hint"),
    chkAttachRef: document.getElementById("meta-chk-attach-ref"),
    attachRefLabel: document.getElementById("meta-attach-ref-label"),

    rawDetails: document.getElementById("meta-raw-details"),
    rawPre: document.getElementById("meta-raw-pre"),
    summaryText: document.getElementById("meta-import-summary"),
  };

  let dragDepth = 0;
  let activeSession = null; // { file, allFiles, parsed, thumbUrl }
  let lastTriggerEl = null;

  function isModalOpen() {
    return Boolean(els.modal && !els.modal.hidden && els.modal.classList.contains("is-open"));
  }

  function clearZoneHighlights() {
    els.zoneRef?.classList.remove("is-zone-hover");
    els.zoneMeta?.classList.remove("is-zone-hover");
  }

  function showDropOverlay() {
    if (!els.overlay) return;
    const modelCap = getModelCapabilities(state.model, state.provider);
    const maxRef = Number(modelCap.maxReferenceImages) || 0;
    const refDisabled = maxRef === 0;

    if (els.zoneRef) {
      els.zoneRef.classList.toggle("is-zone-disabled", refDisabled);
      els.zoneRef.setAttribute("aria-disabled", String(refDisabled));
    }
    if (els.zoneRefSub) {
      els.zoneRefSub.textContent = refDisabled
        ? `${modelCap.name} is text-to-image only (0 reference slots)`
        : `${state.referenceImages.length} / ${maxRef} slots used · ${modelCap.name}`;
    }

    setHidden(els.overlay, false);
    els.overlay.classList.add("is-visible");
    els.overlay.setAttribute("aria-hidden", "false");
  }

  function hideDropOverlay() {
    dragDepth = 0;
    clearZoneHighlights();
    if (!els.overlay) return;
    els.overlay.classList.remove("is-visible");
    setHidden(els.overlay, true);
    els.overlay.setAttribute("aria-hidden", "true");
  }

  function hasImportableSettings(parsed) {
    const s = parsed?.settings;
    if (!s) return false;
    return Boolean(
      s.model ||
        s.steps !== null ||
        s.scale !== null ||
        s.sampler ||
        (s.width && s.height) ||
        s.ucPreset !== null
    );
  }

  function getSelectedCharMode() {
    const checked = els.modal?.querySelector('input[name="meta-char-mode"]:checked');
    return checked ? checked.value : "overwrite";
  }

  function updateSummaryAndButtons() {
    if (!activeSession) return;
    const chosen = [];
    if (els.chkPositive?.checked && !els.chkPositive.disabled) chosen.push("Prompt");
    if (els.chkNegative?.checked && !els.chkNegative.disabled) chosen.push("Negative / UC");
    if (els.chkSettings?.checked && !els.chkSettings.disabled) chosen.push("Settings");
    if (els.chkCharacters?.checked && !els.chkCharacters.disabled) {
      chosen.push(`Characters (${getSelectedCharMode()})`);
    }
    if (els.chkSeed?.checked && !els.chkSeed.disabled) chosen.push("Seed");
    if (els.chkAttachRef?.checked && !els.chkAttachRef.disabled) chosen.push("Reference Frame");

    if (els.summaryText) {
      els.summaryText.textContent =
        chosen.length > 0
          ? `Will apply: ${chosen.join(" · ")}`
          : "Select at least one section to import";
    }
    if (els.applyBtn) {
      els.applyBtn.disabled = chosen.length === 0;
    }

    if (els.charModeWrap) {
      els.charModeWrap.classList.toggle(
        "is-disabled",
        !(els.chkCharacters?.checked && !els.chkCharacters.disabled)
      );
    }
  }

  function populateModal(file, parsed) {
    if (activeSession?.thumbUrl) {
      URL.revokeObjectURL(activeSession.thumbUrl);
    }
    const thumbUrl = URL.createObjectURL(file);
    activeSession = { file, parsed, thumbUrl };

    if (els.thumb) {
      els.thumb.src = thumbUrl;
      els.thumb.alt = `Preview of ${file.name || "dropped image"}`;
    }
    if (els.filename) els.filename.textContent = file.name || "dropped-image";
    if (els.formatBadge) els.formatBadge.textContent = parsed.formatLabel || "Image Metadata";
    if (els.channelBadge) {
      els.channelBadge.textContent =
        SOURCE_CHANNEL_LABELS[parsed.sourceChannel] || parsed.sourceChannel || "Embedded";
    }
    if (els.dimsBadge) {
      const w = parsed.dimensions?.width;
      const h = parsed.dimensions?.height;
      els.dimsBadge.textContent = w && h ? `${w}×${h}` : "Unknown size";
    }

    // Warnings (including cross-provider branch notice)
    const warnings = [...(parsed.warnings || [])];
    if (parsed.provider === "novelai" && state.provider !== "novelai") {
      warnings.unshift(
        `Importing NovelAI settings, UC, characters, or seed will switch the studio branch from ${state.provider.toUpperCase()} to NovelAI.`
      );
    }
    if (els.warningsBox) {
      els.warningsBox.innerHTML = "";
      if (warnings.length > 0) {
        for (const msg of warnings) {
          const p = document.createElement("p");
          p.className = "meta-warning-line";
          p.textContent = msg;
          els.warningsBox.appendChild(p);
        }
        setHidden(els.warningsBox, false);
      } else {
        setHidden(els.warningsBox, true);
      }
    }

    // 1. Positive Prompt
    const hasPos = Boolean(parsed.positivePrompt && parsed.positivePrompt.trim());
    if (els.chkPositive) {
      els.chkPositive.disabled = !hasPos;
      els.chkPositive.checked = hasPos;
    }
    els.rowPositive?.classList.toggle("is-empty", !hasPos);
    if (els.previewPositive) {
      els.previewPositive.textContent = hasPos
        ? parsed.positivePrompt
        : "(No positive prompt found in image metadata)";
    }

    // 2. Negative Prompt / UC
    const hasNeg = Boolean(
      (parsed.negativePrompt && parsed.negativePrompt.trim()) ||
        (parsed.provider === "novelai" && parsed.settings?.ucPreset !== null && parsed.settings?.ucPreset !== undefined)
    );
    if (els.chkNegative) {
      els.chkNegative.disabled = !hasNeg;
      els.chkNegative.checked = Boolean(parsed.negativePrompt && parsed.negativePrompt.trim());
    }
    els.rowNegative?.classList.toggle("is-empty", !hasNeg);
    if (els.previewNegative) {
      if (parsed.negativePrompt && parsed.negativePrompt.trim()) {
        els.previewNegative.textContent = parsed.negativePrompt;
      } else if (parsed.provider === "novelai" && parsed.settings?.ucPreset !== null) {
        els.previewNegative.textContent = `(Custom UC empty — uses Preset: ${
          UC_PRESET_LABELS[parsed.settings.ucPreset] || "Light"
        })`;
      } else {
        els.previewNegative.textContent = "(No negative prompt / UC found)";
      }
    }

    // 3. Generation Settings
    const hasSettings = hasImportableSettings(parsed);
    if (els.chkSettings) {
      els.chkSettings.disabled = !hasSettings;
      els.chkSettings.checked = hasSettings;
    }
    els.rowSettings?.classList.toggle("is-empty", !hasSettings);
    if (els.previewSettings) {
      els.previewSettings.innerHTML = "";
      if (hasSettings) {
        const s = parsed.settings;
        if (s.model) els.previewSettings.appendChild(createChipEl("Model", s.model));
        if (s.aspectRatio && s.resolution) {
          els.previewSettings.appendChild(
            createChipEl(
              "Canvas",
              `${s.aspectRatio} · ${s.resolution}${s.width && s.height ? ` (${s.width}×${s.height})` : ""}`
            )
          );
        }
        if (s.steps !== null && s.steps !== undefined) {
          els.previewSettings.appendChild(createChipEl("Steps", String(s.steps)));
        }
        if (s.scale !== null && s.scale !== undefined) {
          els.previewSettings.appendChild(createChipEl("CFG", Number(s.scale).toFixed(1)));
        }
        if (s.cfgRescale) {
          els.previewSettings.appendChild(createChipEl("Rescale", Number(s.cfgRescale).toFixed(2)));
        }
        if (s.sampler) els.previewSettings.appendChild(createChipEl("Sampler", s.sampler));
        if (s.noiseSchedule) {
          els.previewSettings.appendChild(createChipEl("Schedule", s.noiseSchedule));
        }
        if (s.ucPreset !== null && s.ucPreset !== undefined) {
          els.previewSettings.appendChild(
            createChipEl("UC Preset", UC_PRESET_LABELS[s.ucPreset] || String(s.ucPreset))
          );
        }
        if (s.qualityToggle === true) {
          els.previewSettings.appendChild(createChipEl("Quality Tags", "ON"));
        } else if (s.qualityToggle === false) {
          els.previewSettings.appendChild(createChipEl("Quality Tags", "OFF"));
        }
        if (s.transparentBg) els.previewSettings.appendChild(createChipEl("Alpha", "RGBA"));
        if (s.varietyPlus) els.previewSettings.appendChild(createChipEl("Variety+", "ON"));
      } else {
        const emptyNote = document.createElement("span");
        emptyNote.className = "meta-empty-note";
        emptyNote.textContent = "(No numeric generation settings found)";
        els.previewSettings.appendChild(emptyNote);
      }
    }

    // 4. Multi-Character Prompts & Coordinates
    const chars = Array.isArray(parsed.characters) ? parsed.characters : [];
    const hasChars = chars.length > 0;
    if (els.chkCharacters) {
      els.chkCharacters.disabled = !hasChars;
      els.chkCharacters.checked = hasChars;
    }
    els.rowCharacters?.classList.toggle("is-empty", !hasChars);
    if (els.charCountBadge) {
      els.charCountBadge.textContent = hasChars
        ? `${chars.length} ${chars.length === 1 ? "character" : "characters"}${
            parsed.useCoords ? " · Coords ON" : ""
          }`
        : "0";
    }
    const overwriteRadio = els.modal?.querySelector('input[name="meta-char-mode"][value="overwrite"]');
    if (overwriteRadio) overwriteRadio.checked = true;
    setHidden(els.charModeWrap, !hasChars);

    if (els.previewCharacters) {
      els.previewCharacters.innerHTML = "";
      if (hasChars) {
        chars.forEach((ch, idx) => {
          const item = document.createElement("div");
          item.className = "meta-char-preview-item";
          const head = document.createElement("div");
          head.className = "meta-char-preview-head";
          const badge = document.createElement("span");
          badge.className = "mono-badge";
          badge.textContent = `C${idx + 1} (${Number(ch.x).toFixed(2)}, ${Number(ch.y).toFixed(2)})`;
          head.appendChild(badge);
          if (ch.uc) {
            const ucTag = document.createElement("span");
            ucTag.className = "meta-char-uc-note";
            ucTag.textContent = `UC: ${ch.uc}`;
            head.appendChild(ucTag);
          }
          const body = document.createElement("div");
          body.className = "meta-char-preview-text";
          body.textContent = ch.prompt || "(empty prompt)";
          item.append(head, body);
          els.previewCharacters.appendChild(item);
        });
      } else {
        const empty = document.createElement("span");
        empty.className = "meta-empty-note";
        empty.textContent = "(No multi-character prompts found)";
        els.previewCharacters.appendChild(empty);
      }
    }

    // 5. Image Seed (unchecked by default so users consciously opt into seed locking)
    const hasSeed = parsed.seed !== null && parsed.seed !== undefined;
    if (els.chkSeed) {
      els.chkSeed.disabled = !hasSeed;
      els.chkSeed.checked = false;
    }
    els.rowSeed?.classList.toggle("is-empty", !hasSeed);
    if (els.previewSeed) {
      els.previewSeed.textContent = hasSeed
        ? `${parsed.seed} (unchecked by default — tick to lock this exact seed)`
        : "(No seed recorded)";
    }

    // Modifiers
    if (els.chkCleanWeights) {
      els.chkCleanWeights.checked = false;
    }
    if (els.cleanWeightsHint) {
      els.cleanWeightsHint.textContent = parsed.suggestCleanWeights
        ? "Recommended when porting V4.5 / A1111 weights to NovelAI V5"
        : "Strips positive numeric weights & {}/[] brackets on import";
    }

    const currentCap = getModelCapabilities(state.model, state.provider);
    const targetSupportsRef =
      parsed.provider === "novelai" || (Number(currentCap.maxReferenceImages) || 0) > 0;
    if (els.chkAttachRef) {
      els.chkAttachRef.disabled = !targetSupportsRef;
      els.chkAttachRef.checked = false;
    }
    if (els.attachRefLabel) {
      els.attachRefLabel.textContent = targetSupportsRef
        ? "Also attach this image as a Reference Frame"
        : `Reference frames unavailable on ${currentCap.name}`;
    }

    // Raw Inspector
    if (els.rawDetails) els.rawDetails.open = false;
    if (els.rawPre) {
      try {
        els.rawPre.textContent = JSON.stringify(parsed.rawFields || {}, null, 2);
      } catch {
        els.rawPre.textContent = String(parsed.rawSource || "");
      }
    }

    updateSummaryAndButtons();
  }

  function openModal(file, parsed) {
    if (!els.modal) return;
    lastTriggerEl = document.activeElement;
    populateModal(file, parsed);

    if (els.backdrop) {
      setHidden(els.backdrop, false);
      els.backdrop.classList.add("is-open");
      els.backdrop.setAttribute("aria-hidden", "false");
    }
    setHidden(els.modal, false);
    els.modal.classList.add("is-open");
    els.modal.setAttribute("aria-hidden", "false");
    document.body?.classList.add("modal-open");

    window.requestAnimationFrame(() => {
      (els.applyBtn && !els.applyBtn.disabled ? els.applyBtn : els.closeBtn || els.modal).focus();
    });
  }

  function closeModal() {
    if (!els.modal) return;
    els.modal.classList.remove("is-open");
    setHidden(els.modal, true);
    els.modal.setAttribute("aria-hidden", "true");

    if (els.backdrop) {
      els.backdrop.classList.remove("is-open");
      setHidden(els.backdrop, true);
      els.backdrop.setAttribute("aria-hidden", "true");
    }

    if (!isOtherModalOpen()) {
      document.body?.classList.remove("modal-open");
    }

    if (activeSession?.thumbUrl) {
      URL.revokeObjectURL(activeSession.thumbUrl);
    }
    activeSession = null;

    if (lastTriggerEl && typeof lastTriggerEl.focus === "function" && document.contains(lastTriggerEl)) {
      lastTriggerEl.focus();
    }
    lastTriggerEl = null;
  }

  async function applySelectedImport() {
    if (!activeSession) return;
    const { file, parsed } = activeSession;

    const doPos = Boolean(els.chkPositive?.checked && !els.chkPositive.disabled);
    const doNeg = Boolean(els.chkNegative?.checked && !els.chkNegative.disabled);
    const doSettings = Boolean(els.chkSettings?.checked && !els.chkSettings.disabled);
    const doChars = Boolean(els.chkCharacters?.checked && !els.chkCharacters.disabled);
    const doSeed = Boolean(els.chkSeed?.checked && !els.chkSeed.disabled);
    const doCleanWeights = Boolean(els.chkCleanWeights?.checked);
    const doAttachRef = Boolean(els.chkAttachRef?.checked && !els.chkAttachRef.disabled);
    const charMode = getSelectedCharMode();

    const applied = [];

    // Switch branch to NovelAI if importing NovelAI-specific fields
    const needsNovelAiBranch =
      parsed.provider === "novelai" && (doSettings || doNeg || doChars || doSeed);
    if (needsNovelAiBranch && state.provider !== "novelai") {
      selectProvider("novelai");
    }

    // 1. Settings
    if (doSettings && parsed.settings) {
      const s = parsed.settings;
      if (s.provider === "novelai" && s.model) {
        selectModel(s.model, "novelai");
      }

      const activeCap = getModelCapabilities(state.model, state.provider);
      if (s.aspectRatio && activeCap.aspectRatios?.includes(s.aspectRatio)) {
        state.aspectRatioEnabled = true;
        state.aspectRatio = s.aspectRatio;
      }
      if (s.resolution && activeCap.resolutions?.some((r) => r.id === s.resolution)) {
        state.resolutionEnabled = true;
        state.resolution = s.resolution;
      }

      if (state.provider === "novelai") {
        const isV5Medium = state.model === "nai-diffusion-5-full-medium";
        const isV5 = state.model.startsWith("nai-diffusion-5");
        if (s.steps !== null && s.steps !== undefined && !isV5Medium) {
          state.naiOptions.steps = s.steps;
        }
        if (s.scale !== null && s.scale !== undefined) {
          state.naiOptions.scale = s.scale;
        }
        if (s.cfgRescale !== null && s.cfgRescale !== undefined && !isV5Medium) {
          state.naiOptions.cfgRescale = s.cfgRescale;
        }
        if (s.sampler && !isV5Medium) {
          state.naiOptions.sampler = s.sampler;
        }
        if (s.noiseSchedule) {
          state.naiOptions.noiseSchedule = isV5 ? "karras" : s.noiseSchedule;
        }
        if (s.ucPreset !== null && s.ucPreset !== undefined) {
          state.naiOptions.ucPreset = s.ucPreset;
        }

        // Sync NovelAI capability tool toggles cleanly
        const allowedToolIds = new Set((activeCap.tools || []).map((t) => t.id));
        const nextTools = new Set(state.selectedTools);
        const toggleTool = (id, enabled) => {
          if (!allowedToolIds.has(id) || enabled === null || enabled === undefined) return;
          if (enabled) nextTools.add(id);
          else nextTools.delete(id);
        };
        toggleTool("quality_tags", s.qualityToggle);
        toggleTool("transparent_bg", s.transparentBg);
        toggleTool("variety_plus", s.varietyPlus);
        toggleTool("auto_text_block", s.autoTextBlock);
        state.selectedTools = Array.from(nextTools);
      }
      applied.push("settings");
    }

    // 2. Positive Prompt
    if (doPos) {
      const nextPrompt = doCleanWeights
        ? cleanEmphasisWeights(parsed.positivePrompt)
        : parsed.positivePrompt;
      state.prompt = nextPrompt;
      const promptInput = document.getElementById("prompt-input");
      if (promptInput) promptInput.value = nextPrompt;
      applied.push("positive prompt");
    }

    // 3. Negative Prompt / UC
    if (doNeg) {
      const nextNeg = doCleanWeights
        ? cleanEmphasisWeights(parsed.negativePrompt)
        : parsed.negativePrompt;
      state.naiOptions.negativePrompt = nextNeg;
      const ucInput = document.getElementById("nai-uc-input");
      if (ucInput) ucInput.value = nextNeg;
      applied.push("negative prompt");
    }

    // 4. Characters & Spatial Positions
    if (doChars && Array.isArray(parsed.characters) && parsed.characters.length > 0) {
      const maxChars = state.model.startsWith("nai-diffusion-5") ? 22 : 6;
      const importedChars = parsed.characters.map((ch) => ({
        prompt: doCleanWeights ? cleanEmphasisWeights(ch.prompt) : ch.prompt,
        uc: doCleanWeights ? cleanEmphasisWeights(ch.uc) : ch.uc,
        x: Number.isFinite(Number(ch.x)) ? Number(ch.x) : 0.5,
        y: Number.isFinite(Number(ch.y)) ? Number(ch.y) : 0.5,
      }));

      if (charMode === "append") {
        state.naiOptions.characters = [...state.naiOptions.characters, ...importedChars].slice(
          0,
          maxChars
        );
      } else {
        state.naiOptions.characters = importedChars.slice(0, maxChars);
        state.naiOptions.selectedCharIndex = 0;
      }
      state.naiOptions.useCoords = Boolean(parsed.useCoords);
      applied.push(
        `${importedChars.length} ${importedChars.length === 1 ? "character" : "characters"} (${charMode})`
      );
    }

    // 5. Image Seed
    if (doSeed && parsed.seed !== null && parsed.seed !== undefined) {
      state.naiOptions.seed = String(parsed.seed);
      const seedInput = document.getElementById("nai-seed-input");
      if (seedInput) seedInput.value = String(parsed.seed);
      applied.push(`seed ${parsed.seed}`);
    }

    renderAllCapabilityControls();
    updatePromptCharCount();
    if (doChars && typeof onCharactersImported === "function") {
      onCharactersImported();
    }

    closeModal();

    if (doAttachRef && file) {
      await ingestReferenceFiles([file], "metadata-import");
    }

    if (applied.length > 0) {
      showToast(`Imported ${applied.join(", ")} from ${file.name || "image"}.`, {
        tone: "success",
      });
    }
  }

  async function inspectFileForMetadata(file, { allFiles = [file], fallbackToRefOnEmpty = false } = {}) {
    if (!file) return;
    if (!isAcceptedImageFile(file)) {
      showToast(`"${file.name || "File"}" is not a supported PNG, JPEG, or WebP image.`, {
        tone: "warning",
      });
      return;
    }

    try {
      const parsed = await parseImageMetadataFromFile(file);
      if (parsed && parsed.detected) {
        openModal(file, parsed);
        if (allFiles.length > 1) {
          showToast(
            `Inspecting metadata from "${file.name}" (first of ${allFiles.length} dropped files).`,
            { tone: "info" }
          );
        }
        return;
      }

      if (fallbackToRefOnEmpty) {
        await ingestReferenceFiles(allFiles, "drop");
        return;
      }

      showToast(
        `No generation metadata found in "${file.name || "image"}" (checked PNG chunks, WebP EXIF/XMP & NovelAI stealth alpha).`,
        {
          tone: "warning",
          actionLabel: "Add as Reference Instead",
          onAction: () => {
            ingestReferenceFiles(allFiles, "drop");
          },
        }
      );
    } catch (err) {
      showToast(`Failed to inspect image metadata: ${err?.message || "unreadable image"}`, {
        tone: "error",
      });
    }
  }

  function bindEvents() {
    // Full-window drag & drop lifecycle
    window.addEventListener("dragenter", (e) => {
      if (!hasFileTransfer(e) || isOtherModalOpen() || isModalOpen()) return;
      e.preventDefault();
      dragDepth += 1;
      if (dragDepth === 1) {
        showDropOverlay();
      }
    });

    window.addEventListener("dragover", (e) => {
      if (!hasFileTransfer(e) || isOtherModalOpen() || isModalOpen()) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
      if (els.overlay?.hidden) {
        dragDepth = Math.max(1, dragDepth);
        showDropOverlay();
      }
      const inRef = Boolean(els.zoneRef && e.target instanceof Node && els.zoneRef.contains(e.target));
      const inMeta = Boolean(els.zoneMeta && e.target instanceof Node && els.zoneMeta.contains(e.target));
      els.zoneRef?.classList.toggle("is-zone-hover", inRef);
      els.zoneMeta?.classList.toggle("is-zone-hover", inMeta);
    });

    window.addEventListener("dragleave", (e) => {
      if (dragDepth <= 0) return;
      dragDepth -= 1;
      if (dragDepth <= 0 || e.relatedTarget === null) {
        hideDropOverlay();
      }
    });

    window.addEventListener("drop", (e) => {
      const overlayWasOpen = Boolean(els.overlay && !els.overlay.hidden);
      if (!hasFileTransfer(e) && !overlayWasOpen) return;
      e.preventDefault();

      const droppedOnRef = Boolean(
        els.zoneRef && e.target instanceof Node && els.zoneRef.contains(e.target)
      );
      const droppedOnMeta = Boolean(
        els.zoneMeta && e.target instanceof Node && els.zoneMeta.contains(e.target)
      );
      hideDropOverlay();

      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length === 0) return;

      const imageFiles = files.filter(isAcceptedImageFile);
      if (imageFiles.length === 0) {
        showToast("Drop PNG, JPEG, or WebP image files.", { tone: "warning" });
        return;
      }

      if (droppedOnRef) {
        ingestReferenceFiles(imageFiles, "drop");
      } else if (droppedOnMeta) {
        inspectFileForMetadata(imageFiles[0], { allFiles: imageFiles, fallbackToRefOnEmpty: false });
      } else {
        // Dropped on neutral backdrop -> smart detect (open import modal if metadata exists, else attach reference)
        inspectFileForMetadata(imageFiles[0], { allFiles: imageFiles, fallbackToRefOnEmpty: true });
      }
    });

    window.addEventListener("blur", () => {
      if (dragDepth > 0 || (els.overlay && !els.overlay.hidden)) {
        hideDropOverlay();
      }
    });

    document.addEventListener("dragend", () => {
      if (dragDepth > 0 || (els.overlay && !els.overlay.hidden)) {
        hideDropOverlay();
      }
    });

    // Direct Import Metadata button + hidden file picker (for click/mobile workflows)
    els.importMetaBtn?.addEventListener("click", () => {
      els.metaFileInput?.click();
    });

    els.metaFileInput?.addEventListener("change", (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length > 0) {
        inspectFileForMetadata(files[0], { allFiles: files, fallbackToRefOnEmpty: false });
      }
    });

    // Modal controls
    els.closeBtn?.addEventListener("click", closeModal);
    els.cancelBtn?.addEventListener("click", closeModal);
    els.backdrop?.addEventListener("click", closeModal);

    els.form?.addEventListener("submit", (e) => {
      e.preventDefault();
      applySelectedImport();
    });

    const toggleCheckboxEls = [
      els.chkPositive,
      els.chkNegative,
      els.chkSettings,
      els.chkCharacters,
      els.chkSeed,
      els.chkAttachRef,
    ];
    for (const chk of toggleCheckboxEls) {
      chk?.addEventListener("change", updateSummaryAndButtons);
    }

    els.modal?.querySelectorAll('input[name="meta-char-mode"]').forEach((radio) => {
      radio.addEventListener("change", updateSummaryAndButtons);
    });

    els.selectAllBtn?.addEventListener("click", () => {
      for (const chk of [els.chkPositive, els.chkNegative, els.chkSettings, els.chkCharacters, els.chkSeed]) {
        if (chk && !chk.disabled) chk.checked = true;
      }
      updateSummaryAndButtons();
    });

    els.promptOnlyBtn?.addEventListener("click", () => {
      if (els.chkPositive && !els.chkPositive.disabled) els.chkPositive.checked = true;
      if (els.chkNegative && !els.chkNegative.disabled) els.chkNegative.checked = true;
      for (const chk of [els.chkSettings, els.chkCharacters, els.chkSeed]) {
        if (chk) chk.checked = false;
      }
      updateSummaryAndButtons();
    });

    els.selectNoneBtn?.addEventListener("click", () => {
      for (const chk of [
        els.chkPositive,
        els.chkNegative,
        els.chkSettings,
        els.chkCharacters,
        els.chkSeed,
        els.chkAttachRef,
      ]) {
        if (chk) chk.checked = false;
      }
      updateSummaryAndButtons();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (isModalOpen()) {
        e.preventDefault();
        closeModal();
      } else if (els.overlay && !els.overlay.hidden) {
        e.preventDefault();
        hideDropOverlay();
      }
    });
  }

  return {
    init: bindEvents,
    isModalOpen,
    inspectFileForMetadata,
    openModal,
    closeModal,
  };
}
