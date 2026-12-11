# Aperture — AI Image Studio & Multi-Provider API Router

Zero-dependency full-stack web studio and protocol-translating backend router built on [Bun](https://bun.sh) for **Google Gemini** (`Nano Banana` multimodal image generation via `:generateContent` and `/interactions`) and **OpenAI** (`GPT-Image 2.6 / 2.5 / 1.5`, `DALL-E 3`, and `/v1/responses`).

---

## Features

- **Model-Aware Prompt & Parameter Dock**:
  - Toggleable **Aspect Ratio** (up to 14 ratios from `1:8` to `8:1` on Gemini; 10 ratios from `1:3` to `3:1` solved onto OpenAI's 16px pixel grid).
  - Toggleable **Resolution** (`512px`, `1K`, `2K`, `4K`, `8K` on Gemini; `1K`–`4K` + quality tier mapping up to `3840x2160` on OpenAI).
  - Toggleable **Thinking / Complexity** (`thinkingLevel` for Gemini; `complexity` planning tier for GPT-Image 2.5/2.6).
  - **Auto-Detected Model Tools**: Exposes Google Web Search, Google Image Search, Responses API Web Search, native RGBA Alpha Transparency, and Vector SVG output only when the selected model supports them.
  - **Batch Image Count**: Native `n` (`1..10`) on OpenAI and bounded parallel request fan-out (`1..4`) on Gemini, with automatic clamping when single-image tools (e.g., SVG output or `/responses`) are active.
  - **Reference Image Frame Strip**: Upload via drag-and-drop, file browser, clipboard paste, or **Use as Reference** from the preview stage, enforced against per-model limits (`0`, `3`, `14`, or `16` images).
- **Multi-Transport Backend Router**:
  - **Direct Auto / Direct Gemini / Direct OpenAI** modes or **Custom API Endpoint** mode for self-hosted gateways and proxies (`auto`, `Bearer`, or `x-goog-api-key` header schemes).
  - Automatic OpenAI endpoint switching across `POST /images/generations` (text-to-image), `POST /images/edits` (1–16 reference images, with `415` JSON-to-multipart fallback), and `POST /responses` (when `web_search` or Responses transport is active).
  - Dual Gemini transport support across stateless `POST /models/{model}:generateContent` (filtering intermediate `thought: true` parts and extracting Search Grounding citations) and `POST /interactions` (`Api-Revision: 2026-05-20`).
- **Cross-Session Persistent History & Session `.zip` Export**:
  - Stores binary images on disk (`data/images/`) with magic-byte MIME and pixel-dimension sniffing, indexed in WAL-mode `bun:sqlite` (`data/history.sqlite`).
  - **Download All** streams a zero-dependency CRC-32 `.zip` archive (`manifest.json` + numbered frames) containing every image generated in the active browser session.
  - Inline two-step **Delete History** confirmation wipes both SQLite rows and on-disk image files.
- **Credential Hygiene**:
  - Browser-entered tokens default to `sessionStorage` (cleared when the tab closes) unless **Remember API keys on this device** (`localStorage`) is explicitly checked. Tokens are never persisted to SQLite or written to server logs.

---

## Supported Models

| Model ID | Provider | Aspect Ratios | Resolution / Dimensions | Thinking / Complexity | Supported Tools | Max Batch | Max Refs |
| --- | --- | ---: | --- | --- | --- | ---: | ---: |
| `gemini-nano-banana-3` | Gemini | 14 | `1K`, `2K`, `4K`, `8K` | `minimal`, `medium`, `high` | `web_search`, `image_search`, `transparent_bg` | 4 | 14 |
| `gemini-nano-banana-2.1` | Gemini | 14 | `1K`, `2K`, `4K` | `minimal`, `medium`, `high` | `web_search`, `image_search` | 4 | 14 |
| `gemini-3.1-flash-image` | Gemini | 14 | `512px`, `1K`, `2K`, `4K` | `minimal`, `high` | `web_search`, `image_search` | 4 | 14 |
| `gemini-3.1-flash-lite-image` | Gemini | 14 | `512px`, `1K`, `2K`, `4K` | `minimal`, `high` | None | 4 | 3 |
| `gemini-3-pro-image` | Gemini | 10 | `1K`, `2K`, `4K` | `low`, `high` | `web_search` | 4 | 14 |
| `gemini-2.5-flash-image` | Gemini | 10 | Fixed `1K` | Unsupported | None | 4 | 3 |
| `gpt-image-2.6-sunburst` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg`, `svg_output` | 10 (`1` SVG) | 16 |
| `gpt-image-2.6-flare` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg`, `svg_output` | 10 (`1` SVG) | 16 |
| `gpt-image-2.5-sunburst` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg` | 10 | 16 |
| `gpt-image-2.5-flare` | OpenAI | 10 | 16px-grid up to `3840x2160` | `low`, `medium`, `high` | `web_search`, `transparent_bg` | 10 | 16 |
| `gpt-image-1.5` | OpenAI | 3 | `1024x1024`, `1536x1024`, `1024x1536` | Unsupported | `transparent_bg` | 10 | 16 |
| `dall-e-3` | OpenAI | 3 | `1024x1024`, `1792x1024`, `1024x1792` | Unsupported | None (`b64_json`) | 1 | 0 |

---

## Quick Start

### Prerequisites
- [Bun](https://bun.sh) `>= 1.1` (for local runs) **or** [Docker](https://docs.docker.com/get-docker/) (for containerized runs).
- No `bun install` / `npm install` step is needed—the project uses zero external packages.

### 1. Run Locally (Linux / macOS)

```bash
bun start
```

Open `http://localhost:3456`.

- Auto-reload development mode: `bun run dev`
- Run test suite: `bun test`

### 2. Run Locally (Windows PowerShell)

Install Bun if not already installed:

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

Start the server:

```powershell
bun start
```

Optional environment variables in PowerShell:

```powershell
$env:PORT = "3456"
$env:GEMINI_API_KEY = "AIza..."
$env:OPENAI_API_KEY = "sk-..."
bun start
```

*(Keep `STUDIO_DATA_DIR` on a local NTFS path rather than a OneDrive-synced folder while SQLite WAL mode is active.)*

### 3. Run with Docker Compose

```bash
docker compose up -d --build
```

Open `http://localhost:3456`. Generated images and `history.sqlite` persist across container rebuilds in the `studio_data` Docker volume.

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

## Configuration & Environment Variables

API keys can either be entered per-user in the web UI **Settings** dialog or provided as server environment variables (used as a fallback when the browser sends an empty token):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3456` | HTTP listen port inside the process/container. |
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` to restrict bare-metal runs to loopback). |
| `BIND_HOST` | `127.0.0.1` | Host interface bound by `docker-compose.yml` (`0.0.0.0` to expose on LAN). |
| `STUDIO_DATA_DIR` | `./data` (`/data` in Docker) | Directory storing `history.sqlite` and `images/`. |
| `GEMINI_API_KEY` | *(unset)* | Optional server fallback key for Google Gemini (`GOOGLE_API_KEY` also accepted). |
| `OPENAI_API_KEY` | *(unset)* | Optional server fallback key for OpenAI. |

---

## Routing Architecture & REST API

```mermaid
flowchart LR
  UI["Web Studio (public/)"] -->|"POST /api/generate"| Router["Backend Router (server/index.js)"]
  Router --> Cap["Capability & 16px Grid Solver (shared/models.js)"]
  Cap -->|"gemini"| Gem["Gemini Adapter (server/providers/gemini.js)"]
  Cap -->|"openai"| Oai["OpenAI Adapter (server/providers/openai.js)"]
  Gem --> GemUp[":generateContent or /interactions"]
  Oai --> OaiUp["/images/generations, /images/edits, or /responses"]
  Gem --> DB["SQLite WAL + Disk Store (server/db.js)"]
  Oai --> DB
  DB --> Zip["Session ZIP Builder (server/zip.js)"]
```

### Server Endpoints

| Method & Path | Purpose |
| --- | --- |
| `GET /api/health` | Health probe returning `{ ok, serverEnvTokens: { openai, gemini }, historyCount }`. |
| `GET /api/models` | Returns canonical provider definitions and model capability descriptors from `shared/models.js`. |
| `POST /api/generate` | Validates capabilities, solves pixel dimensions, routes upstream, persists output frames, and returns history records + `routeMeta`. |
| `GET /api/history` | Lists persisted generations newest-first; supports `?sessionId=<id>` and `?q=<search>`. |
| `GET /api/history/download?sessionId=<id>` | Streams `application/zip` containing all images generated in `sessionId` plus `manifest.json`. |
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
│   ├── API_ROUTING_ARCHITECTURE.md    # Deep-dive on Gemini & OpenAI transports and payload schemas
│   └── UI_UX_DESIGN_SPEC.md           # Design tokens, responsive breakpoints, and interaction contracts
├── public/
│   ├── index.html                     # Single-screen optical darkroom studio shell & modals
│   ├── js/
│   │   ├── api.js                     # REST client wrapper
│   │   ├── app.js                     # DOM controller, capability reactivity, drag/drop/paste upload
│   │   └── state.js                   # Reactive store, session ID tracking, storage migration
│   └── styles/
│       ├── tokens.css                 # Color, typography, spacing, and elevation tokens
│       ├── layout.css                 # Desktop/tablet/mobile shell & responsive slide-over drawer
│       └── components.css             # Stage, capability cards, chips, history list, modals, toasts
├── server/
│   ├── index.js                       # Bun HTTP server, API router, static asset server, SIGTERM handler
│   ├── db.js                          # bun:sqlite WAL history store + magic-byte MIME/dimension sniffer
│   ├── zip.js                         # Pure-JS IEEE 802.3 CRC-32 ZIP archive generator
│   └── providers/
│       ├── gemini.js                  # :generateContent & /interactions adapter + parallel batch fan-out
│       └── openai.js                  # /images/generations, /images/edits (415 fallback), & /responses adapter
├── shared/
│   └── models.js                      # Isomorphic model capability registry & OpenAI 16px-grid solver
└── tests/
    └── router.test.js                 # End-to-end routing, dimension solver, persistence, and ZIP tests
```

---

## Security Notes for Self-Hosting

Aperture is designed as a single-user local or private-network studio:
- History endpoints (`/api/history`, `/api/images/:filename`, `DELETE /api/history`) do not enforce multi-tenant user authentication.
- **Custom API Endpoint** mode forwards requests from the server to the user-specified HTTP/HTTPS base URL so local proxies and enterprise gateways work without browser CORS errors. Do not expose an unauthenticated instance directly to the public internet; keep `BIND_HOST=127.0.0.1` (default) or place the container behind an authenticated reverse proxy (e.g., Caddy, Nginx, Cloudflare Access, or Tailscale).
