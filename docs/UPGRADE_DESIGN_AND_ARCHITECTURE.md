# Aperture AI Image Studio — Master Upgrade Design & Architecture Blueprint

Unified engineering and UX specification synthesized from the Step 1 subject-matter expert audits (**UI/UX Design**, **Full-Stack Web Architecture**, **HTML/CSS Cascade**) and **Danbooru / Gelbooru Tag Wiki Research**.

---

## 1. Confirmed Pre-Existing Defects Scheduled for Remediation

| # | Sev | Target File(s) | Defect | Scheduled Step |
|---|---|---|---|---|
| **BUG-1** | **P0** | `public/styles/components.css:149-208, 2477` | NovelAI active tab styling never renders (`#provider-tabs > button` `(1,0,1)` overrides `.provider-tab[data-provider="novelai"].is-active` `(0,3,0)`). | Step 3 |
| **BUG-2** | **P0** | `server/providers/novelai.js:71-77, 298-311` | Outdated V3 UC preset strings; obsolete harmful V4.5 Quality Tags (`best quality, absurdres`); `applyV5AutoTextPromotion` appends `teXt:` **before** Quality/RGBA tags (causing trailing tags to render literally as image text). | Step 5 (presets module in Step 2/5) |
| **BUG-3** | **P1** | `public/styles/layout.css:737-769` | In `canvas-hud` theme, floating `.controls-dock` obscures `#preview-meta-bar`, `#preview-batch-strip`, `#preview-notes-panel`, and paints over `.preview-loading` (`z-index: 25 > 20`). | Step 3 |
| **BUG-4** | **P1** | `public/styles/components.css:1557, 1577` | `#history-list > div:hover` lacks `:not(.history-group)` — hovering a grouped card highlights the entire date/category wrapper. | Step 3 |
| **BUG-5** | **P1** | `public/styles/tokens.css:93` vs `layout.css:25-38` | `layout.css` clobbers `body` font-size (`15px`) & line-height; `--text-muted` (`#78899f`) fails WCAG AA (`4.31:1`) on `--bg-hover`; 57 sub-12px rules; zero `tabular-nums`; `body.modal-open` has no CSS rule; mobile quota popover hardcodes `top: 104px`. | Step 3 |
| **BUG-6** | **P1** | `public/js/state.js`, `app.js:2695`, `index.html:648` | `cfgRescale` and `seed` missing from state/DOM/submit; CFG slider steps by `0.5` with no numeric input; `Number(c.x) \|\| 0.5` coerces valid coordinate `0` to `0.5`; `app.js:2606` shows Gemini transport on NovelAI loading HUD. | Step 3 |
| **BUG-7** | **P1** | `server/index.js:687-695` | `POST /api/generate` rejects any polled/manual custom model ID absent from static `MODELS[]`. | Step 2 |
| **BUG-8** | **P1** | `server/providers/novelai.js:274-420` | V5 Medium (`nai-diffusion-5-full-medium`) only locks `steps=14`; does not enforce `k_euler_ancestral`, `cfg_rescale=0`, `karras`, or warn/block Precise Reference (Medium is a separate distilled model). | Step 5 |
| **BUG-9** | **P2** | `server/db.js:187-230` | Missing WebP dimension sniffing (`VP8`/`VP8L`/`VP8X`) and missing `nai_options_json` column for full NovelAI archive reload. | Step 4 |

---

## 2. Step-by-Step Architecture Contracts

### Step 2: Settings, Branch Auto-Binding, Model Polling & LLM Connections

#### A. Server Vault v2 (`server/vault.js`)
- Transparently auto-migrates `data/endpoints.vault.json` from `version: 1` → `version: 2` preserving all existing `ep_...` records and AES-256-GCM ciphertexts.
- Security invariant: Raw keys and `sealedKey` never leave the server; extend `maskApiKey()` for `sk-ant-`, `sk-or-v1-`, `gsk_`, `xai-`, `pst-`, `sk-proj-`, `sk-admin-`, `sk-`, `AIza`, `ya29.`.
- Added root fields:
  - `branchBindings: { gemini: "direct", openai: "direct", novelai: "direct" }` (each is `"direct"` or a valid matching `ep_...` ID; deleting an endpoint cascades its binding back to `"direct"`).
  - `directModels: { gemini, openai, novelai }` storing `{ polledModels[], polledModelsAt, manualModels[] }`.
  - Per-image endpoint record gains `polledModels[]`, `polledModelsAt`, `manualModels[]`, `defaultModelId`, `transportOptions`.
  - `llmConnections[]` (IDs `llm_...`) with: `name`, `providerPreset` (`openai` | `gemini` | `claude` | `openrouter` | `deepseek` | `xai` | `groq` | `mistral` | `ollama` | `custom`), `baseUrl`, `authScheme`, `customProtocol` (`openai-chat` | `openai-responses` | `anthropic-messages` | `gemini-native`), `routingOptions` (endpoint-specific toggles: `openaiApiMode`, `claudeMode`, `geminiMode`, `ollamaMode`, `openrouterFallback`, `anthropicPromptCaching`, `anthropicExtendedThinking`, `geminiStructuredJson`, `stripReasoningTags`, etc.), `selectedModel`, `polledModels[]`, `polledModelsAt`, `manualModels[]`, `temperature`, `maxTokens`, `sealedKey`, `maskedKey`.
  - `activeLlmConnectionId: ""`.

#### B. Model Polling (`server/model-poller.js`) & Flexible Model Capabilities (`shared/models.js`)
- `resolveModelCapabilities(modelId, providerHint)` in `shared/models.js` returns built-in capability profile or synthesizes a safe provider capability profile for polled/manual custom IDs (`^[A-Za-z0-9._:/@-]{1,128}$`).
- Polling support (12s timeout, URL normalization preventing `/v1/v1` doubling, preserves user `manualModels[]` across re-polls):
  - OpenAI / DeepSeek / xAI / Groq / Mistral / OpenAI-compat: `GET {base}/models`
  - Gemini Native: `GET {base}/models?pageSize=200` (paginated ≤ 3 pages, filters `generateContent`/`predict`)
  - Anthropic Claude: `GET {base}/v1/models?limit=100` (`x-api-key` + `anthropic-version: 2023-06-01`)
  - OpenRouter: `GET {base}/models` (compact normalized fields, stripping bloated descriptions)
  - Ollama: `GET {root}/api/tags` + fallback `GET {root}/v1/models` (empty key allowed)
  - NovelAI: Built-in V5/V4.5 catalog on official direct; optional 4s `/models` probe merged with built-ins on custom proxies.

#### C. REST Endpoints (`server/index.js`)
- `GET /api/health` — includes `branchBindings`, `directModels`, `llmConnections`, `activeLlmConnectionId`.
- `GET /api/branch-bindings`, `PUT /api/branch-bindings`
- `POST /api/endpoints/models`, `PATCH /api/endpoints/:id/models`, `PATCH /api/direct-models/:provider`
- `GET /api/llm/connections`, `POST /api/llm/connections`, `PUT /api/llm/connections/:id`, `DELETE /api/llm/connections/:id`, `PUT /api/llm/active`
- `POST /api/llm/connections/models`, `POST /api/llm/connections/test`
- Update `POST /api/quota` to resolve each provider's own `branchBindings[provider]` endpoint + secret simultaneously.

#### D. Frontend Settings & Branch Auto-Switch (`public/js/settings-connections.js`, `public/js/state.js`, `public/index.html`)
- Refactor `#settings-modal` into a clean **6-tab Modal** (`Workspace` | `Image Endpoints` | `LLM Composer` | `Quotas & Plans` | `Archive & Naming` | `Storage & Stats`) with horizontal tab strip on mobile and clear separation between immediate Vault CRUD vs buffered Preferences (`Cancel` + `Save Preferences`).
- **Branch Auto-Binding**: Switching `#provider-tabs` (`Gemini` / `OpenAI` / `NovelAI`) automatically switches the active endpoint to `branchBindings[provider]`, updates `#model-select` with `<optgroup>` sections (`Built-in Studio Models`, `Polled Endpoint Models`, `Manual Model IDs`), and restores `lastModelByProvider[provider]`.
- **Conditional LLM Endpoint Toggles**: Selecting a specific LLM preset renders **ONLY** the routing toggles valid for that endpoint (e.g., OpenAI: Chat Completions vs Responses; Claude: Messages API vs OpenAI-Compat + Prompt Caching; Gemini: Native GenerateContent vs OpenAI-Compat; OpenRouter: Fallback routing + headers; Ollama: OpenAI-Compat `/v1` vs Native `/api/chat`; DeepSeek/xAI/Groq/Mistral: respective options). Selecting **`Custom`** reveals the **Protocol / Routing Dropdown** (`OpenAI Chat Completions`, `OpenAI Responses`, `Anthropic Messages`, `Google Gemini GenerateContent`) + Auth Header Scheme dropdown.
- Both Image Branch cards and LLM Connection editor include **`Poll Models`** + polled `<select>` + **`Add Manual Model`** input so users can auto-populate OR manually type model IDs.

---

### Step 3: UI/UX Readability Overhaul, Control Upgrades & Canvas Spatial Pin Overlay

#### A. Canonical CSS & Readability Refactor (`tokens.css`, `layout.css`, `components.css`)
- Strictly follow `skill://css-refactor` (edit canonical rules in place, remove duplicates/stale fallbacks/inline `style="..."`).
- Fix BUG-1 through BUG-5 (`#provider-tabs` specificity, `canvas-hud` bottom-bar clearance, history group hover, `body` typography clash, `body.modal-open`, unified `--z-*` ladder).
- Upgrade WCAG contrast (`--text-muted: #8b9cb3`, `--text-secondary: #aebfd3`), enforce `11px` micro-badge floor & `12px` interactive/metadata floor, add `font-variant-numeric: tabular-nums` to all live numeric readouts, and enforce `44×44px` effective mobile touch targets.
- Reorganize header density (merge redundant route display cleanly) and fluid `split-workbench` left rail (`clamp(328px, 28vw, 396px)`).

#### B. Required Control Upgrades (`index.html`, `app.js`, `spatial-overlay.js`)
1. **Aspect Ratio Dropdown**: `#toggle-aspect-ratio` switch + visual proportional frame SVG well + `<select id="aspect-ratio-select">` + live orientation/dimension hint. Paired side-by-side with Resolution on a compact 2-column row (`span 6` + `span 6`).
2. **Resolution Dropdown**: `#toggle-resolution` switch + `<select id="resolution-select">` + live pixel/tier readout (`#resolved-dimensions-hint`). Gracefully disables with `"Fixed 1K Native Output"` for fixed-resolution models.
3. **CFG Precision Dual Control + Seed & Rescale**:
   - `#nai-scale-input` (`range`, `step="0.1"`, `min="0"`, `max="10"`) bidirectionally synced with `#nai-scale-number` (`number`, `step="0.1"`, `min="0"`, `max="15"`, allowing direct numeric typing without fighting cursor mid-edit).
   - Steps dual slider + numeric input (`1..50`).
   - CFG Rescale dual slider + numeric input (`0.00..1.00`, `step="0.01"`/`0.05`).
   - Seed input with `Random` / `Locked` badge, Randomize button, and Reuse Last Seed button.
4. **Collapsible Multi-Character Spatial Positioning + Temporary Stage Pin Overlay (`public/js/spatial-overlay.js`)**:
   - `#nai-panel-chars` becomes collapsible (`data-collapsed="true|false"` + `aria-expanded`, collapsed by default when 0 characters, auto-expands on add/import).
   - Removes the tiny distorted sidebar mini-pad (`#nai-char-pad`).
   - Converts `.nai-char-row` to a clean 2-row card so prompt & UC inputs are full-width even in the `split-workbench` left rail.
   - Adds **`Position on Stage`** toggle button opening `#stage-char-overlay` directly inside `.preview-canvas-area`:
     - Syncs 1:1 with the active `#preview-image` rect (even under zoom/pan via `ResizeObserver` + scroll) OR renders an aspect-ratio-accurate centered frame matching the selected Aspect Ratio when no image is loaded.
     - Floating top HUD bar (`Spatial Pin Guide · 832×1216 (2:3) · [☑ Snap 5×5 Grid] [+ Add Pin] [Done]`).
     - Draggable numbered pins (`C1..C22`) with Pointer Events (`setPointerCapture`), dual-contrast rings legible over white & black art, live crosshair guides, edge-aware coordinate tooltip, click-empty-frame to place selected pin, and keyboard arrow nudging (`±0.02` / `Shift ±0.10`).
     - Coordinates cleanly with `canvas-hud` (`data-pin-mode="active"` parks the floating dock).

---

### Step 4: Window Drag & Drop + NovelAI / Multi-Format Metadata Parser & Selective Import

#### A. Isomorphic Zero-Dep Binary Metadata Parser (`shared/image-metadata.js` + `public/js/metadata.js`)
- Stage 1 (Fast Binary Chunk Scan):
  - **PNG**: `IHDR`, `tEXt` (UTF-8 first, Latin-1 fallback), `zTXt` (RFC 1950 zlib), `iTXt` (compressed & uncompressed), `eXIf`.
  - **WebP**: RIFF chunk walker with mandatory even-byte padding (`VP8X`/`VP8L`/`VP8 ` dims, `EXIF` TIFF IFD0+ExifIFD `UserComment`, `XMP ` XML).
  - **JPEG**: `APP1` EXIF & XMP.
- Stage 2 (Fallback Stealth Alpha Decode — PNG/WebP when Stage 1 has no generation metadata):
  - Browser uses `createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" })` → `OffscreenCanvas` RGBA readback (immediately released).
  - Decodes column-major MSB-first alpha LSBs matching NovelAI's `stealth_pngcomp` (RFC 1952 gzip) and `stealth_pnginfo` (uncompressed), with 8 MB zip-bomb cap and strict bit-length validation.
- Normalizers:
  - **NovelAI V5 / V4.5 / V4 / V3**: extracts base prompt (optionally stripping auto-appended QT / `teXt:` suffix cleanly), negative prompt / UC (detecting & avoiding preset double-stacking), `v4_prompt.caption.char_captions[]` + `v4_negative_prompt` + `centers[]` + `use_coords`, `steps`, `scale`, `cfg_rescale`, `sampler`, `noise_schedule`, `seed`, `width`/`height` → closest aspect/resolution tier + custom dimensions, `ucPreset`, `qualityToggle`, `varietyPlus`, `transparentBg`, and inferred model ID + raw `Source` badge.
  - **A1111 `parameters`** & **ComfyUI `prompt` graph** fallbacks (with optional `(tag:w) → w::tag::` conversion toggle).
- Also add WebP dimension sniffing & `nai_options_json` persistence to `server/db.js`.

#### B. Full-Window Drag & Drop Overlay + Selective Import Modal (`public/js/drop-import.js`)
- Dragging image file(s) onto `window` activates `#window-drop-overlay` (`dragDepth` counter, zero flicker, ignored for internal pin drags) presenting two side-by-side drop zones:
  1. **Add as Reference Image(s)** (disabled with explanation when `maxReferenceImages === 0`)
  2. **Import Prompt & Settings from Metadata** (parses dropped file → opens `#metadata-import-modal`; if no metadata found, shows toast with inline `[Add as Reference Instead]`).
- Dropping outside the split zones opens a compact intent chooser modal.
- **Selective Import Modal (`#metadata-import-modal`)**:
  - Thumbnail + detected source/dimensions badge + `[Select All]` / `[None]`.
  - Granular checkboxes (unchecked items never mutate studio state; missing fields disabled):
    - `[x]` **Generation Settings** (model, aspect/resolution, steps, CFG, rescale, sampler, schedule, UC preset, tools — warns if provider branch will switch)
    - `[x]` **Positive Prompt**
    - `[x]` **Negative Prompt (UC)**
    - `[x]` **Characters & Positions** with **`Overwrite`** vs **`Append`** toggle
    - `[ ]` **Image Seed** (unchecked by default to avoid accidental seed lock, showing exact seed integer)
    - `[ ]` **Also attach dropped image as a Reference Frame**

---

### Step 5: LLM Prompt Composer, Bundled V5 Docs/Skills, Tag Wiki UI & Final Verification

#### A. Canonical NovelAI V5 Presets & Fixes (`shared/novelai-presets.js`, `server/providers/novelai.js`)
- Implement exact documented V5 Heavy, Light (`0::ai-generated::`), Human Focus, Furry Focus, None UC presets and V5 Standard/Light Quality Tags from `docs/prompt-guides/novelai-v5/v5-uc-presets.md`.
- Fix `teXt:` ordering (always appended LAST after Quality Tags & Transparent BG), fix `x=0`/`y=0` falsy-zero bugs, enforce V5 Medium locks, and fix `upscaleWithNovelAi` scale math.

#### B. LLM Execution Adapter (`server/providers/llm.js`) & Hybrid Prompt Composer (`server/prompt-composer/`)
- Unified LLM execution supporting all 10 provider presets & conditional routing toggles (OpenAI Chat/Responses, Anthropic Messages/OpenAI-compat, Gemini Native/OpenAI-compat, OpenRouter, Ollama Native/OpenAI-compat, DeepSeek/xAI/Groq/Mistral, Custom).
- **Hybrid Skills + Deterministic Retriever + Optional Agentic Tag Lookup** (keeping per-call prompts lean at `3k–6.5k` tokens even for local Ollama models, while leveraging all 273 KB of `docs/prompt-guides/novelai-v5/*.md` + `shared/tag-catalog.js`):
  - Server indexes `docs/prompt-guides/novelai-v5/*.md` by `##` section headings at startup.
  - Core Provider Skills: `novelai-v5-compiler`, `novelai-v45-compiler`, `gemini-image-director`, `openai-image-director`.
  - Auto-activated & user-selectable Skill Presets: `positioning-multi-char`, `artist-style-blending`, `text-speech-bubbles`, `comic-multipanel`, `uc-diagnose-refine`, `precise-ref-inpaint`, `transparent-rgba`.
  - Pre-flight Tag Retriever injects top verified canonical tags & pitfalls from `shared/tag-catalog.js` matching the user's idea.
  - Opt-in `agenticTagLookup` tool calls (`lookup_tags`, `lookup_artists`, `lookup_v5_guide`, max 2 rounds) for tool-capable LLMs.
  - Dual JSON + v12 fenced-block parser + deterministic V5 Linter/Auto-Fixer (`_` → spaces preserving emotes, `artist: foo` → `artist:foo`, `v` → `peace sign`, `.::` / `<digit>::` guards, obsolete tag warnings, coordinate clamping).

#### C. Prompt Studio Drawer UI (`public/js/prompt-composer.js`, `public/js/tag-wiki.js`)
- Docked right slide-over drawer (`#prompt-studio-drawer`) opened via `✨ Compose` and `# Tag Wiki` pills in `.prompt-field-header` (works cleanly across all 3 layout themes + mobile bottom/slide sheet).
- **AI Composer Tab**: Active LLM badge, Skill/Preset picker, Context Budget selector (`compact` / `balanced` / `deep`), Brief input, Compile/Refine/Diagnose modes, structured preview cards with per-field `[Apply]` / `[Append]` and `[Apply All Fields]` + 1-step Undo rollback toast.
- **Tag Wiki Tab**: Searchable, category-filtered browser over all 20 categories (457 verified Danbooru/Gelbooru tags from `shared/tag-catalog.js`), target selector (`Base` | `UC` | `Char C1..Cn`), dedup-aware click-to-insert, pitfall/V5-rename badges, plus lightweight inline autocomplete support.
