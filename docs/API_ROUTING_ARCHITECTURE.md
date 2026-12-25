# OpenAI & Google Gemini Image Generation API Review & Backend Routing Architecture

> **Scope note:** This architecture guide covers the initial **Google Gemini** and **OpenAI** transports. **NovelAI** V5/V4.5 support (added in v1.1) lives in `server/providers/novelai.js`, `server/unzip.js`, and `shared/anlas.js`.

## 1. Executive Summary of Upstream APIs (Late-2026 Specifications)

OpenAI and Google Gemini expose fundamentally different HTTP transports, authentication headers, multimodal payload layouts, resolution parametrization, reasoning/planning controls, and tool integrations. A unified frontend cannot safely or reliably call both directly from the browser due to CORS restrictions on custom proxies, divergent authentication headers, 5 MB `localStorage` limits vs multi-megabyte base64 PNGs, and schema translation rules.

---

## 2. Google Gemini Image Models ("Nano Banana" Family)

> **Deprecation Note**: Google officially shut down standalone **Imagen** (`:predict`) endpoints in the Gemini API on **August 17, 2026**. All Gemini image generation and editing now runs natively through multimodal **Nano Banana** models.

### 2.1 Model Capability Matrix

| Model ID | Marketing Name | Aspect Ratios | Resolutions (`imageSize`) | Thinking (`thinkingLevel`) | Grounding & Tools | Max Ref Images | Batch (`n`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gemini-nano-banana-3` | Nano Banana 3 | 14 ratios (`1:1`..`21:9`, `1:4`, `4:1`, `1:8`, `8:1`) | `1K`, `2K`, `4K`, `8K` | `minimal`, `medium` *(default)*, `high` | `google_search` (`web_search`, `image_search`), native RGBA `background: "transparent"` | 14 | 1 native *(backend parallel fan-out 1–4)* |
| `gemini-nano-banana-2.1` | Nano Banana 2.1 | 14 ratios (`1:1`..`8:1`) | `1K`, `2K`, `4K` | `minimal`, `medium` *(default)*, `high` | `google_search` (`web_search`, `image_search`) | 14 | 1 native *(fan-out 1–4)* |
| `gemini-3.1-flash-image` | Nano Banana 2 | 14 ratios (`1:1`..`8:1`) | `512px`, `1K`, `2K`, `4K` | `minimal` *(default)*, `high` | `google_search` (`web_search`, `image_search`) | 14 | 1 native *(fan-out 1–4)* |
| `gemini-3.1-flash-lite-image` | Nano Banana 2 Lite | 14 ratios (`1:1`..`8:1`) | `512px`, `1K`, `2K`, `4K` | `minimal` *(default)*, `high` | None | 3 | 1 native *(fan-out 1–4)* |
| `gemini-3-pro-image` | Nano Banana Pro | 10 standard ratios (`1:1`..`21:9`) | `1K`, `2K`, `4K` | `low`, `high` *(reasoning always active)* | `google_search` (`web_search`) | 14 (5 high-fidelity) | 1 native *(fan-out 1–4)* |
| `gemini-2.5-flash-image` | Nano Banana (Legacy) | 10 standard ratios (`1:1`..`21:9`) | Fixed `1K` (~1024px eq.) | Unsupported | None | 3 | 1 native *(fan-out 1–4)* |

### 2.2 Gemini Transports & Inner workings
Google supports two REST transports under `https://generativelanguage.googleapis.com/v1beta` authenticated via `x-goog-api-key: <TOKEN>`:

1. **Stateless `generateContent` Transport** (`POST /v1beta/models/{model}:generateContent`):
   - **Inputs**: `contents: [{ parts: [{ text }, { inlineData: { mimeType, data } }] }]`.
   - **Config**:
     - `generationConfig.responseModalities: ["TEXT", "IMAGE"]`
     - `generationConfig.imageConfig: { aspectRatio: "16:9", imageSize: "2K", background: "TRANSPARENT" }`
     - `generationConfig.thinkingConfig: { thinkingLevel: "HIGH" }`
     - **Critical rule**: Never pass `maxOutputTokens` — official docs warn it breaks image token emission without capping billing.
   - **Tools**: `tools: [{ google_search: { searchTypes: { webSearch: {}, imageSearch: {} } } }]`.
   - **Outputs**: `candidates[0].content.parts[]`. Must filter out intermediate visual thinking parts (`part.thought === true`) before extracting `part.inlineData.data`. Must also extract `candidates[0].groundingMetadata.searchEntryPoint.renderedContent` when Search Grounding is active.

2. **Stateful/Agentic `interactions` Transport** (`POST /v1beta/interactions`, `Api-Revision: 2026-05-20`):
   - **Inputs**: `model`, `input: [{ type: "text", text }, { type: "image", mime_type, data }]`.
   - **Config**:
     - `response_format: [{ type: "text" }, { type: "image", aspect_ratio, image_size, background: "transparent", mime_type: "image/png" }]`
     - `generation_config: { thinking_level: "high" }`
   - **Tools**: `tools: [{ type: "google_search", search_types: ["web_search", "image_search"] }]`.
   - **Outputs**: `steps[]` (`type === "model_output"` -> `content[]` with `type === "image"`) plus `google_search_result.search_suggestions` and fallback `output_image`.

---

## 3. OpenAI Image Models (GPT-Image & Responses API)

> **Deprecation Note**: `gpt-image-1` was shut down on **October 23, 2026**, succeeded by `gpt-image-2`, `gpt-image-2.5-sunburst` / `flare`, and `gpt-image-2.6-sunburst` / `flare`.

### 3.1 Model Capability Matrix

| Model ID | Tier | Dimensions (`size`) | Quality Tiers | Planning / Thinking (`complexity`) | Tools & Special Outputs | Max Ref Images | Batch (`n`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gpt-image-2.6-sunburst` | Flagship Precision | Flexible 16px multiples (`1:3..3:1`, `655,360..8,294,400` px, max edge `3840`) | `auto`, `low`, `medium`, `high`, `xhigh`, `max` | `complexity`: `low`, `medium`, `high` *(default)* | `background: "transparent"`, `output_format: "svg"` / `"gif"`, `web_search` via `/v1/responses` | 16 | `1..10` (`1` for SVG / Responses) |
| `gpt-image-2.6-flare` | Fast Flagship | Flexible 16px multiples up to `3840x2160` (4K) | `auto`, `low`, `medium`, `high`, `xhigh`, `max` | `complexity`: `low`, `medium`, `high` | `background: "transparent"`, `output_format: "svg"` / `"gif"`, `web_search` via `/v1/responses` | 16 | `1..10` |
| `gpt-image-2.5-sunburst` | Precision 2.5 | Flexible 16px multiples (`>2560x1440` experimental, max `3840x2160`) | `auto`, `low`, `medium`, `high`, `xhigh`, `max` | `complexity`: `low`, `medium`, `high` | `background: "transparent"`, `web_search` via `/v1/responses` | 16 | `1..10` |
| `gpt-image-2.5-flare` | Fast 2.5 | Flexible 16px multiples up to `3840x2160` | `auto`, `low`, `medium`, `high`, `xhigh`, `max` | `complexity`: `low`, `medium`, `high` | `background: "transparent"`, `web_search` via `/v1/responses` | 16 | `1..10` |
| `gpt-image-1.5` *(legacy, gateway-specific)* | Retired / Legacy | `auto`, `1024x1024`, `1536x1024`, `1024x1536` | `auto`, `low`, `medium`, `high` | Unsupported | `background: "transparent"` | 16 | `1..10` |
| `dall-e-3` *(legacy, gateway-specific)* | Retired / Legacy | `1024x1024`, `1792x1024`, `1024x1792` | `standard`, `hd` | Unsupported | None (`response_format: "b64_json"` required) | 0 | `1` |

### 3.2 OpenAI Endpoint Routing Rules
Authenticated via `Authorization: Bearer <TOKEN>` against `https://api.openai.com/v1`:

1. **`POST /v1/images/generations`**: Selected when `referenceImages.length === 0` and no Responses-only tool (`web_search`) is enabled. Returns `data[].b64_json` directly on GPT-Image models.
2. **`POST /v1/images/edits`**: Automatically selected when `referenceImages.length >= 1` (`1..16`) in Images API mode. Uses JSON `images: [{ image_url: "data:image/png;base64,..." }]`, with automatic fallback to `multipart/form-data` (`image[]`) if a custom proxy returns `415 Unsupported Media Type`.
3. **`POST /v1/responses`**: Automatically selected when `openaiTransport === "responses"` or when auxiliary tools (`web_search`) are toggled on. Sends `input` (`input_text` + `input_image` blocks) to an orchestrator model (`gpt-5.5` / `gpt-6.2-astra`) with `tools: [{ type: "image_generation", model, size, quality, background, output_format }, { type: "web_search" }]` and extracts `output.filter(o => o.type === "image_generation_call")`.

---

## 4. Backend Architecture (`image-studio/server/`)

```
Browser UI (public/)
   │  POST /api/generate (normalized model, toggles, base64 refs, routing & token)
   ▼
Unified Router (server/index.js)
   ├── Capability Validator (shared/models.js)
   │     • Filters unsupported tools/ratios/resolutions/thinking levels
   │     • Solves 16px-aligned OpenAI WIDTHxHEIGHT within [655,360 .. 8,294,400] px
   │     • Enforces per-model maxReferenceImages & maxImages
   │
   ├── Provider Adapters
   │     ├── server/providers/gemini.js  ──► :generateContent OR /interactions (+ fan-out)
   │     └── server/providers/openai.js  ──► /images/generations, /images/edits, OR /responses
   │
   ├── Persistent Storage (server/db.js)
   │     ├── data/images/img_<id>.<ext>  (binary files on disk; sniffed PNG/JPEG/GIF dimensions)
   │     └── data/history.sqlite         (WAL-mode SQLite metadata indexed by session_id & created_at)
   │
   └── Session Export & Cleanup
         ├── GET /api/history/download?sessionId=...  ──► Zero-dep CRC32 ZIP (server/zip.js) + manifest.json
         └── DELETE /api/history                      ──► Atomic SQLite wipe + disk image unlink
```
