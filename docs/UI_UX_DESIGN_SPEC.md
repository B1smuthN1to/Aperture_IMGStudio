# Aperture / AI Image Studio — UI & UX Design Specification

> **Scope note:** This specification documents the initial **Google Gemini** and **OpenAI** darkroom layout. **NovelAI** V5/V4.5 controls, the three selectable layout themes, and the server-side AES-256-GCM endpoint vault were added in v1.1.

## 1. Design Philosophy & Visual Language

**Aperture** is designed as a **precision optical darkroom and imaging atelier** rather than a generic chatbot wrapper. Every visual and interactive choice serves accurate color evaluation, rapid multi-model parameter control, and truthful API feedback across **Google Gemini (Nano Banana family)** and **OpenAI (GPT-Image & DALL·E family)**.

### 1.1 Aesthetic Principles
1. **Neutral Darkroom Chromaticity**:
   - Canvas (`--bg-canvas: #07090c`), app shell (`--bg-app: #0b0d10`), and crisp control panels (`--bg-panel: #12161c`) use strictly low-saturation cool obsidian tones so generated artwork never suffers simultaneous-contrast color casts.
   - Zero generic AI-purple gradients or neon glows.
2. **Intentional Semantic Color Coding**:
   - **Studio Primary Accent (`--accent: #f59e0b`, hover `#fbbf24`)**: Warm safelight amber reserved for the primary `Generate` CTA, active parameter toggles, and keyboard focus borders (`--border-focus`).
   - **Google Gemini Accent (`--gemini-accent: #38bdf8`)**: Crisp optical cyan identifying Nano Banana models, Gemini history badges, and `Direct Gemini` routing indicators.
   - **OpenAI Accent (`--openai-accent: #34d399`)**: Precision emerald identifying GPT-Image / DALL·E models, OpenAI history badges, and `Direct OpenAI` routing indicators.
3. **Optical Monospace Instrumentation**:
   - Technical telemetry—pixel dimensions (`2720×1530`), elapsed generation timers (`3.4s`), zoom factors (`100%` / `Fit`), prompt character counters, and model transport headers—uses `--font-mono` with `font-variant-numeric: tabular-nums` so numbers never jitter horizontally during live updates.
4. **Zero Native Browser Dialogs**:
   - Destructive confirmations (Delete All History), routing configuration, and errors use inline two-step confirmation bars, accessible `<dialog>` modals, and live status banners—never `window.alert()`, `window.confirm()`, or `window.prompt()`.

### 1.2 WCAG 2.1 Contrast Verification
| Foreground Token | Value | Primary Surface | Contrast Ratio | WCAG Rating |
| :--- | :--- | :--- | :--- | :--- |
| `--text-primary` | `#f1f5f9` | `--bg-panel` (`#12161c`) | `15.8 : 1` | AAA |
| `--text-secondary` | `#9fb0c3` | `--bg-panel` (`#12161c`) | `7.6 : 1` | AAA |
| `--text-muted` | `#78899f` | `--bg-elevated` (`#181d25`) | `4.77 : 1` | AA (>= 4.5:1) |
| `--text-inverse` | `#090b0e` | `--accent` (`#f59e0b`) | `8.79 : 1` | AAA |
| `--border-focus` | `#fbbf24` | `--bg-app` (`#0b0d10`) | `11.4 : 1` | Non-text AAA |

---

## 2. Information Architecture Across Studio Surfaces

Aperture organizes every workflow into **four persistent/responsive workspace surfaces** plus **one modal configuration surface** and a **polite toast notification layer**.

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ [1] TOP STUDIO HEADER (56px fixed)                                                   │
│ Brand · [#provider-tabs Gemini|OpenAI] [#model-select + Tier] · [Route] [ZIP] [⚙] [◫]│
├──────────────────────────────────────────────────────────────┬───────────────────────┤
│ [2] IMAGE PREVIEW WINDOW (Optical Darkroom Stage)            │ [4] PERSISTENT        │
│ ┌──────────────────────────────────────────────────────────┐ │     HISTORY RAIL      │
│ │ Stage Toolbar: [-][Fit/100%][+] [Checker] [+Ref] [Save]  │ │     (320px / Drawer)  │
│ │                                                          │ │ [All | This Session]  │
│ │               Recessed #07090c Viewport                  │ │ [Search prompts... ]  │
│ │        (Empty / Live Timer / Batch Strip / Image)        │ │ Showing X of Y [ZIP]  │
│ │                                                          │ │ ┌───────────────────┐ │
│ │ [#preview-meta-bar: 2720×1530 · 16:9 · 2K · High · 3.4s] │ │ │ Persisted Card    │ │
│ │ [#preview-notes-panel: Revised Prompt / Search Grounding]│ │ └───────────────────┘ │
│ └──────────────────────────────────────────────────────────┘ │ ┌───────────────────┐ │
├──────────────────────────────────────────────────────────────┤ │ Persisted Card    │ │
│ [3] PROMPT & DYNAMIC CAPABILITY DOCK (#generation-form)      │ └───────────────────┘ │
│ [#model-description-bar]                                     │                       │
│ [Prompt Textarea (#prompt-input) + Char Count + Generate]    │ [Delete All History]  │
│ [Ref Upload Dropzone (#ref-upload-section): 0/14 or N/A]     │ [Inline Confirm Bar]  │
│ [☑ Aspect Ratio] [☑ Resolution + px hint] [☑ Thinking]       │                       │
│ [Tools Chips]    [Image Count Stepper: - 1 + (Max N)]        │                       │
└──────────────────────────────────────────────────────────────┴───────────────────────┘
  + [5] SETTINGS MODAL (#settings-modal) & TOAST REGION (#toast-region)
```

### 2.1 Surface 1 — Top Studio Header (`--header-height: 56px`)
High-density single bar with zero redundant sub-headers:
- **Brand & Active Engine Cluster**:
  - Compact studio mark (`Aperture`) with optical aperture glyph.
  - `#provider-tabs`: Segmented switch containing `<button type="button" data-provider="gemini">` and `<button type="button" data-provider="openai">`. Active provider tab illuminates with its provider accent (`--gemini-soft`/`--gemini-accent` or `--openai-soft`/`--openai-accent`).
  - `#model-select`: Native accessible `<select>` populated dynamically with `getModelsByProvider(activeProvider)` for instant keyboard/pointer switching.
  - `#model-tier-badge`: Compact pill displaying `model.tier` (`Flagship`, `Fast 4K`, `Pro Reasoning`, `Flagship Precision`, `Legacy Single`, etc.).
- **Routing & Session Action Cluster**:
  - `#route-status-pill`: Interactive button displaying truthful active routing mode (`Direct Gemini`, `Direct OpenAI`, or `Custom Endpoint`) paired with credential readiness (`Key Ready`, `Server Env`, or `Key Needed`). Clicking opens `#settings-modal` directly.
  - `#download-session-btn`: Action button ("Download All") housing `#session-count-badge` (`tabular-nums` count of images persisted in the current `sessionId`). Strictly `disabled` when session count is `0`.
  - `#open-settings-btn`: Opens `#settings-modal`.
  - `#toggle-history-btn`: Collapses/expands `#history-panel` on desktop (maximizing canvas width for panoramic `21:9`, `4:1`, `8:1` compositions) and toggles the slide-over drawer on mobile/tablet (`aria-expanded="true|false"`, `aria-controls="history-panel"`).

### 2.2 Surface 2 — Image Preview Window (`#preview-stage`)
The primary visual stage where composition, transparency, and grounding details are inspected:
- **Viewport (`#preview-viewport` & `#preview-image`)**:
  - Recessed `--bg-canvas` (`#07090c`) backdrop with subtle `--shadow-stage` framing around `#preview-image`.
  - When `.is-checkerboard` is active on `#preview-stage`, renders a crisp `16px` optical checkerboard using `--checker-a` (`#11151b`) and `--checker-b` (`#1b212a`) directly behind `#preview-image` to verify alpha channels without white-glare halation.
- **Stage Inspection Controls**:
  - `#zoom-out-btn`, `#zoom-reset-btn` (displays live zoom factor such as `Fit`, `100%`, `200%`; clicking resets to `Fit`), `#zoom-in-btn`.
  - `#toggle-checkerboard-btn` (`aria-pressed="true|false"`): Toggles `.is-checkerboard` transparency grid.
  - `#use-as-ref-btn`: Promotes the currently displayed `#preview-image` directly into `#ref-list` for iterative image-to-image editing. Disabled with explanatory `title` when the selected model has `maxReferenceImages === 0` (`dall-e-3`).
  - `#download-current-btn`: Downloads the active `#preview-image` with its persisted filename.
- **Multi-Image Batch Filmstrip (`#preview-batch-strip`)**:
  - Hidden (`[hidden]`) for single-image results (`items.length <= 1`); visible when a batch produces `2..10` frames.
  - Displays crisp aspect-preserved thumbnails with frame index badge (`1/4`), active amber selection ring, and Left/Right arrow keyboard cycling.
- **Technical Metadata Strip (`#preview-meta-bar`)**:
  - Single-row monospace readout showing exact `dimensions` (e.g., `2720×1530`), `aspectRatio` (`16:9`), `resolution` (`2K`), `model` name, `thinkingLevel` (if used), active `tools` pills, `transport`, and relative/ISO timestamp.
- **Notes, Revised Prompt & Search Grounding Panel (`#preview-notes-panel`)**:
  - Hidden (`[hidden]`) when `revisedPrompt`, model notes, `groundingHtml`, and `groundingLinks` are all empty.
  - Expands cleanly below the stage when OpenAI returns `revisedPrompt` (e.g., DALL·E 3 prompt expansion) or when Google Gemini Web/Image Search returns `groundingHtml` and `groundingLinks` source chips.
- **Mutually Coherent Overlay/State Layers**:
  - `#preview-empty`: Shown only when no image is loaded and no generation is active. Displays concise keyboard hint (`Ctrl+Enter` to generate) and active model capability summary.
  - `#preview-loading`: Shown during in-flight `POST /api/generate`. Displays an optical shutter/aperture pulse, monotonic live timer `#preview-elapsed` (`0.0s`), and `#preview-loading-meta` (`Gemini Nano Banana 3 · Direct Gemini · generateContent`). If a previous image is already on stage, renders as a translucent darkroom HUD overlay so the artist retains visual continuity until the new image arrives.
  - `#preview-error`: Dismissible high-contrast alert banner (`#preview-error-title`, `#preview-error-msg`, `#preview-error-hint`, `#dismiss-error-btn`) positioned without obscuring the user's prompt dock.

### 2.3 Surface 3 — Prompt & Dynamic Capability Dock (`#generation-form`)
Anchored below the preview stage on desktop and flowing naturally below stage on mobile:
- **Model Capability Summary (`#model-description-bar`)**:
  - Concise 1-line live readout of `model.description` plus batch/reference note (`model.batchNote`) so model constraints are transparent before typing.
- **Prompt Composer**:
  - `#prompt-input`: Auto-sizing/resizable `<textarea maxlength="32000">` with clear placeholder (`Describe subject, lighting, lens, typography, or edits to reference images...`).
  - `#prompt-char-count`: Monospace counter (`0 / 32,000`); shifts to `--status-warning` above `30,000` characters.
  - `#generate-btn`: High-contrast `--accent` button (`--text-inverse` label) with `Ctrl+Enter` shortcut badge.
- **Reference Image Uploader (`#ref-upload-section`)**:
  - Header bar with `#ref-count-badge` (`0 / 14` or `0 / 16` or `0 / 3`) and `#ref-clear-btn` (visible/enabled when count > 0).
  - `#ref-dropzone` + hidden `#ref-file-input` (`accept="image/png,image/jpeg,image/webp" multiple`): Supports click, keyboard `Enter`/`Space`, drag-and-drop, and clipboard paste.
  - `#ref-list`: Horizontal scrollable thumbnail strip with individual remove buttons (`aria-label="Remove <filename>"`).
  - `#ref-unsupported-note`: Shown when `model.maxReferenceImages === 0` (`dall-e-3`).
- **Dynamic Toggleable Parameter Controls**:
  - Five structured parameter modules (`Aspect Ratio`, `Resolution`, `Thinking / Complexity`, `Model Tools`, `Image Count`), each governed by the capability rules in Section 3.

### 2.4 Surface 4 — Persistent History Rail / Drawer (`#history-panel`)
Backed by SQLite + on-disk image files so generated work survives reloads and restarts:
- **Header & Scope Controls**:
  - Segmented scope filter: `#history-filter-all` (`data-filter="all"`, all SQLite history) and `#history-filter-session` (`data-filter="session"`, current browser `sessionId` only).
  - `#history-search-input`: Instant search input filtering across prompt text, `revisedPrompt`, and model name/ID.
  - `#history-count-label`: Truthful count readout (`12 images` when unfiltered; `Showing 3 of 12` when filtered by session or search query).
  - `#close-history-btn`: Visible in mobile/tablet drawer mode (`< 1280px`).
- **Session Export & Two-Step History Deletion**:
  - `#history-download-session-btn`: Secondary trigger to download current session `.zip` (shares exact disabled/enabled state with `#download-session-btn`).
  - `#history-clear-all-btn`: Reveals `#history-confirm-bar` inline inside `#history-panel` containing `#confirm-delete-history-btn` (`--status-danger` fill) and `#cancel-delete-history-btn`.
- **History Card List (`#history-list`) & Empty State (`#history-empty`)**:
  - Each card displays square/framed thumbnail (`loading="lazy"`), provider color indicator (`--gemini-accent` / `--openai-accent`), model short name, dimensions/aspect badge, 2-line clamped prompt preview, and quick actions (click card to load on `#preview-stage`, delete single item via `DELETE /api/history/:id`).
  - `#history-empty` distinguishes three truthful conditions:
    1. **Zero total history**: *"No images in studio archive yet. Generate your first frame to persist it here."*
    2. **Zero images in current session** (while `This Session` filter active): *"No images generated in this session yet. Switch to All History to browse earlier sessions."*
    3. **Zero search matches**: *"No history items match '<query>'."* with an inline clear-search action.

### 2.5 Modal Surface — Settings & API Routing (`#settings-modal` & `#settings-backdrop`)
Accessible modal dialog (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`) structured into three logical sections:
1. **Endpoint Routing & Transport (`#settings-form`)**:
   - Radio group (`name="routingMode"`):
     - `#mode-auto-direct` (`value="direct-auto"`): Default recommended mode—routes Gemini models directly to `https://generativelanguage.googleapis.com/v1beta` and OpenAI models directly to `https://api.openai.com/v1`.
     - `#mode-direct-gemini` (`value="direct-gemini"`): Pins Google Gemini direct endpoint.
     - `#mode-direct-openai` (`value="direct-openai"`): Pins OpenAI direct endpoint.
     - `#mode-custom` (`value="custom"`): Enables `#custom-endpoint-fields` (`#custom-endpoint-url` URL input + `#custom-auth-scheme` selector: `auto`, `bearer`, `x-goog-api-key`).
   - Transport selectors:
     - `#gemini-transport-select`: `generateContent` (`:generateContent`) vs `interactions` (`/interactions`).
     - `#openai-transport-select`: `images` (`/images/generations` & `/edits`) vs `responses` (`/responses` tool mode).
2. **API Credentials & Storage Security**:
   - `#gemini-token-input` + `#toggle-gemini-token-vis`
   - `#openai-token-input` + `#toggle-openai-token-vis`
   - `#custom-token-input` + `#toggle-custom-token-vis`
   - Truthful Server Fallback Note: Reads `serverEnvTokens` from `GET /api/health` to display a subtle badge (`Server env fallback available` vs `No server env key configured`) without ever exposing server secrets to the client.
   - `#remember-tokens-checkbox`: Unchecked by default (`sessionStorage` only—cleared when browser tab/session closes). When checked, persists tokens in `localStorage` across browser restarts with clear user consent notice.
3. **Session Archive & Destructive Data Controls**:
   - `#settings-download-session-btn`: Downloads `studio-session-<sessionId>.zip` (disabled when session count is `0`).
   - `#settings-delete-history-btn`: Reveals `#settings-delete-confirm` inline container with `#settings-confirm-delete-btn` and `#settings-cancel-delete-btn`.
4. **Dialog Footer**:
   - `#settings-status-msg` (live validation/save feedback), `#close-settings-btn`, and `#save-settings-btn`.

---

## 3. Dynamic Capability UX Rules & 12-Model Adaptation Matrix

Every capability control dynamically reconfigures from `getModelCapabilities(modelId)` in `shared/models.js` whenever `#provider-tabs` or `#model-select` changes.

### 3.1 Complete Model Capability Matrix (`shared/models.js`)

| Provider | Model ID | Tier Badge | Aspect Ratios | Resolutions | Thinking / Complexity | Model Tools | `maxImages` | `maxRef` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Gemini** | `gemini-nano-banana-3` | `Flagship` | 14 Extended (`1:1`..`21:9`, `4:1`, `1:4`, `8:1`, `1:8`) | `1K`, `2K`, `4K`, `8K` (def `1K`) | `thinkingLevel`: `minimal`, `medium`*, `high` | `web_search`, `image_search`, `transparent_bg` | `4` (parallel) | `14` |
| **Gemini** | `gemini-nano-banana-2.1` | `Balanced` | 14 Extended | `1K`, `2K`, `4K` (def `1K`) | `thinkingLevel`: `minimal`, `medium`*, `high` | `web_search`, `image_search` | `4` (parallel) | `14` |
| **Gemini** | `gemini-3.1-flash-image` | `Fast 4K` | 14 Extended | `512px`, `1K`, `2K`, `4K` (def `1K`) | `thinkingLevel`: `minimal`*, `high` | `web_search`, `image_search` | `4` (parallel) | `14` |
| **Gemini** | `gemini-3.1-flash-lite-image` | `Ultra-Fast` | 14 Extended | `512px`, `1K`, `2K`, `4K` (def `1K`) | `thinkingLevel`: `minimal`*, `high` | None (`[]`) | `4` (parallel) | `3` |
| **Gemini** | `gemini-3-pro-image` | `Pro Reasoning` | 10 Standard (`1:1`..`21:9`) | `1K`, `2K`, `4K` (def `2K`) | `thinkingLevel`: `low`, `high`* | `web_search` | `4` (parallel) | `14` |
| **Gemini** | `gemini-2.5-flash-image` | `Legacy 1K` | 10 Standard (`1:1`..`21:9`) | None (`[]` — Fixed 1K) | Unsupported (`false`) | None (`[]`) | `4` (parallel) | `3` |
| **OpenAI** | `gpt-image-2.6-sunburst` | `Flagship Precision` | 10 Flex (`1:1`..`21:9`, `3:1`, `1:3`) | `1K`, `2K`, `4K` (def `1K`) | `complexity`: `low`, `medium`, `high`* | `web_search`†, `transparent_bg`, `svg_vector`‡ | `10` (native) | `16` |
| **OpenAI** | `gpt-image-2.6-flare` | `Fast Flagship` | 10 Flex | `1K`, `2K`, `4K` (def `1K`) | `complexity`: `low`, `medium`*, `high` | `web_search`†, `transparent_bg`, `svg_vector`‡ | `10` (native) | `16` |
| **OpenAI** | `gpt-image-2.5-sunburst` | `Precision 2.5` | 10 Flex | `1K`, `2K`, `4K` (def `1K`) | `complexity`: `low`, `medium`, `high`* | `web_search`†, `transparent_bg` | `10` (native) | `16` |
| **OpenAI** | `gpt-image-2.5-flare` | `Fast 2.5` | 10 Flex | `1K`, `2K`, `4K` (def `1K`) | `complexity`: `low`, `medium`*, `high` | `web_search`†, `transparent_bg` | `10` (native) | `16` |
| **OpenAI** | `gpt-image-1.5` *(legacy, gateway-specific)* | `Legacy / Retired` | 3 Fixed (`1:1`, `3:2`, `2:3`) | `low`, `medium`, `high`* | Unsupported (`false`) | `transparent_bg` | `10` (native) | `16` |
| **OpenAI** | `dall-e-3` *(legacy, gateway-specific)* | `Legacy / Retired` | 3 Fixed (`1:1`, `16:9`, `9:16`) | `standard`, `hd`* | Unsupported (`false`) | None (`[]`) | `1` (fixed) | `0` |

*\* Default thinking/complexity or quality tier. † `requiresResponsesApi: true` (routes via `/v1/responses`, clamps `count = 1`). ‡ `forcesSingleImage: true` (sets `output_format="svg"`, clamps `count = 1`).*

### 3.2 Per-Control Adaptation Rules

#### 1. Toggleable Aspect Ratio (`#toggle-aspect-ratio` & `#aspect-ratio-options`)
- **Toggle Checked (`aspectRatioEnabled: true`)**:
  - Renders clickable ratio pills `[data-ratio="<ratio>"]` with miniature proportional frame glyphs (landscape, square, portrait, ultra-wide `8:1` / `21:9`, tall `1:8` / `1:4`).
  - On model switch: if the previously selected ratio exists in `newModel.aspectRatios`, **preserve it**; otherwise snap cleanly to `newModel.defaultAspectRatio` (`"1:1"`).
- **Toggle Unchecked (`aspectRatioEnabled: false`)**:
  - Collapses/dims `#aspect-ratio-options` (`aria-disabled="true"`) and displays an `"Auto (Model Default / Match Reference)"` status badge; sends `aspectRatioEnabled: false` so the backend omits explicit ratio constraints where supported (or uses model default on DALL·E 3).

#### 2. Toggleable Resolution & Live Pixel Dimension Solver (`#resolution-control-group`)
- **Supported Models (`model.resolutions.length > 0`)**:
  - `#toggle-resolution` is enabled.
  - When checked (`resolutionEnabled: true`), renders `[data-resolution="<id>"]` pills (`512px`, `1K`, `2K`, `4K`, `8K`, or `low`/`medium`/`high`, or `standard`/`hd`).
  - On model switch: preserves current resolution ID if present in `newModel.resolutions`; otherwise selects `newModel.defaultResolution`.
  - **`#resolved-dimensions-hint` Live Readout**:
    - For OpenAI models: Calls `resolveOpenAiSizeAndQuality(modelCap, effectiveRatio, effectiveResolution)` live on every ratio/resolution toggle and displays exact solved output (e.g., `2560×1440 · quality: xhigh`, `3840×2160 · quality: max`, `1792×1024 · quality: hd`, or `size: auto · quality: auto` when both toggles are off).
    - For Gemini models: Displays the active tier's megapixel/pixel equivalence from `resolution.hint` combined with aspect ratio (e.g., `2K tier · ~4.2 MP`).
- **Fixed-Resolution Models (`model.resolutions.length === 0`, e.g., `gemini-2.5-flash-image`)**:
  - `#toggle-resolution` is unchecked and `disabled`.
  - `#resolution-options` renders a static muted readout: `"Fixed 1K native output"`.

#### 3. Toggleable Thinking / Complexity Level (`#thinking-control-group`)
- **Supported Models (`model.thinking.supported === true`)**:
  - `#toggle-thinking` is enabled. Group title adapts subtly to display `Thinking Level` (`paramName === "thinkingLevel"` on Gemini) or `Complexity Level` (`paramName === "complexity"` on OpenAI GPT-Image 2.5/2.6).
  - When checked (`thinkingEnabled: true`), renders `[data-thinking="<id>"]` pills (`minimal | medium | high`, `minimal | high`, `low | high`, or `low | medium | high`) with `level.hint` tooltip/subtext.
  - When unchecked (`thinkingEnabled: false`), displays `"Auto (Provider Default)"` and omits explicit thinking/complexity override.
  - On model switch: preserves level ID if valid for `newModel.thinking.levels`; otherwise snaps to `newModel.thinking.defaultLevel`.
- **Unsupported Models (`!model.thinking.supported`: `gemini-2.5-flash-image`, `gpt-image-1.5`, `dall-e-3`)**:
  - `#toggle-thinking` is unchecked and `disabled`.
  - `#thinking-options` displays `"Not configurable for this model"`.

#### 4. Dynamic Model Tools (`#tools-control-group`, `#tools-options`, `#tools-empty-note`)
- **Models with Tools (`model.tools.length > 0`)**:
  - Hides `#tools-empty-note` and renders independent toggle chips `<button type="button" data-tool="<tool.id>" aria-pressed="true|false">` with `tool.description` accessible tooltip.
  - On model switch: retains active status only for tool IDs supported by `newModel.tools` (e.g., switching from `gemini-nano-banana-3` to `gpt-image-2.6-sunburst` keeps `web_search` and `transparent_bg` active!).
  - **Cross-Control Behavioral Couplings**:
    1. `svg_vector` (`forcesSingleImage: true` on GPT-Image 2.6): Immediately clamps Image Count to `1`, disables `#image-count-plus`/`#image-count-minus`, and sets `#image-count-max-hint` to `"Fixed 1 (Vector SVG mode)"`.
    2. `web_search` on OpenAI (`requiresResponsesApi: true` on GPT-Image 2.5/2.6): Automatically routes via OpenAI `/v1/responses` orchestrator; clamps Image Count to `1` (`batchNote: "n=1 for SVG/Responses"`) and displays `"Fixed 1 (Responses API tool)"` in `#image-count-max-hint`.
    3. `transparent_bg`: Automatically enables `.is-checkerboard` on `#preview-stage` when the resulting RGBA PNG loads (unless manually toggled off by the user during the same inspection).
- **Models without Tools (`model.tools.length === 0`: `gemini-3.1-flash-lite-image`, `gemini-2.5-flash-image`, `dall-e-3`)**:
  - Clears `#tools-options` and displays `#tools-empty-note`: `"No auxiliary tools supported by this model"`.

#### 5. Image Count Stepper (`#image-count-control-group`)
- Computes `effectiveMaxImages`:
  - `1` if `model.maxImages === 1` (`dall-e-3`), OR if any active tool has `forcesSingleImage: true` (`svg_vector`), OR if an OpenAI active tool has `requiresResponsesApi: true`, OR if `#openai-transport-select` is explicitly set to `responses` for OpenAI.
  - Otherwise `model.maxImages` (`4` for Gemini models, `10` for GPT-Image 1.5/2.5/2.6).
- Clamps `#image-count-input` (`min="1"`, `max=effectiveMaxImages`) whenever `effectiveMaxImages` shrinks.
- `#image-count-minus` is `disabled` at `value <= 1`; `#image-count-plus` is `disabled` at `value >= effectiveMaxImages`; `#image-count-input` is `readonly`/`disabled` when `effectiveMaxImages === 1`.
- `#image-count-max-hint` displays truthful batch mechanics:
  - `"Fixed 1"` (DALL·E 3 or SVG/Responses tool constraint)
  - `"Max 4 · Parallel calls"` (Gemini when `nativeBatch === false`)
  - `"Max 10 · Native batch"` (OpenAI Images API when `nativeBatch === true`)

#### 6. Reference Image Upload (`#ref-upload-section`, `0..maxReferenceImages`)
- **Supported (`model.maxReferenceImages > 0`: `3`, `14`, or `16`)**:
  - Shows `#ref-dropzone` and hides `#ref-unsupported-note`.
  - Updates `#ref-count-badge` to `<attachedCount> / <maxReferenceImages>`.
  - When `attachedCount === maxReferenceImages`, `#ref-dropzone` enters an `"At capacity"` visual state preventing overflow uploads and announcing `"Maximum <N> reference images attached for <model.name>"`.
  - **Model Down-Cap Reconciliation**: If a user attaches `6` images under `gemini-nano-banana-3` (`max: 14`) and switches to `gemini-3.1-flash-lite-image` (`max: 3`), the UI does **not** silently discard user files; instead, items `1..3` remain active while excess items `4..6` are badged `"Exceeds 3-image limit"` (or trimmed only upon user confirmation / prevented from submitting until count `<= 3` with an explicit warning badge on `#ref-count-badge`).
- **Unsupported (`model.maxReferenceImages === 0`: `dall-e-3`)**:
  - Hides `#ref-dropzone`, disables `#use-as-ref-btn`, and displays `#ref-unsupported-note`: *"DALL·E 3 is text-to-image only (0 reference images). Switch to GPT-Image or Gemini Nano Banana for reference-guided generation and editing."*
  - Any previously staged reference thumbnails are paused (omitted from `POST /api/generate` payload, never lost from memory if the user switches back to GPT-Image or Gemini).

---

## 4. Truthful Interaction State Matrix

Every interactive flow obeys **User Action → UI Transition → Backend Effect → Visible Feedback → Persisted State**, with zero fabricated statuses.

| Surface / Control | Trigger / Condition | UI State Transition | Backend / Storage Effect | Truthful User Feedback & Recovery |
| :--- | :--- | :--- | :--- | :--- |
| **App Bootstrap** | Initial page load | Skeleton/loading markers on model select & history count | Parallel `GET /api/health`, `GET /api/models`, `GET /api/history` | Populates exact models, persisted history items, and truthful `serverEnvTokens` indicator in `#route-status-pill`. Never displays `"Connected"` without evidence. |
| **Drag-Over Reference Upload** | `dragenter` / `dragover` files over `#ref-dropzone` | `.is-dragover` class highlights `#ref-dropzone` with `--accent-border` and `--accent-soft` | Client-side validation of MIME (`image/png`, `image/jpeg`, `image/webp`) & remaining slot capacity | Valid files convert to data URLs and append to `#ref-list`; unsupported files or overflow count trigger a clear polite toast in `#toast-region` naming skipped files. |
| **Generate Request (In-Flight)** | Submit `#generation-form` or `Ctrl+Enter` | Validates non-empty `#prompt-input`; locks `#generate-btn` (`disabled`, `aria-busy="true"`, label `"Generating..."`); mounts `#preview-loading`; starts `100ms` `requestAnimationFrame`/interval elapsed timer (`performance.now()`) | `POST /api/generate` with `AbortController` / single-flight lock preventing duplicate dispatch on rapid taps | `#preview-elapsed` ticks `0.1s`, `0.2s`... (`tabular-nums`); `#preview-loading-meta` shows active model, endpoint mode, and transport. Previous stage image stays dimmed underneath rather than flashing blank. |
| **Generate Success (Single & Multi-Batch)** | `200 OK` from `POST /api/generate` | Unmounts `#preview-loading`; loads `items[0]` into `#preview-image`; if `items.length > 1`, populates `#preview-batch-strip`; prepends all `items` to `#history-list`; increments `#session-count-badge`; enables session `.zip` buttons | Server already persisted PNG/JPEG/WebP/SVG files to disk and rows to SQLite | `#preview-meta-bar` displays dimensions, model, tools, and `routeMeta.elapsedMs`; `#preview-notes-panel` reveals `revisedPrompt` or `groundingHtml`/`groundingLinks` if non-empty; any `warnings[]` render as non-blocking warning toast. |
| **Error: `missing_token` (`401`)** | `POST /api/generate` returns `error.code === "missing_token"` | Unmounts `#preview-loading`; mounts `#preview-error` with warning/danger border; updates `#route-status-pill` to `"Key Needed"` | None; **preserves `#prompt-input` text and `#ref-list` attachments intact** | `#preview-error-title`: `"API Key Required"`; `#preview-error-msg` + `#preview-error-hint` explain which key (`Gemini`, `OpenAI`, or `Custom`) is missing; includes direct action / focus route opening `#settings-modal` at the corresponding token field. |
| **Error: `moderation_blocked` (`400`/`403`)** | `POST /api/generate` returns `error.code === "moderation_blocked"` | Unmounts `#preview-loading`; mounts `#preview-error` (`--status-warning` treatment) | No image persisted; **preserves prompt & references** so user can edit phrasing | `#preview-error-title`: `"Blocked by Provider Safety Policy"`; `#preview-error-msg` relays truthful upstream safety reason; `#preview-error-hint` suggests revising sensitive terms in `#prompt-input` and focuses composer on dismiss. |
| **Error: `validation_error` / `upstream_error`** | `400`, `429`, `502`, `504`, or network drop | Unmounts `#preview-loading`; mounts `#preview-error` (`--status-danger` treatment); unlocks `#generate-btn` | Preserves all form & reference state | Shows exact HTTP status, upstream message, and actionable remediation hint (e.g., rate limit backoff, custom gateway URL check, or unsupported parameter combo on custom proxy). |
| **Delete Single History Item** | Click delete icon on a `#history-list` card | Card enters `.is-deleting` reduced-opacity pending state (button disabled to prevent double delete) | `DELETE /api/history/:id` removes file on disk + SQLite row | Card removes cleanly; updates `#history-count-label` and `#session-count-badge`; if deleted item was active on `#preview-stage`, selects adjacent batch/history item or falls back to `#preview-empty`. |
| **Two-Step Delete All History** | Click `#history-clear-all-btn` or `#settings-delete-history-btn` | Step 1: Hides trigger button and expands inline `#history-confirm-bar` (or `#settings-delete-confirm`) moving focus to `#cancel-delete-history-btn` (safe default) with explicit count warning (`"Permanently delete all N images?"`) | Step 1: No network call yet. Step 2 (`#confirm-delete-history-btn`): `DELETE /api/history` | Step 2 disables confirm/cancel buttons (`"Deleting..."`), awaits `{ ok: true, deletedCount }`, clears `#history-list`, resets `#session-count-badge` to `0`, disables all Download Session `.zip` buttons, resets `#preview-stage` to `#preview-empty`, closes confirm bar, and announces `"Deleted N images from history"` in `#toast-region`. Pressing `Escape` or Cancel aborts Step 1 cleanly. |
| **Download All Session `.zip`** | Click `#download-session-btn`, `#history-download-session-btn`, or `#settings-download-session-btn` | Enabled **only when** `sessionItems.length >= 1`; enters brief downloading state preventing rapid double-triggers | `GET /api/history/download?sessionId=<sessionId>` streams `application/zip` (`images + manifest.json`) | Browser downloads `studio-session-<sessionId>.zip`. When `sessionItems.length === 0`, all three triggers have `disabled` set, `aria-disabled="true"`, `#session-count-badge` = `0`, and tooltip explaining no session images exist yet. If server ever returns `404 empty_session` (e.g., deleted in another tab), displays truthful toast and syncs history state. |

---

## 5. Responsive Layout & Accessibility Blueprint

### 5.1 Responsive Viewport Breakpoints & Zero-Overflow Architecture

All flex and CSS grid tracks enforce `min-width: 0` and `min-height: 0` so long URLs, base64 filenames, 14-chip aspect ratio grids, or wide `8:1` images never trigger horizontal page scroll (`document.documentElement.scrollWidth === window.innerWidth` at every breakpoint).

#### Desktop Studio (`>= 1280px`, optimized up to `2560px+`)
- **Shell Grid**: Fixed `56px` top header + 2-column main workspace (`1fr` center studio column + `320px` persistent `#history-panel` right rail; collapses to `0px` when `#toggle-history-btn` toggles rail closed).
- **Center Studio Column**:
  - Top region (`flex: 1 1 auto`, `min-height: 320px`): `#preview-stage` optical viewport with floating/docked inspection toolbar, `#preview-batch-strip`, `#preview-meta-bar`, and `#preview-notes-panel`.
  - Bottom region (`flex: 0 0 auto`, max-height bounded with internal scroll if expanded): `#generation-form` prompt composer + compact 2-column / multi-cell capability control grid so prompt and key parameters are visible simultaneously without scrolling the page.

#### Tablet & Compact Laptop (`768px – 1279px`)
- **Header**: Single `56px` row; `#route-status-pill` condenses verbose URL text to mode + status dot (`Direct Gemini · Key Ready`); `#toggle-history-btn` displays unread/session badge.
- **Workspace**: Full-width center studio column (Preview Stage above Prompt & Capability Dock in a 2-column parameter grid).
- **History Drawer**: `#history-panel` detaches from flow into a fixed right slide-over drawer (`width: min(360px, 88vw)`, `z-index: var(--z-drawer)`) with dimmed backdrop (`--z-drawer-backdrop`) and visible `#close-history-btn`. Opening sets `.is-open`, traps/manages focus, and dismisses on backdrop click or `Escape`.

#### Narrow Mobile Phone (`360px – 767px`, tested down to `320px`)
- **Dynamic Viewport**: Uses `min-height: 100dvh` with natural vertical document scrolling so virtual on-screen keyboards never crush `#prompt-input` behind fixed panes.
- **Header Adaptation**: Wraps cleanly into a 2-tier compact header (`min-height: 56px`, auto-height) where Row 1 holds Brand, `#download-session-btn` (compact icon + `#session-count-badge`), `#open-settings-btn`, and `#toggle-history-btn` (all `>= 44×44px` hit targets), and Row 2 holds full-width `#provider-tabs` + `#model-select` so model names never clip unreadably.
- **Preview Stage**: `min-height: 260px` (`max-height: 52dvh`) so both the previewed artwork and the prompt box remain immediately reachable; `#preview-batch-strip` and `#preview-meta-bar` scroll horizontally inside self-contained `overflow-x: auto` tracks without widening the viewport.
- **Capability Controls**: Single-column stack; ratio pills and resolution chips wrap cleanly (`flex-wrap: wrap; gap: var(--space-2)`) with `min-height: 36px`–`44px` touch-friendly targets; `#image-count-minus` and `#image-count-plus` meet `44×44px` touch size.
- **Settings Modal & History Drawer**:
  - `#history-panel.is-open` spans `width: min(100vw, 360px)` full-height sheet (`100dvh`) with safe-area padding (`env(safe-area-inset-bottom)`).
  - `#settings-modal` fits `width: calc(100vw - 24px)` and `max-height: calc(100dvh - 24px)` with scrollable body and sticky Save/Close footer so action buttons are never pushed offscreen.

### 5.2 Keyboard Navigation & Shortcut Map

| Key / Shortcut | Context | Behavior |
| :--- | :--- | :--- |
| `Ctrl + Enter` / `Cmd + Enter` | Focused in `#prompt-input` (or anywhere in `#generation-form`) | Submits `#generation-form` (`#generate-btn`) if not already in-flight. |
| `Escape` | Global priority stack | 1. Cancels active inline delete confirm (`#history-confirm-bar` / `#settings-delete-confirm`) → 2. Closes `#settings-modal` → 3. Closes mobile/tablet `#history-panel.is-open` → 4. Dismisses `#preview-error`. |
| `ArrowLeft` / `ArrowRight` | Focused inside `#preview-batch-strip` or `#preview-viewport` | Selects previous / next image within the active multi-image batch. |
| `+` / `-` / `0` | Focused on `#preview-viewport` | Zooms in (`#zoom-in-btn`), zooms out (`#zoom-out-btn`), or resets to `Fit` (`#zoom-reset-btn`). |
| `Enter` / `Space` | Focused on `#ref-dropzone` | Triggers `#ref-file-input.click()` for keyboard-only reference image selection. |
| `Tab` / `Shift + Tab` | Inside `#settings-modal` or mobile `#history-panel.is-open` | Cycles focus strictly within the active modal/drawer and restores focus to `#open-settings-btn` / `#route-status-pill` / `#toggle-history-btn` upon close. |

### 5.3 ARIA & Assistive Technology Contracts
1. **Semantic Landmarks**:
   - `<header>` (Studio bar), `<main>` (Preview Stage + Prompt Dock), `<aside id="history-panel" aria-label="Generation History">`, and `<dialog id="settings-modal" aria-labelledby="settings-modal-title">`.
2. **Non-Spamming Live Regions**:
   - `#preview-loading` announces generation start (`"Generating with <model>..."`) via a polite status wrapper, while the `100ms` `#preview-elapsed` numeric node carries `aria-live="off"` (`aria-hidden="true"` or static label) so screen readers are never flooded 10 times per second.
   - `#preview-error` carries `role="alert"` (`aria-live="assertive"`) so `missing_token`, `moderation_blocked`, and upstream failures are announced immediately.
   - `#toast-region` and `#settings-status-msg` carry `aria-live="polite"` and `aria-atomic="true"`.
3. **Explicit Control Semantics**:
   - Every `<input>`, `<select>`, and `<textarea>` (`#model-select`, `#prompt-input`, `#image-count-input`, `#history-search-input`, `#custom-endpoint-url`, `#custom-auth-scheme`, `#gemini-transport-select`, `#openai-transport-select`, and all three token inputs) has a programmatic `<label for="...">` or `aria-label`.
   - Single-select pill groups (`#provider-tabs`, `#aspect-ratio-options`, `#resolution-options`, `#thinking-options`, `#history-filter-all`/`#history-filter-session`) expose clear selected state (`aria-pressed="true|false"` or `role="radiogroup"` with `role="radio"` + `aria-checked="true|false"`).
   - Multi-select chips (`#tools-options [data-tool]`) and `#toggle-checkerboard-btn` use `aria-pressed="true|false"`.
   - Password visibility toggles (`#toggle-openai-token-vis`, `#toggle-gemini-token-vis`, `#toggle-custom-token-vis`) update `aria-label` (`"Show API key"` / `"Hide API key"`) and `aria-pressed` synchronously with `input.type` (`password` ↔ `text`).
   - `#preview-image` always receives a descriptive `alt` attribute synthesized from the item's prompt and model (`"Generated by Gemini Nano Banana 3: <truncated prompt>"`).
4. **Reduced Motion Compliance**:
   - `tokens.css` zeroes `--transition-fast`, `--transition-base`, and `--transition-slow` under `@media (prefers-reduced-motion: reduce)` and replaces continuous loading spinners with steady high-contrast opacity indicators.
