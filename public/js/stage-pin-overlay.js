/**
 * Aperture / AI Image Studio — Temporary Interactive Canvas Spatial Pin Overlay
 * Renders a non-destructive, toggleable coordinate overlay directly over
 * `.preview-canvas-area` so NovelAI V5/V4.5 multi-character pins (C1..C22)
 * can be placed and dragged directly on the generation area.
 */

function clampCoord(val, min = 0, max = 1) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function parseAspectRatioValue(ratioStr) {
  const parts = String(ratioStr || "2:3").split(":").map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return parts[0] / parts[1];
  }
  return 2 / 3;
}

function escapeAttr(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createStagePinOverlay({
  dom,
  state,
  getMaxChars,
  getActiveAspectRatio,
  onChange,
  onVisibilityChange,
  onNotify,
}) {
  let dragState = null;
  let returnFocus = null;

  function isOpen() {
    return !dom.stagePinOverlay.hidden;
  }

  function syncFrameBounds() {
    const area = dom.previewCanvasArea;
    const frame = dom.stagePinFrame;
    if (!area || !frame || !isOpen()) return;

    const areaRect = area.getBoundingClientRect();
    if (areaRect.width < 20 || areaRect.height < 20) return;

    // Reserve clearance at top for the floating pin HUD strip
    const hudHeight = dom.stagePinHud ? dom.stagePinHud.offsetHeight || 40 : 40;
    const padTop = hudHeight + 30;
    area.style.setProperty("--pin-hud-height", `${padTop}px`);
    const padBottom = 16;
    const padX = 16;

    // Pin mode always fits the entire image, even when the preview was zoomed.
    const img = dom.previewImage;
    if (!dom.previewViewport.hidden && img.naturalWidth && img.naturalHeight) {
      const rect = img.getBoundingClientRect();
      frame.style.left = `${rect.left - areaRect.left}px`;
      frame.style.top = `${rect.top - areaRect.top}px`;
      frame.style.width = `${rect.width}px`;
      frame.style.height = `${rect.height}px`;
      return;
    }

    // Otherwise fit a centered composition frame matching the active generation aspect ratio.
    const ratio = parseAspectRatioValue(getActiveAspectRatio());
    const availW = Math.max(80, areaRect.width - padX * 2);
    const availH = Math.max(80, areaRect.height - padTop - padBottom);

    let w = availW;
    let h = w / ratio;
    if (h > availH) {
      h = availH;
      w = h * ratio;
    }
    const left = Math.round((areaRect.width - w) / 2);
    const top = Math.round(padTop + (availH - h) / 2);

    frame.style.left = `${left}px`;
    frame.style.top = `${top}px`;
    frame.style.width = `${Math.round(w)}px`;
    frame.style.height = `${Math.round(h)}px`;
  }

  function updateReadout(charObj, idx) {
    if (!dom.stagePinCoordsReadout) return;
    if (!charObj) {
      dom.stagePinCoordsReadout.textContent = "Tap the frame or add a pin";
      return;
    }
    const x = clampCoord(charObj.x);
    const y = clampCoord(charObj.y);
    dom.stagePinCoordsReadout.textContent = state.naiOptions.useCoords
      ? `C${idx + 1} · x=${x.toFixed(2)}, y=${y.toFixed(2)}`
      : `C${idx + 1} · AI's choice`;
  }

  function render() {
    if (!isOpen()) return;

    const chars = state.naiOptions.characters || [];
    const selectedIdx = Math.max(
      0,
      Math.min(chars.length - 1, Number(state.naiOptions.selectedCharIndex) || 0)
    );
    if (chars.length > 0) {
      state.naiOptions.selectedCharIndex = selectedIdx;
    }

    // HUD quick-select pin pills
    if (dom.stagePinPills) {
      if (chars.length === 0) {
        dom.stagePinPills.replaceChildren();
      } else {
        dom.stagePinPills.innerHTML = chars
          .map((c, idx) => {
            const sel = idx === selectedIdx;
            const snippet = (c.prompt || "").trim().slice(0, 18);
            const title = snippet ? `C${idx + 1}: ${snippet}` : `Select C${idx + 1}`;
            return `<button type="button" class="stage-pin-pill${
              sel ? " is-selected" : ""
            }" aria-pressed="${sel}" data-stage-select-pin="${idx}" title="${escapeAttr(title)}">C${idx + 1}</button>`;
          })
          .join("");
      }
    }

    updateReadout(chars[selectedIdx] || null, selectedIdx);

    // Frame pins
    if (dom.stagePinFrame) {
      const pinsHtml = chars
        .map((c, idx) => {
          const x = clampCoord(c.x);
          const y = clampCoord(c.y);
          const sel = idx === selectedIdx;
          const dragging = dragState && dragState.idx === idx;
          const label = `C${idx + 1}`;
          const promptTip = (c.prompt || "").trim().slice(0, 42);
          const aria = `${label} at x ${x.toFixed(2)}, y ${y.toFixed(2)}${
            promptTip ? `, ${promptTip}` : ""
          }`;
          return `<button type="button" class="stage-pin-dot${
            sel ? " is-selected" : ""
          }${dragging ? " is-dragging" : ""}" data-stage-pin-idx="${idx}" style="left:${(
            x * 100
          ).toFixed(2)}%;top:${(y * 100).toFixed(2)}%" aria-label="${escapeAttr(
            aria
          )}" title="${escapeAttr(aria)}">${label}</button>`;
        })
        .join("");

      dom.stagePinFrame.innerHTML = `
        <div class="stage-pin-grid-lines" aria-hidden="true"></div>
        ${pinsHtml}
      `;
    }

    requestAnimationFrame(syncFrameBounds);
  }

  function focusSelectedPin() {
    const pin = dom.stagePinFrame.querySelector(".is-selected");
    (pin || dom.stagePinAddBtn).focus({ preventScroll: true });
  }

  function setOpen(nextOpen, trigger = dom.naiToggleCanvasPinsBtn) {
    const target = Boolean(nextOpen) && state.provider === "novelai";
    if (!target && !isOpen()) return;
    if (target !== isOpen()) {
      dom.stagePinOverlay.hidden = !target;
      document.documentElement.classList.toggle("is-pin-overlay-open", target);
      dom.previewCanvasArea.classList.toggle("is-pin-mode", target);
      for (const button of [dom.stagePinToggleBtn, dom.naiToggleCanvasPinsBtn]) {
        button.classList.toggle("is-active", target);
        button.setAttribute("aria-pressed", String(target));
      }
      dom.naiToggleCanvasPinsBtn.textContent = target ? "Hide pins" : "Place pins";
      render();
      onVisibilityChange();
    }
    if (target) {
      returnFocus = trigger;
      dom.naiCharsDetails.open = true;
      dom.previewCanvasArea.scrollIntoView({ block: "center" });
      focusSelectedPin();
    } else {
      dragState = null;
      if (state.provider === "novelai") {
        const index = returnFocus.dataset.locateChar;
        const origin = index === undefined ? returnFocus : dom.naiCharList.querySelector(`[data-locate-char="${index}"]`);
        (origin?.getClientRects().length ? origin : dom.stagePinToggleBtn).focus();
      }
      returnFocus = null;
    }
  }

  function addPin(x = null, y = null) {
    const maxChars = getMaxChars();
    if (state.naiOptions.characters.length >= maxChars) {
      onNotify?.(`Maximum ${maxChars} characters reached for this model.`, {
        tone: "warning",
      });
      return false;
    }
    const count = state.naiOptions.characters.length;
    const defaultX = clampCoord(x !== null ? x : 0.25 + (count % 3) * 0.25);
    const defaultY = clampCoord(y !== null ? y : count >= 3 ? 0.65 : 0.5);
    state.naiOptions.characters.push({
      prompt: "",
      uc: "",
      x: defaultX,
      y: defaultY,
    });
    state.naiOptions.selectedCharIndex = state.naiOptions.characters.length - 1;
    state.naiOptions.useCoords = true;
    onChange();
    return true;
  }

  function clientPointToNormalized(clientX, clientY) {
    const frame = dom.stagePinFrame;
    if (!frame) return { x: 0.5, y: 0.5 };
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: clampCoord((clientX - rect.left) / rect.width),
      y: clampCoord((clientY - rect.top) / rect.height),
    };
  }

  function bindEvents() {
    dom.stagePinToggleBtn?.addEventListener("click", () => {
      setOpen(!isOpen(), dom.stagePinToggleBtn);
    });

    dom.stagePinDoneBtn?.addEventListener("click", () => {
      setOpen(false);
    });

    dom.stagePinAddBtn.addEventListener("click", () => {
      if (addPin()) focusSelectedPin();
    });

    dom.stagePinPills?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-stage-select-pin]");
      if (!btn) return;
      const idx = Number(btn.dataset.stageSelectPin);
      if (!Number.isInteger(idx) || !state.naiOptions.characters[idx]) return;
      state.naiOptions.selectedCharIndex = idx;
      onChange();
      focusSelectedPin();
    });

    // Pointer-based drag & click placement directly on `#stage-pin-frame`
    dom.stagePinFrame?.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const pinEl = e.target.closest("[data-stage-pin-idx]");
      if (pinEl) {
        const idx = Number(pinEl.dataset.stagePinIdx);
        if (!Number.isInteger(idx) || !state.naiOptions.characters[idx]) return;
        e.preventDefault();
        state.naiOptions.selectedCharIndex = idx;
        state.naiOptions.useCoords = true;
        dragState = { idx, pointerId: e.pointerId };
        try {
          dom.stagePinFrame.setPointerCapture(e.pointerId);
        } catch {
          // Non-fatal in headless synthetic pointer tests
        }
        pinEl.classList.add("is-dragging");
        updateReadout(state.naiOptions.characters[idx], idx);
        return;
      }

      // Clicked empty canvas inside the composition frame -> place selected pin (or create C1)
      e.preventDefault();
      const { x, y } = clientPointToNormalized(e.clientX, e.clientY);
      if (state.naiOptions.characters.length === 0) {
        if (addPin(x, y)) focusSelectedPin();
        return;
      }
      const idx = Math.max(
        0,
        Math.min(
          state.naiOptions.characters.length - 1,
          Number(state.naiOptions.selectedCharIndex) || 0
        )
      );
      state.naiOptions.characters[idx].x = x;
      state.naiOptions.characters[idx].y = y;
      state.naiOptions.useCoords = true;
      dragState = { idx, pointerId: e.pointerId };
      try {
        dom.stagePinFrame.setPointerCapture(e.pointerId);
      } catch {
        // Non-fatal
      }
      onChange();
    });

    dom.stagePinFrame?.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const charObj = state.naiOptions.characters[dragState.idx];
      if (!charObj) return;
      e.preventDefault();
      const { x, y } = clientPointToNormalized(e.clientX, e.clientY);
      charObj.x = x;
      charObj.y = y;

      // Fast DOM position update without rebuilding innerHTML mid-drag
      const pinEl = dom.stagePinFrame.querySelector(
        `[data-stage-pin-idx="${dragState.idx}"]`
      );
      if (pinEl) {
        pinEl.style.left = `${(x * 100).toFixed(2)}%`;
        pinEl.style.top = `${(y * 100).toFixed(2)}%`;
      }
      updateReadout(charObj, dragState.idx);
    });

    const finishDrag = (e) => {
      if (!dragState) return;
      if (e.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
      try {
        if (dom.stagePinFrame?.hasPointerCapture?.(dragState.pointerId)) {
          dom.stagePinFrame.releasePointerCapture(dragState.pointerId);
        }
      } catch {
        // Non-fatal
      }
      dragState = null;
      onChange();
      focusSelectedPin();
    };

    dom.stagePinFrame?.addEventListener("pointerup", finishDrag);
    dom.stagePinFrame?.addEventListener("pointercancel", finishDrag);

    // Keyboard arrow nudging on focused pin
    dom.stagePinFrame?.addEventListener("keydown", (e) => {
      const pinEl = e.target.closest("[data-stage-pin-idx]");
      if (!pinEl) return;
      const idx = Number(pinEl.dataset.stagePinIdx);
      const charObj = state.naiOptions.characters[idx];
      if (!charObj) return;

      const delta = e.shiftKey ? 0.05 : 0.02;
      let handled = true;
      if (e.key === "ArrowLeft") charObj.x = clampCoord(charObj.x - delta);
      else if (e.key === "ArrowRight") charObj.x = clampCoord(charObj.x + delta);
      else if (e.key === "ArrowUp") charObj.y = clampCoord(charObj.y - delta);
      else if (e.key === "ArrowDown") charObj.y = clampCoord(charObj.y + delta);
      else handled = false;

      if (!handled) return;
      e.preventDefault();
      state.naiOptions.selectedCharIndex = idx;
      state.naiOptions.useCoords = true;
      onChange();
      focusSelectedPin();
    });

    // Keep frame aligned when stage resizes or preview image loads
    const resizeObserver = new ResizeObserver(syncFrameBounds);
    resizeObserver.observe(dom.previewCanvasArea);
    resizeObserver.observe(dom.previewImage);
    resizeObserver.observe(dom.stagePinHud);
  }

  bindEvents();

  return {
    open: (trigger) => setOpen(true, trigger),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen()),
    isOpen,
    render,
    syncFrameBounds,
    addPin,
  };
}
