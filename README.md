# Aperture — AI Image Studio & Multi-Provider API Router

Zero-dependency full-stack web studio and protocol-translating backend router built on [Bun](https://bun.sh) for **Google Gemini** (`Nano Banana` multimodal image generation via `:generateContent` and `/interactions`), **OpenAI** (`GPT-Image 2.6 / 2.5 / 1.5`, `DALL-E 3`, and `/v1/responses`), and **NovelAI** (`NovelAI Diffusion V5` & `V4.5` via `image.novelai.net` and custom endpoints).

---

## Synopsis of Changes & Additions

1. **Core Multi-Provider Studio & Protocol Router (`Gemini` + `OpenAI`)**:
   - Built isomorphic model capability registry (`shared/models.js`) with an automatic 16px-aligned OpenAI pixel-grid solver, Gemini `:generateContent` (`thought: true` part filtering + Google Search grounding citations) and `/interactions` adapters, and OpenAI `/images/generations`, `/images/edits` (with `415` multipart fallback), and `/responses` adapters.
   - Added WAL-mode `bun:sqlite` persistence (`server/db.js`) with magic-byte MIME/dimension sniffing, disk image storage (`data/images/`), two-step destructive **Delete History**, and zero-dependency IEEE 802.3 CRC-32 **Download All (`.zip`)** session archiving (`server/zip.js`).
   - Containerized with a 2-stage non-root `oven/bun:1-slim` `Dockerfile`, `docker-compose.yml`, `/api/health` probe, and graceful `SIGTERM` SQLite shutdown.
2. **Subscription Credit Integration, Custom Naming Macros, Date/Category Marking & Server Stats**:
   - Added **Google OAuth 2.0 Bearer (`ya29…`) + `x-goog-user-project`** routing, **ChatGPT Pro / Business** and **Google AI Pro / Ultra** claimed API credit tier trackers, and live OpenAI Organization billing-cycle image/USD spend verification (`/v1/organization/usage/images` & `/v1/organization/costs` via `sk-admin-…`).
   - Added isomorphic **Custom Download Naming Macros** (`shared/naming.js` — `{date}`, `{time}`, `{YYYY}`, `{MM}`, `{DD}`, `{HH}`, `{mm}`, `{ss}`, `{timestamp}`, `{provider}`, `{model}`, `{category}`, `{ratio}`, `{resolution}`, `{prompt}`, `{index}`, `{id}`) applied to both single downloads and deduplicated session `.zip` archives.
   - Added toggleable **Date Marking & Custom Session Categorization** (defaulting to `By Date` with custom category creation and persistent per-image `PATCH /api/history/:id` tagging) and **Settings → 8. Stats** (`GET /api/stats` tracking `generationsSinceStart`).
3. **NovelAI Diffusion V5 & V4.5 Integration, Anlas Hover/Tap Tracker & Director Tools**:
   - Added full **NovelAI** provider support (`server/providers/novelai.js` + zero-dependency ZIP reader `server/unzip.js`) targeting `https://image.novelai.net` and custom NovelAI proxies: **V5 Full**, **V5 Medium (14-step)**, **V5 Curated**, **V4.5 Full**, and **V4.5 Curated**.
   - Implemented model-specific V5 vs. V4.5 tools: **Multi-Character Spatial Positioning** (interactive 2D coordinate grid: up to **22 characters** on V5, **6** on V4.5), **Precise Reference** (Character, Style, Character & Style, plus V5-only **Outfit Reference**, **`Prefer same outfit`**, and `0–5` Strength vs. V4.5 **`Fidelity` slider**), **Vibe Transfer** (up to 16 vibes with server-cached `/ai/encode-vibe`), **V5 Native Straight RGBA**, **V5 Auto `"teXt:"` quote promotion**, **Undesired Content (UC)** presets, and all 6 **Director Tools** (`Remove BG`, `Line Art`, `Sketch`, `Colorize`, `Emotion` across 24 moods, `Declutter` via `POST /api/novelai/augment`).
   - Implemented the exact **Anlas & Account Tier Tracker** (`shared/anlas.js` + `GET /user/subscription`): computes live per-generation and per-tool Anlas costs across **Opus (`Tier 3`)**, **Scroll (`Tier 2`)**, **Tablet (`Tier 1`)**, and **Paper (`Tier 0`)** (including V5 $1.5\times$, V4.5 $1.0\times$, V5 Medium 14-step, Opus free $\le 1{,}048{,}576\text{ px}$ / $\le 28\text{ steps}$ window, and V5 Weekly Rechargeable Battery `%`), exposing remaining quota `%` and estimated remaining images on **desktop mouse hover** and **mobile finger tap**.
4. **Provider-Aware Upscaling (`Neural 4×` vs. `Prompt-Driven Reference Upscale`)**:
   - On **NovelAI** (Direct or Custom Endpoint): dispatches dedicated `POST /ai/upscale` neural **4× Upscale** (`1–4 Anlas`) or `1.5×` Img2Img Enhance.
   - On **Google Gemini, OpenAI, or associated Custom Endpoints**: attaches the active preview frame as a Reference Image and dispatches a faithful high-definition upscale prompt targeting the user's selected resolution (`2K`, `4K`, or `8K`).
5. **Server-Side `AES-256-GCM` Encrypted Custom Endpoint Vault & 3 Selectable UI Layout Themes**:
   - **Option 1 Encrypted Server Key Vault (`server/vault.js`)**: Saves custom endpoint profiles (`novelai`, `openai`, or `gemini` protocol family) with API keys encrypted at rest via `AES-256-GCM` (`data/endpoints.vault.json` + `0600` `.vault.key` or `STUDIO_VAULT_SECRET`). Browser clients receive only opaque profile IDs (`ep_…`) and non-reversible key masks (`pst-••••8a3f`); raw keys never enter `localStorage`, `sessionStorage`, or HTTP responses. Selecting a NovelAI custom endpoint activates the full NovelAI layout and tools.
   - **Selectable Studio Layout Themes (Settings → Studio Layout Theme)**: Users can switch live between **1. Adaptive Optical Dock** (top stage + morphing bottom dock), **2. Three-Column Precision Workbench** (dedicated left scrollable parameter inspector + full-height portrait stage), and **3. Canvas-First Floating HUD** (full-bleed darkroom canvas with collapsible floating glass composer & parameter blades).

---

## Supported Models (17 Models Across 3 Providers)

| Model ID | Provider | Aspect Ratios | Resolution / Dimensions | Thinking / Steps | Supported Tools & Reference Modes | Max Batch | Max Refs |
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
| `gpt-image-1.5` | OpenAI | 3 | `1024x1024`, `1536x1024`, `1024x1536` | Unsupported | `transparent_bg`, Prompt Upscale | 10 | 16 |
| `dall-e-3` | OpenAI | 3 | `1024x1024`, `1792x1024`, `1024x1792` | Unsupported | None (`b64_json`) | 1 | 0 |
| `nai-diffusion-5-full` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps ($1.5\times$ Anlas) | 22 Chars, Outfit/Char/Style Ref, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-5-full-medium` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | Fixed `14` steps (Medium) | 22 Chars, Outfit/Char/Style Ref, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-5-curated` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps ($1.5\times$ Anlas) | 22 Chars, Outfit/Char/Style Ref, 16 Vibes, Straight RGBA, Auto `"teXt:"`, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-4-5-full` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps ($1.0\times$ Anlas) | 6 Chars, Char/Style Ref + Fidelity Slider, 16 Vibes, Director Tools, 4× Upscale | 4 | 16 |
| `nai-diffusion-4-5-curated` | NovelAI | 6 | `Small`..`Wallpaper` (64px grid) | `1..50` steps ($1.0\times$ Anlas) | 6 Chars, Char/Style Ref + Fidelity Slider, 16 Vibes, Director Tools, 4× Upscale | 4 | 16 |

---

## Quick Start

### Prerequisites
- [Bun](https://bun.sh) `>= 1.1` (for local runs) **or** [Docker](https://docs.docker.com/get-docker/) (for containerized runs).
- Zero external `npm` dependencies — no `bun install` step is needed.

### 1. Run Locally (Linux / macOS)

```bash
bun start
```

Open `http://localhost:3456`.
- Development auto-reload: `bun run dev`
- Run test suite: `bun test`

### 2. Run Locally (Windows PowerShell)

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
bun start
```

### 3. Run with Docker Compose

```bash
docker compose up -d --build
```

Generated images, `history.sqlite`, and the AES-256-GCM encrypted `endpoints.vault.json` persist across container rebuilds in the `studio_data` Docker volume.

---

## Configuration & Environment Variables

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
  UI["Web Studio (public/)<br/>3 Selectable Layout Themes"] -->|"POST /api/generate<br/>savedEndpointId or token"| Router["Backend Router<br/>(server/index.js)"]
  Router --> Vault["AES-256-GCM Endpoint Vault<br/>(server/vault.js)"]
  Router --> Cap["Model & Anlas Solver<br/>(shared/models.js, anlas.js)"]
  Cap -->|"gemini"| Gem["Gemini Adapter<br/>(:generateContent / /interactions)"]
  Cap -->|"openai"| Oai["OpenAI Adapter<br/>(/images/* / /responses)"]
  Cap -->|"novelai"| Nai["NovelAI Adapter + ZIP Unpacker<br/>(/ai/generate-image, augment, upscale)"]
  Gem --> DB["SQLite WAL + Disk Images<br/>(server/db.js)"]
  Oai --> DB
  Nai --> DB
  DB --> Zip["Macro Filename & Session ZIP<br/>(shared/naming.js, server/zip.js)"]
```

### Server Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Health probe returning `{ ok, serverEnvTokens, historyCount, categories, savedEndpoints, vaultMode, serverStats, usageSummary }`. |
| `GET /api/stats` | Returns runtime `generationsSinceStart`, `imagesGeneratedSinceStart`, `serverStartedAt`, and `usageSummary`. |
| `POST /api/quota` | Verifies upstream credentials, OpenAI Org monthly image/spend usage, Gemini API/OAuth status, and NovelAI `/user/subscription` Anlas/tier/V5 battery. |
| `GET /api/endpoints` | Lists saved custom endpoint profiles from the server vault (opaque IDs + masked key hints only). |
| `POST /api/endpoints` | Encrypts and saves a new custom endpoint profile + API key into `endpoints.vault.json` (`AES-256-GCM`). |
| `PUT /api/endpoints/:id` | Updates an existing saved custom endpoint profile in the server vault. |
| `DELETE /api/endpoints/:id` | Deletes a saved custom endpoint profile from the server vault. |
| `GET /api/models` | Returns canonical provider definitions and all 17 model capability descriptors. |
| `POST /api/generate` | Validates capabilities, solves dimensions, routes upstream (`gemini`, `openai`, `novelai`), persists output frames, and updates `serverStats`. |
| `POST /api/novelai/augment` | Executes NovelAI Director Tools (`bg-removal`, `lineart`, `sketch`, `colorize`, `emotion`, `declutter`) on a stage frame and saves the result. |
| `POST /api/novelai/upscale` | Executes NovelAI dedicated neural 4× upscale (`/ai/upscale`) on a stage frame and saves the result. |
| `GET /api/history` | Lists persisted generations newest-first; supports `?sessionId=<id>`, `?q=<search>`, and `?category=<name>`. |
| `PATCH /api/history/:id` | Assigns or clears the persistent `category` on a history item. |
| `GET /api/history/download?sessionId=<id>` | Streams `application/zip` for `sessionId` (`&namingEnabled=1&namingTemplate=...` applies macro filenames). |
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
├── App_layout_exampels/               # Standalone interactive HTML prototypes of the 3 layout themes
├── docs/
│   ├── API_ROUTING_ARCHITECTURE.md    # Deep-dive on upstream transports and payload schemas
│   └── UI_UX_DESIGN_SPEC.md           # Design tokens, responsive breakpoints, and interaction contracts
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
│   ├── models.js                      # Isomorphic 17-model registry + OpenAI 16px & NovelAI 64px solvers
│   ├── anlas.js                       # Exact NovelAI V5/V4.5 Anlas cost & Opus/Tablet tier capacity calculator
│   └── naming.js                      # Isomorphic download filename macro formatter & date grouping helpers
└── tests/
    └── router.test.js                 # 11-test / 297-assertion routing, vault, Anlas, macro & persistence suite
```

---

## Security Notes for Self-Hosting

- **Server-Side Encrypted Endpoint Vault (`server/vault.js`)**: Custom endpoint API keys are encrypted at rest with `AES-256-GCM` in `data/endpoints.vault.json` using `STUDIO_VAULT_SECRET` or an owner-only (`0600`) `.vault.key`. Neither raw saved keys nor ciphertexts are ever returned to browser storage or API responses.
- **Network Boundary**: Aperture is designed as a single-user local or private-network studio. Keep `BIND_HOST=127.0.0.1` (default in `docker-compose.yml`) or place remote deployments behind an authenticated reverse proxy (e.g., Caddy, Nginx, Cloudflare Access, or Tailscale).
