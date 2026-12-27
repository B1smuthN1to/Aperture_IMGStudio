# Aperture — AI Image Studio & Multi-Provider API Router

Ever found the right image three prompts ago? Aperture keeps your images and prompts together, so you can pick up where you left off. Switch providers, drop in an image to reuse as a reference or pull out its prompt metadata, draft prompts with an LLM backed by model guides and a built-in tag wiki, or download a whole session.

The studio runs on [Bun](https://bun.sh) with zero external packages and connects to **Google Gemini** (`Nano Banana`), **OpenAI** (`GPT-Image` & `/v1/responses`), and **NovelAI** (`Diffusion V5` & `V4.5`), plus optional LLM connections (`OpenAI`, `Gemini`, `Claude`, `OpenRouter`, `DeepSeek`, `xAI`, `Groq`, `Mistral`, `Ollama`, or `Custom`) for prompt composition. Image generation and LLM calls use your chosen providers and may incur charges.

![Adaptive Optical Dock — Google Gemini Nano Banana 3](docs/screenshots/01-adaptive-dock-gemini.png)
*Layout 1 (**Adaptive Optical Dock**) running **Google Gemini Nano Banana 3** (`16:9` & `4K` dropdowns, Thinking `Medium`, Google Web & Image Grounding) with **AI Composer**, **Tag Wiki**, **Import metadata**, prompt-driven stage upscaling, and a Date-grouped archive.*

---

## Quick Start

> **Single-user warning:** Aperture has no multi-user authentication and forwards custom endpoint requests from the server. The standalone Bun server defaults to `HOST=0.0.0.0`; pass `HOST=127.0.0.1` to keep a bare-metal run local-only (opening `http://localhost:3456` alone does not restrict the bind address). `docker-compose.yml` publishes to `127.0.0.1` by default. Never expose an unauthenticated instance directly to the public internet.

### Prerequisites
- [Bun](https://bun.sh) `>= 1.1` (for local runs) **or** [Docker](https://docs.docker.com/get-docker/) (for containerized runs).
- No `bun install` / `npm install` step is needed—the project uses zero external packages.

### 1. Run Locally (Linux / macOS)

```bash
# Local-only standalone run:
HOST=127.0.0.1 bun start
```

Open `http://localhost:3456`.

- Auto-reload development mode: `HOST=127.0.0.1 bun run dev`
- Run test suite: `bun test`

### 2. Run Locally (Windows PowerShell)

Install Bun if not already installed:

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

Start the server bound to loopback:

```powershell
$env:HOST = "127.0.0.1"
bun start
```

Optional environment variables in PowerShell:

```powershell
$env:PORT = "3456"
$env:GEMINI_API_KEY = "AIza..."
$env:OPENAI_API_KEY = "sk-..."
$env:NOVELAI_API_KEY = "pst-..."
bun start
```

*(Keep `STUDIO_DATA_DIR` on a local NTFS path rather than a OneDrive-synced folder while SQLite WAL mode is active.)*

### 3. Run with Docker Compose

```bash
docker compose up -d --build
```

Open `http://localhost:3456`. Generated images, `history.sqlite`, and encrypted `endpoints.vault.json` profiles persist across container rebuilds in the `studio_data` Docker volume.

### 4. Run with `docker build` / `docker run`

```bash
docker build -t aperture-image-studio .
docker run -d \
  --name aperture-image-studio \
  -p 127.0.0.1:3456:3456 \
  -v aperture_studio_data:/data \
  aperture-image-studio
```

---

## Features

- **Selectable Studio UI Layout Themes**:
  - Preview **Adaptive Optical Dock**, **Three-Column Workbench**, or **Canvas-First Floating HUD** in **Settings → Workspace**. Choose **Save Settings** to keep the layout or press `Esc` to go back. On phones and tablets, the controls stack below the preview and **Archive** opens as a drawer.
- **Model-Aware Prompt & Parameter Dock**:
  - **Aspect Ratio** and **Resolution** dropdowns show live pixel dimensions. Pick **Auto** to leave either choice to the model. Choose from up to 14 ratios on Gemini (`512px`–`8K`), 10 ratios on OpenAI's 16px grid (`1K`–`4K`), and 6 ratios on NovelAI's 64px grid (`Small`/`Normal`/`Large`/`Wallpaper`).
  - Toggleable **Thinking / Complexity & Sampling** (`thinkingLevel` for Gemini; `complexity` planning tier for GPT-Image 2.5/2.6; `1..50` steps, `0.1`-step CFG guidance slider synced with direct numeric input, CFG rescale, seed lock/randomize, samplers, noise schedules, and canonical V5/V4.5 Undesired Content presets for NovelAI, with V5 Medium 14-step/Euler a constraints enforced).
  - **Auto-Detected Model Tools**: Exposes Google Web Search, Google Image Search, Responses API Web Search, native RGBA Alpha Transparency, Vector SVG output, NovelAI Quality Tags (`Standard` / `Light`), Variety+ (`skip_cfg_above_sigma=58`), and V5 Auto `"teXt:"` quote promotion only when the selected model supports them.
  - **NovelAI V5 & V4.5 Specialized Suite**: Collapsible **Multi-Character Spatial Positioning** (up to **22 characters** on V5, **6** on V4.5) with a temporary interactive pin overlay drawn directly over the stage viewfinder (aspect-accurate bounds, pointer drag, 5×5 grid guides, keyboard nudging), **Precise Reference** (Character, Style, Character & Style, plus V5-only **Outfit Reference**, **`Prefer same outfit`**, and `0–5` Strength vs. V4.5 **`Fidelity` slider**), **Vibe Transfer** (up to 16 vibes with server-cached `/ai/encode-vibe`), and **Director Tools** (`Remove BG`, `Line Art`, `Sketch`, `Colorize`, `Emotion` across 24 moods, and `Declutter`).
  - **Provider-Aware Stage Upscaling**: Dispatches dedicated neural **4× Upscale** (`POST /ai/upscale`) or `1.5×` Img2Img Enhance when NovelAI is active, and attaches the current stage frame as a reference image with a high-definition target resolution upscale prompt (`2K`, `4K`, or `8K`) when Google Gemini, OpenAI, or an associated custom endpoint is active.
  - **Batch Image Count & Reference Frame Strip**: Native `n` (`1..10`) on OpenAI, native `n_samples` (`1..4`) on NovelAI, and bounded parallel fan-out (`1..4`) on Gemini, plus full-window drag-and-drop, browse, clipboard paste, or **Use as Reference** uploads enforced against per-model limits (`0`, `3`, `14`, or `16` images).
- **Full-Window Drag & Drop + Multi-Format Metadata Import**:
  - Drag an image anywhere onto the studio window to choose between **Add as Reference** and **Extract & Import Metadata**.
  - Zero-dependency binary parser (`shared/image-metadata.js`) reads PNG (`tEXt`, `zTXt`, `iTXt`, `eXIf`), WebP (`EXIF`, `XMP`), JPEG (`APP1`, `COM`), and **NovelAI stealth alpha-channel** payloads (`stealth_pngcomp`, `stealth_pnginfo`, `stealth_rgbcomp`, `stealth_rgbinfo` via a pure-JS PNG scanline decoder immune to browser canvas LSB noise), normalizing **NovelAI V5/V4.5/V4/V3**, **Automatic1111/Forge**, and **ComfyUI** graphs.
  - Selective **Import Metadata** modal lets you toggle Positive Prompt, Negative Prompt/UC, Generation Settings, Characters (**Overwrite** or **Append**), and Seed—with optional V4.5/A1111 emphasis weight cleanup and reference attachment.
- **AI Prompt Composer & Searchable Tag Wiki Catalog**:
  - Open **AI Composer** or **Tag Wiki** above the prompt. Use the arrow keys to switch tabs and `Esc` to return to the studio. **Lint current** checks the studio prompt against a NovelAI preset without an LLM connection.
  - **LLM Prompt Composer** (`server/prompt-composer/index.js`): indexes the bundled NovelAI V5 official/community prompt guides (`docs/prompt-guides/novelai-v5/`) alongside the verified tag catalog, offering 4 target presets (`NovelAI V5`, `NovelAI V4.5`, `Gemini`, `OpenAI`), 7 auto-detected specialist skills, `Compile` / `Refine` / `Diagnose` modes, 3 context budgets, an offline deterministic V5 linter/auto-fixer, per-field Apply/Append actions, and 1-step Undo rollback.
  - **Tag Wiki Catalog** (`shared/tag-catalog.js`, `docs/TAG_WIKI_CATALOG.md`): Search 450 distinct SFW Danbooru & Gelbooru tags across 457 entries in 20 categories or browse 9 official NovelAI V5 renames and 25 pitfalls. Choose **Insert into**, click a tag to add it, then click again to remove it. NovelAI adds character slots and, where supported, Undesired Content.
- **Multi-Transport Backend Router, Branch Auto-Binding, Model Polling & Encrypted Vault**:
  - **Direct Auto / Direct Gemini / Direct OpenAI / Direct NovelAI** modes, ad-hoc **Custom API Gateway** mode, and **Saved Custom Endpoints** sealed in a server-side **`AES-256-GCM` Encrypted Key Vault** (`server/vault.js`), allowing 1-click switching across custom proxies while preserving provider-specific layouts (including NovelAI's full toolset on custom NovelAI endpoints).
  - **Per-Branch Connection Auto-Binding**: Assign a direct or saved endpoint per image branch (`Gemini`, `OpenAI`, `NovelAI`) in Settings so switching model branches automatically activates its bound connection.
  - **Endpoint Model Polling & Manual Pinning**: Poll accessible models from compatible image and LLM endpoints (`POST /api/endpoints/models`, `POST /api/llm/connections/models`) while retaining manual model ID entry and custom pinning.
  - **Multi-Provider LLM Connections**: Configure sealed LLM endpoints for `OpenAI`, `Gemini`, `Claude`, `OpenRouter`, `DeepSeek`, `xAI`, `Groq`, `Mistral`, `Ollama`, or `Custom` with conditional per-provider routing toggles (e.g., OpenAI Responses API vs. Chat Completions, Claude Anthropic Messages + Prompt Caching vs. OpenAI-compatible proxy, Gemini native vs. OpenAI-compatible, DeepSeek `/beta` + think-tag stripping, Ollama native `/api/chat` vs. OpenAI-compatible) and explicit protocol/auth dropdowns for `Custom`.
  - Automatic OpenAI endpoint switching across `POST /images/generations` (text-to-image), `POST /images/edits` (1–16 reference images, with `415` JSON-to-multipart fallback), and `POST /responses` (when `web_search` or Responses transport is active).
  - Dual Gemini transport support across stateless `POST /models/{model}:generateContent` (filtering intermediate `thought: true` parts and extracting Search Grounding citations) and `POST /interactions` (`Api-Revision: 2026-05-20`), supporting both `AIza…` API keys and **Google OAuth 2.0 Bearer tokens (`ya29…`)** with `x-goog-user-project`.
  - Binary NovelAI `POST /ai/generate-image`, `/ai/augment-image`, and `/ai/upscale` handling with zero-dependency Central Directory + Deflate ZIP extraction (`server/unzip.js`).
- **Subscription Quota, Anlas Hover/Tap Tracker & Server Stats**:
  - Tracks **NovelAI Account Tiers** (`Opus`, `Scroll`, `Tablet`, `Paper`), live subscription + purchased Anlas **account balance**, V5 Weekly Free Battery `%` (`GET /user/subscription`), and **estimated** per-generation/per-tool Anlas costs (`shared/anlas.js`), revealing quota `%` left and estimated remaining images on **desktop mouse hover** or **mobile finger tap**.
  - Supports **ChatGPT Pro / Business** and **Google AI Pro / Ultra** claimed monthly API credit tracking, including live OpenAI Organization billing-cycle image count and USD spend queries (`/v1/organization/usage/images` and `/v1/organization/costs` via an optional `sk-admin-…` key) plus runtime generation counts since server startup in **Settings → Storage & Stats**.
- **Cross-Session Persistent History, Categorization & Macro Downloads**:
  - Stores binary images on disk (`data/images/`) with magic-byte MIME and pixel-dimension sniffing, indexed in WAL-mode `bun:sqlite` (`data/history.sqlite`).
  - Optional **Date Marking & Session Categorization** groups archive frames by calendar date (default) or user-defined custom categories persisted in SQLite (`PATCH /api/history/:id`).
  - In **Settings → Archive & Naming**, customize single-image and **Session ZIP** filenames with date and metadata macros (`{date}`, `{time}`, `{YYYY}`, `{MM}`, `{DD}`, `{HH}`, `{mm}`, `{ss}`, `{timestamp}`, `{provider}`, `{model}`, `{category}`, `{ratio}`, `{resolution}`, `{prompt}`, `{index}`, `{id}`). Clearing the entire archive takes two steps in **Settings → Storage & Stats**.
- **Credential Hygiene**:
  - Saved image endpoint and LLM connection keys are encrypted on the server (`AES-256-GCM`) so browser clients only hold opaque profile IDs (`ep_…`, `llm_…`) and non-reversible masked hints (`pst-••••8a3f`). Tokens remembered in the browser use `localStorage` (otherwise `sessionStorage`) and are never written to SQLite or server logs.

---

## Screenshot Gallery

| Three-Column Workbench (NovelAI V5 + Stage Spatial Pins) | Canvas-First Floating HUD (OpenAI GPT-Image 2.6) |
| :---: | :---: |
| ![Three-Column Workbench — NovelAI V5 & Stage Spatial Pin Overlay](docs/screenshots/02-novelai-v5-workbench.png) | ![Canvas-First Floating HUD — OpenAI GPT-Image 2.6 Sunburst](docs/screenshots/03-canvas-hud-openai.png) |
| *Layout 2 (**Three-Column Workbench**) running **NovelAI Diffusion V5 Full** with `0.1`-step CFG exact input, collapsible character boxes, Director Tools, 4× Neural Upscale, and the temporary **Stage Spatial Pin Overlay** (`C1`/`C2`) with 5×5 guides directly on the canvas.* | *Layout 3 (**Canvas-First Floating HUD**) showcasing full-bleed darkroom framing with a collapsible translucent glass composer, auto-bound OpenAI vault routing, clear metadata pills, and `4K` Prompt Upscaling.* |

| AI Prompt Composer (NovelAI V5 Guides & Linter) | Searchable Tag Wiki Catalog (Danbooru & Gelbooru) |
| :---: | :---: |
| ![Prompt Studio — AI Prompt Composer Slide-Over Drawer](docs/screenshots/06-ai-prompt-composer.png) | ![Prompt Studio — Searchable Tag Wiki Catalog](docs/screenshots/07-tag-wiki-catalog.png) |
| *Slide-over **AI Composer** compiling structured V5 prompts with specialist skills, retrieved V5 documentation excerpts, deterministic V5 auto-fixes, per-field Apply/Append, and one-click Apply All.* | *Built-in **Tag Wiki** browsing 450 distinct SFW tags across 20 categories plus V5 renames and pitfalls, inserting directly into the Base Prompt, UC, or individual character slots.* |

| Selective Metadata Import (NovelAI V5 / A1111 / ComfyUI) | Settings — Branch Auto-Binding, Model Polling & AES-256-GCM Vault |
| :---: | :---: |
| ![Selective Metadata Import Modal — NovelAI V5 PNG](docs/screenshots/08-metadata-import-modal.png) | ![Settings — Provider Auto-Binding, Model Polling & AES-256-GCM Vault](docs/screenshots/04-settings-vault-themes.png) |
| *Drop or browse an image to selectively import Positive Prompt, Undesired Content, V5 sampling settings, Characters (**Overwrite** or **Append**), Seed, weight cleanup, and reference attachment.* | *Tabbed **Studio Settings** assigning a direct or vault endpoint per image branch (`Gemini`, `OpenAI`, `NovelAI`) with live model polling, manual model pinning, and server-side **AES-256-GCM** key sealing.* |

| Settings — Multi-Provider LLM Connections & Routing Toggles | Mobile View (`390×844`) & Live Anlas Popover |
| :---: | :---: |
| ![Settings — LLM Composer Connections & Conditional Routing Options](docs/screenshots/09-settings-llm-composer.png) | <img src="docs/screenshots/05-mobile-responsive-anlas.png" alt="Mobile view at 390 by 844 with live NovelAI Anlas and V5 Weekly Battery popover" width="240" /> |
| *Configure **LLM Composer** presets (`OpenAI`, `Gemini`, `Claude`, `Ollama`, `Custom`, and more) with conditional per-provider routing toggles, model polling/pinning, and live connection probes.* | *Mobile view at 390 × 844 with a compact header and tap-to-open **NovelAI Opus Anlas** balance & **V5 Weekly Free Battery** popover.* |

---

## Supported Models

*The built-in registry contains 17 entries; polled or manually pinned model IDs on direct or custom endpoints are also resolved dynamically (`resolveModelCapabilities` in `shared/models.js`). Two OpenAI IDs (`gpt-image-1.5` and `dall-e-3`) are **legacy, gateway-specific** — OpenAI has retired both from its direct API.*

| Model ID | Provider | Aspect Ratios | Resolution / Dimensions | Thinking / Steps | Supported Tools | Max Batch | Max Refs |
| --- | --- | ---: | --- | --- | --- | ---: | ---: |
| `gemini-nano-banana-3` | Gemini | 14 | `1K`, `2K`, `4K`, `8K` | `minimal`, `medium`, `high` | `web_search`, `image_search`, `transparent_bg`, Prompt Upscale | 4 | 14 |
| `gemini-nano-banana-2.1` | Gemini | 14 | `1K`, `2K`, `4K` | `minimal`, `medium`, `high` | `web_search`, `image_search`, Prompt Upscale | 4 | 14 |
| `gemini-3.1-flash-image` | Gemini | 14 | `512px`, `1K`, `2K`, `4K` | `minimal`, `high` | `web_search`, `image_search`, Prompt Upscale | 4 | 14 |
| `gemini-3.1-flash-lite-image` | Gemini | 14 | `512px`, `1K`, `2K`, `4K` | `minimal`, `high` | Prompt Upscale | 4 | 3 |
| `gemini-3-pro-image` | Gemini | 10 | `1K`, `2K`, `4K` | `low`, `high` | `web_search`, Prompt Upscale | 4 | 14 |
| `gemini-2.5-flash-image` | Gemini | 10 | Fixed `1K` | Unsupported | Prompt Upscale | 4 | 3 |
| `gpt-image-2.6-sunburst` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg`, `svg_vector`, Prompt Upscale | 10 (`1` SVG) | 16 |
| `gpt-image-2.6-flare` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg`, `svg_vector`, Prompt Upscale | 10 (`1` SVG) | 16 |
| `gpt-image-2.5-sunburst` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg`, Prompt Upscale | 10 | 16 |
| `gpt-image-2.5-flare` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg`, Prompt Upscale | 10 | 16 |
| `gpt-image-1.5` *(legacy, gateway-specific)* | OpenAI | 3 | `1024x1024`, `1536x1024`, `1024x1536` | Unsupported | `transparent_bg`, Prompt Upscale | 10 | 16 |
| `dall-e-3` *(legacy, gateway-specific)* | OpenAI | 3 | `1024x1024`, `1792x1024`, `1024x1792` | Unsupported | None (`b64_json`) | 1 | 0 |
| `nai-diffusion-5-full` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps (`1.5×` Anlas) | 22 Chars, Outfit/Char/Style Ref, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-5-full-medium` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | Fixed `14` steps (Medium, Euler a) | 22 Chars, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale *(no Precise Ref / custom UC)* | 4 | 16 |
| `nai-diffusion-5-curated` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps (`1.5×` Anlas) | 22 Chars, Outfit/Char/Style Ref, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-4-5-full` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps (`1.0×` Anlas) | 6 Chars, Char/Style Ref + Fidelity Slider, 16 Vibes, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-4-5-curated` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps (`1.0×` Anlas) | 6 Chars, Char/Style Ref + Fidelity Slider, 16 Vibes, Director Tools, 4× Upscale | 4 | 16 |

---

## Configuration & Environment Variables

API keys can either be entered per-user in the web UI **Settings** dialog (or sealed into **Saved Custom Endpoints**) or provided as server environment variables (used as a fallback when the browser sends an empty token):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3456` | HTTP listen port inside the process/container. |
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` to restrict bare-metal runs to loopback). |
| `BIND_HOST` | `127.0.0.1` | Host interface bound by `docker-compose.yml` (`0.0.0.0` to expose on LAN). |
| `STUDIO_DATA_DIR` | `./data` (`/data` in Docker) | Directory storing `history.sqlite`, `images/`, and encrypted `endpoints.vault.json`. |
| `STUDIO_VAULT_SECRET` | *(auto `.vault.key`)* | Optional master passphrase used via `scrypt` to derive the `AES-256-GCM` endpoint vault key. |
| `GEMINI_API_KEY` | *(unset)* | Optional server fallback key for Google Gemini (`GOOGLE_API_KEY` also accepted). |
| `GOOGLE_CLOUD_PROJECT` | *(unset)* | Optional fallback project ID (`x-goog-user-project`) for Google OAuth Bearer requests. |
| `OPENAI_API_KEY` | *(unset)* | Optional server fallback key for OpenAI. |
| `OPENAI_ADMIN_KEY` | *(unset)* | Optional Organization Admin key (`sk-admin-…`) for live OpenAI monthly image/cost quota queries. |
| `NOVELAI_API_KEY` | *(unset)* | Optional server fallback Persistent API Token (`pst-…`) for NovelAI. |

---

## Routing Architecture & REST API

```mermaid
flowchart LR
  UI["Web Studio (public/)<br/>3 Themes · Stage Pin Overlay · Drop Import · Prompt Studio"] -->|"REST API"| Router["Backend Router (server/index.js)"]
  Router --> Vault["AES-256-GCM Vault v2 (server/vault.js)<br/>Endpoints · Branch Bindings · LLM Connections"]
  Router --> Cap["Capability, Grid, Presets & Metadata (shared/)"]
  Router --> Composer["Prompt Composer + V5 Guides & Tag Wiki (server/prompt-composer/)"]
  Composer --> Llm["Multi-Provider LLM Client (server/providers/llm.js)"]
  Cap -->|"gemini"| Gem["Gemini Adapter (server/providers/gemini.js)"]
  Cap -->|"openai"| Oai["OpenAI Adapter (server/providers/openai.js)"]
  Cap -->|"novelai"| Nai["NovelAI Adapter + ZIP Reader (server/providers/novelai.js)"]
  Gem --> GemUp[":generateContent or /interactions"]
  Oai --> OaiUp["/images/generations, /images/edits, or /responses"]
  Nai --> NaiUp["/ai/generate-image, /ai/augment-image, or /ai/upscale"]
  Gem --> DB["SQLite WAL + Disk Store (server/db.js)"]
  Oai --> DB
  Nai --> DB
  DB --> Zip["Macro Filename & Session ZIP Builder (server/zip.js)"]
```

### Server Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Health probe returning `{ ok, serverEnvTokens, historyCount, categories, savedEndpoints, vaultMode, serverStats, usageSummary }`. |
| `GET /api/stats` | Returns runtime `generationsSinceStart`, `imagesGeneratedSinceStart`, `serverStartedAt`, and `usageSummary`. |
| `POST /api/quota` | Verifies upstream credentials, OpenAI Org monthly image/spend usage, Gemini API/OAuth status, and NovelAI `/user/subscription` Anlas/tier/V5 battery. |
| `GET /api/endpoints` | Lists saved custom endpoint profiles from the server vault (opaque IDs + masked key hints only). |
| `POST /api/endpoints` | Encrypts and saves a custom endpoint profile + API key into `endpoints.vault.json` (`AES-256-GCM`). |
| `PUT /api/endpoints/:id` | Updates an existing saved custom endpoint profile in the server vault. |
| `DELETE /api/endpoints/:id` | Deletes a saved custom endpoint profile from the server vault. |
| `POST /api/endpoints/models` | Polls an image endpoint's accessible model list (`server/model-poller.js`). |
| `PATCH /api/endpoints/:id/models` | Updates cached polled and manually pinned models on a saved image endpoint. |
| `PATCH /api/direct-models/:provider` | Updates cached polled and manually pinned models on a direct provider branch. |
| `GET /api/branch-bindings` | Returns per-branch (`gemini`, `openai`, `novelai`) connection auto-binding assignments. |
| `PUT /api/branch-bindings` | Persists per-branch connection auto-binding assignments in the server vault. |
| `GET /api/llm/connections` | Lists saved LLM Prompt Composer connections (opaque IDs + masked key hints) and active ID. |
| `POST /api/llm/connections` | Encrypts and saves a new LLM connection profile with provider routing toggles. |
| `PUT /api/llm/connections/:id` | Updates a saved LLM connection profile in the server vault. |
| `DELETE /api/llm/connections/:id` | Deletes a saved LLM connection profile from the server vault. |
| `PUT /api/llm/active` | Sets or clears the active LLM Prompt Composer connection ID. |
| `POST /api/llm/connections/models` | Polls accessible models from an LLM connection endpoint. |
| `POST /api/llm/connections/test` | Sends a lightweight live connectivity probe against a saved or draft LLM connection. |
| `GET /api/prompt-composer/skills` | Lists Prompt Composer target presets, specialist skills, indexed V5 guide sections, and modes. |
| `POST /api/prompt-composer/compose` | Compiles, refines, or diagnoses a prompt via the selected LLM grounded in V5 docs and the tag catalog, then runs deterministic V5 linting. |
| `POST /api/prompt-composer/lint` | Runs the offline deterministic NovelAI V5 prompt linter and auto-fixer without calling an LLM. |
| `GET /api/tag-catalog` | Lists or searches the 457-entry Danbooru/Gelbooru catalog, categories, V5 renames, and pitfalls (`?q=&category=&limit=`). |
| `GET /api/models` | Returns canonical provider definitions and the 17 model registry entries (including 2 legacy, gateway-specific OpenAI IDs) from `shared/models.js`. |
| `POST /api/generate` | Validates capabilities, solves pixel dimensions, routes upstream (`gemini`, `openai`, `novelai`), persists output frames, and returns history records + `routeMeta`. |
| `POST /api/novelai/augment` | Runs NovelAI Director Tools (`bg-removal`, `lineart`, `sketch`, `colorize`, `emotion`, `declutter`) on a stage frame and persists the output. |
| `POST /api/novelai/upscale` | Runs NovelAI dedicated neural 4× upscale (`/ai/upscale`) on a stage frame and persists the output. |
| `GET /api/history` | Lists persisted generations newest-first; supports `?sessionId=<id>`, `?q=<search>`, and `?category=<name>`. |
| `PATCH /api/history/:id` | Assigns or clears the persistent `category` on a history item. |
| `GET /api/history/download?sessionId=<id>` | Streams `application/zip` containing all images generated in `sessionId` plus `manifest.json` (supports `&namingEnabled=1&namingTemplate=...`). |
| `DELETE /api/history/:id` | Deletes a single history entry from SQLite and unlinks its image file from disk. |
| `DELETE /api/history` | Clears all persisted history rows and unlinks all stored image files. |
| `GET /api/images/:filename` | Serves persisted image files from `STUDIO_DATA_DIR/images/` with strict filename traversal guards. |

---

## Repository Layout

```text
.
├── Dockerfile                         # Multi-stage oven/bun:1-slim build (runs bun test in verify stage)
├── docker-compose.yml                 # Loopback-bound service + named studio_data volume
├── package.json                       # Scripts: start, dev, test (zero external dependencies)
├── docs/
│   ├── API_ROUTING_ARCHITECTURE.md    # Deep-dive on upstream transports and payload schemas
│   ├── UI_UX_DESIGN_SPEC.md           # Design tokens, responsive breakpoints, and interaction contracts
│   ├── UPGRADE_DESIGN_AND_ARCHITECTURE.md # Master spec for Vault v2, stage pin overlay, metadata import & Prompt Composer
│   ├── TAG_WIKI_CATALOG.md            # Human-readable Danbooru & Gelbooru tag wiki catalog (457 SFW entries)
│   ├── HANDOFF.md                     # Upgrade completion handoff and verification summary
│   ├── prompt-guides/novelai-v5/      # Bundled NovelAI V5 project instructions, UC presets, artist shortlist & positioning docs
│   └── screenshots/                   # Frontend showcase screenshots embedded in README.md
│       ├── 01-adaptive-dock-gemini.png
│       ├── 02-novelai-v5-workbench.png
│       ├── 03-canvas-hud-openai.png
│       ├── 04-settings-vault-themes.png
│       ├── 05-mobile-responsive-anlas.png
│       ├── 06-ai-prompt-composer.png
│       ├── 07-tag-wiki-catalog.png
│       ├── 08-metadata-import-modal.png
│       └── 09-settings-llm-composer.png
├── public/
│   ├── index.html                     # Studio shell, Prompt Studio drawer, drop overlay, import modal & Settings
│   ├── js/
│   │   ├── api.js                     # REST client wrapper (image gen, vault, polling, LLM composer, tag catalog)
│   │   ├── app.js                     # DOM controller, 3-theme switcher, Anlas tracker, Upscale & Director UI
│   │   ├── state.js                   # Reactive store, branch bindings, session ID, theme & vault routing state
│   │   ├── settings-connections.js    # Settings UI for branch auto-binding, model polling & LLM connections
│   │   ├── stage-pin-overlay.js       # Temporary aspect-accurate character spatial pin overlay on the stage
│   │   ├── drop-import.js             # Full-window drag & drop overlay + selective metadata import modal
│   │   └── prompt-studio.js           # AI Prompt Composer & searchable Tag Wiki Catalog slide-over drawer
│   └── styles/
│       ├── tokens.css                 # Color, provider accent, typography, spacing, z-index & elevation tokens
│       ├── layout.css                 # 3 selectable layout themes (Adaptive Dock, Workbench, Floating HUD)
│       └── components.css             # Stage, dropdowns, pin overlay, drop/import modals, Prompt Studio, vault
├── server/
│   ├── index.js                       # Bun HTTP server, API router, vault, polling, LLM & NovelAI routes
│   ├── db.js                          # bun:sqlite WAL history store + PNG/JPEG/WebP/SVG MIME & dimension sniffer
│   ├── vault.js                       # AES-256-GCM Vault v2 (image endpoints, branch bindings, LLM connections)
│   ├── model-poller.js                # Multi-provider image & LLM endpoint model list poller
│   ├── zip.js                         # Pure-JS IEEE 802.3 CRC-32 ZIP archive generator
│   ├── unzip.js                       # Zero-dep ZIP Central Directory & Deflate image extractor for NovelAI
│   ├── prompt-composer/
│   │   └── index.js                   # V5 docs indexer, specialist skills, tag retriever & deterministic V5 linter
│   └── providers/
│       ├── gemini.js                  # :generateContent & /interactions + Google OAuth Bearer adapter
│       ├── openai.js                  # /images/generations, /images/edits, /responses & Org Quota adapter
│       ├── novelai.js                 # V5/V4.5 generate-image, encode-vibe, augment-image, upscale & Anlas adapter
│       └── llm.js                     # Unified multi-provider LLM client (10 presets + conditional routing toggles)
├── shared/
│   ├── models.js                      # Isomorphic model registry, LLM presets & OpenAI 16px / NovelAI 64px solvers
│   ├── novelai-presets.js             # Canonical NovelAI V5/V4.5 UC presets, quality tags & prompt helpers
│   ├── image-metadata.js              # Zero-dep PNG/WebP/JPEG + NovelAI stealth alpha, A1111 & ComfyUI parser
│   ├── tag-catalog.js                 # Searchable 457-entry Danbooru/Gelbooru catalog, V5 renames & pitfalls
│   ├── anlas.js                       # NovelAI V5/V4.5 Anlas cost estimator & Opus/Tablet tier capacity calculator
│   └── naming.js                      # Isomorphic download filename macro formatter & date grouping helpers
└── tests/
    ├── router.test.js                 # Routing, dimension solver, vault, Anlas, macro & ZIP tests
    ├── step2-vault-polling-llm.test.js # Vault v2 migration, branch auto-binding, model polling & LLM routing tests
    ├── step3-novelai-params.test.js   # CFG 0.1 precision, dropdowns, seed/rescale & spatial pin coordinate tests
    ├── step4-metadata-parser.test.js  # PNG tEXt/iTXt, NovelAI stealth alpha, WebP EXIF/XMP, A1111 & ComfyUI tests
    └── step5-prompt-composer-and-v5-presets.test.js # V5 UC/Quality presets, Medium guards, composer & linter tests
```

---

## Security Notes for Self-Hosting

Aperture is designed as a single-user local or private-network studio:
- **Encrypted Server Key Vault (`server/vault.js`)**: Saved custom image endpoint and LLM connection API keys are encrypted at rest with `AES-256-GCM` in `data/endpoints.vault.json` using `STUDIO_VAULT_SECRET` or an owner-only (`0600`) `.vault.key`. Neither raw saved keys nor ciphertexts are ever returned to browser storage or API responses.
- History endpoints (`/api/history`, `/api/images/:filename`, `DELETE /api/history`) do not enforce multi-tenant user authentication.
- **Custom API Endpoint**, **Model Polling**, and **LLM Composer** modes forward requests from the server to the user-specified HTTP/HTTPS base URL so local proxies and gateways work without browser CORS errors. Do not expose an unauthenticated instance directly to the public internet; keep `BIND_HOST=127.0.0.1` (default) or place the container behind an authenticated reverse proxy (e.g., Caddy, Nginx, Cloudflare Access, or Tailscale).
