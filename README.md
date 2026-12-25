# Aperture — AI Image Studio & Multi-Provider API Router

Ever found the right image three prompts ago? Aperture keeps your images and prompts together, so you can pick up where you left off. Switch providers, reuse an image as a reference, or download a whole session.

The studio runs on [Bun](https://bun.sh) with zero external packages and connects to **Google Gemini** (`Nano Banana`), **OpenAI** (`GPT-Image` & `/v1/responses`), and **NovelAI** (`Diffusion V5` & `V4.5`). Image generation uses your chosen provider and may incur charges.

![Adaptive Optical Dock — Google Gemini Nano Banana 3](docs/screenshots/01-adaptive-dock-gemini.png)
*Layout 1 (**Adaptive Optical Dock**) running **Google Gemini Nano Banana 3** (`4K`, `16:9`, Thinking `Medium`, Google Web & Image Grounding) with prompt-driven stage upscaling and Date/Category-grouped archive.*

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
  - Switch live in **Settings → Studio Layout Theme** between **1. Adaptive Optical Dock** (top viewfinder stage + morphing bottom parameter dock + right archive rail), **2. Three-Column Workbench** (dedicated left scrollable parameter inspector + full-height portrait stage), and **3. Canvas-First Floating HUD** (full-bleed darkroom canvas with a collapsible floating glass composer and parameter blades).
- **Model-Aware Prompt & Parameter Dock**:
  - Toggleable **Aspect Ratio** (up to 14 ratios from `1:8` to `8:1` on Gemini; 10 ratios from `1:3` to `3:1` solved onto OpenAI's 16px pixel grid; 6 ratios solved onto NovelAI's 64px canvas presets).
  - Toggleable **Resolution** (`512px`, `1K`, `2K`, `4K`, `8K` on Gemini; `1K`–`4K` + quality tier mapping up to `3840x2160` on OpenAI; `Small`, `Normal`, `Large`, and `Wallpaper` on NovelAI).
  - Toggleable **Thinking / Complexity & Sampling** (`thinkingLevel` for Gemini; `complexity` planning tier for GPT-Image 2.5/2.6; `1..50` steps, CFG guidance, samplers, noise schedules, and Undesired Content presets for NovelAI).
  - **Auto-Detected Model Tools**: Exposes Google Web Search, Google Image Search, Responses API Web Search, native RGBA Alpha Transparency, Vector SVG output, NovelAI Quality Tags, Variety+ (`skip_cfg_above_sigma=58`), and V5 Auto `"teXt:"` quote promotion only when the selected model supports them.
  - **NovelAI V5 & V4.5 Specialized Suite**: Interactive 2D **Multi-Character Spatial Positioning** pad (up to **22 characters** on V5, **6** on V4.5), **Precise Reference** (Character, Style, Character & Style, plus V5-only **Outfit Reference**, **`Prefer same outfit`**, and `0–5` Strength vs. V4.5 **`Fidelity` slider**), **Vibe Transfer** (up to 16 vibes with server-cached `/ai/encode-vibe`), and **Director Tools** (`Remove BG`, `Line Art`, `Sketch`, `Colorize`, `Emotion` across 24 moods, and `Declutter`).
  - **Provider-Aware Stage Upscaling**: Dispatches dedicated neural **4× Upscale** (`POST /ai/upscale`) or `1.5×` Img2Img Enhance when NovelAI is active, and attaches the current stage frame as a reference image with a high-definition target resolution upscale prompt (`2K`, `4K`, or `8K`) when Google Gemini, OpenAI, or an associated custom endpoint is active.
  - **Batch Image Count & Reference Frame Strip**: Native `n` (`1..10`) on OpenAI, native `n_samples` (`1..4`) on NovelAI, and bounded parallel fan-out (`1..4`) on Gemini, plus drag-and-drop, browse, clipboard paste, or **Use as Reference** uploads enforced against per-model limits (`0`, `3`, `14`, or `16` images).
- **Multi-Transport Backend Router & Encrypted Endpoint Vault**:
  - **Direct Auto / Direct Gemini / Direct OpenAI / Direct NovelAI** modes, ad-hoc **Custom API Gateway** mode, and **Saved Custom Endpoints** sealed in a server-side **`AES-256-GCM` Encrypted Key Vault** (`server/vault.js`), allowing 1-click switching across custom proxies while preserving provider-specific layouts (including NovelAI's full toolset on custom NovelAI endpoints).
  - Automatic OpenAI endpoint switching across `POST /images/generations` (text-to-image), `POST /images/edits` (1–16 reference images, with `415` JSON-to-multipart fallback), and `POST /responses` (when `web_search` or Responses transport is active).
  - Dual Gemini transport support across stateless `POST /models/{model}:generateContent` (filtering intermediate `thought: true` parts and extracting Search Grounding citations) and `POST /interactions` (`Api-Revision: 2026-05-20`), supporting both `AIza…` API keys and **Google OAuth 2.0 Bearer tokens (`ya29…`)** with `x-goog-user-project`.
  - Binary NovelAI `POST /ai/generate-image`, `/ai/augment-image`, and `/ai/upscale` handling with zero-dependency Central Directory + Deflate ZIP extraction (`server/unzip.js`).
- **Subscription Quota, Anlas Hover/Tap Tracker & Server Stats**:
  - Tracks **NovelAI Account Tiers** (`Opus`, `Scroll`, `Tablet`, `Paper`), live subscription + purchased Anlas **account balance**, V5 Weekly Free Battery `%` (`GET /user/subscription`), and **estimated** per-generation/per-tool Anlas costs (`shared/anlas.js`), revealing quota `%` left and estimated remaining images on **desktop mouse hover** or **mobile finger tap**.
  - Supports **ChatGPT Pro / Business** and **Google AI Pro / Ultra** claimed monthly API credit tracking, including live OpenAI Organization billing-cycle image count and USD spend queries (`/v1/organization/usage/images` and `/v1/organization/costs` via an optional `sk-admin-…` key) plus runtime generation counts since server startup in **Settings → Stats**.
- **Cross-Session Persistent History, Categorization & Macro Downloads**:
  - Stores binary images on disk (`data/images/`) with magic-byte MIME and pixel-dimension sniffing, indexed in WAL-mode `bun:sqlite` (`data/history.sqlite`).
  - Optional **Date Marking & Session Categorization** groups archive frames by calendar date (default) or user-defined custom categories persisted in SQLite (`PATCH /api/history/:id`).
  - Optional **Custom Download Naming Format** expands date and metadata macros (`{date}`, `{time}`, `{YYYY}`, `{MM}`, `{DD}`, `{HH}`, `{mm}`, `{ss}`, `{timestamp}`, `{provider}`, `{model}`, `{category}`, `{ratio}`, `{resolution}`, `{prompt}`, `{index}`, `{id}`) across both single-image downloads and deduplicated **Download All (`.zip`)** session archives, paired with inline two-step **Delete History**.
- **Credential Hygiene**:
  - Saved endpoint keys are encrypted on the server (`AES-256-GCM`) so browser clients only hold opaque profile IDs (`ep_…`) and non-reversible masked hints (`pst-••••8a3f`). Tokens remembered in the browser use `localStorage` (otherwise `sessionStorage`) and are never written to SQLite or server logs.

---

## Screenshot Gallery

| Three-Column Workbench (NovelAI V5 + Live Anlas Tracker) | Canvas-First Floating HUD (OpenAI GPT-Image 2.6) |
| :---: | :---: |
| ![Three-Column Workbench — NovelAI V5 & Live Anlas Popover](docs/screenshots/02-novelai-v5-workbench.png) | ![Canvas-First Floating HUD — OpenAI GPT-Image 2.6 Sunburst](docs/screenshots/03-canvas-hud-openai.png) |
| *Layout 2 (**Three-Column Workbench**) with NovelAI V5 Outfit Reference, 2D Multi-Character Spatial Positioning pad, Director Tools, 4× Neural Upscale, and Opus Anlas balance + V5 Weekly Battery tracker.* | *Layout 3 (**Canvas-First Floating HUD**) showcasing full-bleed darkroom framing with a collapsible translucent glass composer and OpenAI `4K` Prompt Upscaling.* |

| Studio Layout Themes & AES-256-GCM Endpoint Vault | Mobile View (`390×844`) & Tap Anlas Popover |
| :---: | :---: |
| ![Settings — Layout Theme Switcher & Server AES-256-GCM Vault](docs/screenshots/04-settings-vault-themes.png) | <img src="docs/screenshots/05-mobile-responsive-anlas.png" alt="Mobile view at 390 by 844 with tap-to-open Anlas popover" width="240" /> |
| *Live theme selector and server-side **AES-256-GCM** encrypted custom endpoint vault storing sealed keys behind opaque IDs and masked hints.* | *Mobile view at 390 × 844 with the archive drawer and tap-to-open Anlas/tier capacity popover.* |

---

## Supported Models

*The registry currently contains 17 entries. Two OpenAI IDs (`gpt-image-1.5` and `dall-e-3`) are **legacy, gateway-specific** — OpenAI has retired both from its direct API.*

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
| `nai-diffusion-5-full-medium` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | Fixed `14` steps (Medium) | 22 Chars, Outfit/Char/Style Ref, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale | 4 | 16 |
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
  UI["Web Studio (public/)<br/>3 Selectable Layout Themes"] -->|"POST /api/generate"| Router["Backend Router (server/index.js)"]
  Router --> Vault["AES-256-GCM Endpoint Vault (server/vault.js)"]
  Router --> Cap["Capability, Grid & Anlas Solver (shared/)"]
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
│   └── screenshots/                   # Frontend showcase screenshots embedded in README.md
│       ├── 01-adaptive-dock-gemini.png
│       ├── 02-novelai-v5-workbench.png
│       ├── 03-canvas-hud-openai.png
│       ├── 04-settings-vault-themes.png
│       └── 05-mobile-responsive-anlas.png
├── public/
│   ├── index.html                     # Studio shell, NovelAI tools, Anlas popover, & Settings modal
│   ├── js/
│   │   ├── api.js                     # REST client wrapper
│   │   ├── app.js                     # DOM controller, 3-theme switcher, Anlas tracker, Upscale & Director UI
│   │   └── state.js                   # Reactive store, session ID tracking, layout theme & vault routing state
│   └── styles/
│       ├── tokens.css                 # Color, provider accent, typography, spacing, and elevation tokens
│       ├── layout.css                 # 3 selectable layout themes (Adaptive Dock, Workbench, Floating HUD)
│       └── components.css             # Stage, capability cards, character pad, quota popover, vault, modals
├── server/
│   ├── index.js                       # Bun HTTP server, API router, vault & NovelAI routes, SIGTERM handler
│   ├── db.js                          # bun:sqlite WAL history store + magic-byte MIME/dimension sniffer
│   ├── vault.js                       # AES-256-GCM encrypted server-side custom endpoint & API key vault
│   ├── zip.js                         # Pure-JS IEEE 802.3 CRC-32 ZIP archive generator
│   ├── unzip.js                       # Zero-dep ZIP Central Directory & Deflate image extractor for NovelAI
│   └── providers/
│       ├── gemini.js                  # :generateContent & /interactions + Google OAuth Bearer adapter
│       ├── openai.js                  # /images/generations, /images/edits, /responses & Org Quota adapter
│       └── novelai.js                 # V5/V4.5 generate-image, encode-vibe, augment-image, upscale & Anlas adapter
├── shared/
│   ├── models.js                      # Isomorphic model registry (incl. 2 legacy gateway-specific IDs) + OpenAI 16px & NovelAI 64px solvers
│   ├── anlas.js                       # NovelAI V5/V4.5 Anlas cost estimator & Opus/Tablet tier capacity calculator
│   └── naming.js                      # Isomorphic download filename macro formatter & date grouping helpers
└── tests/
    └── router.test.js                 # End-to-end routing, dimension solver, vault, Anlas, macro & ZIP tests
```

---

## Security Notes for Self-Hosting

Aperture is designed as a single-user local or private-network studio:
- **Encrypted Server Key Vault (`server/vault.js`)**: Saved custom endpoint API keys are encrypted at rest with `AES-256-GCM` in `data/endpoints.vault.json` using `STUDIO_VAULT_SECRET` or an owner-only (`0600`) `.vault.key`. Neither raw saved keys nor ciphertexts are ever returned to browser storage or API responses.
- History endpoints (`/api/history`, `/api/images/:filename`, `DELETE /api/history`) do not enforce multi-tenant user authentication.
- **Custom API Endpoint** mode forwards requests from the server to the user-specified HTTP/HTTPS base URL so local proxies and enterprise gateways work without browser CORS errors. Do not expose an unauthenticated instance directly to the public internet; keep `BIND_HOST=127.0.0.1` (default) or place the container behind an authenticated reverse proxy (e.g., Caddy, Nginx, Cloudflare Access, or Tailscale).
