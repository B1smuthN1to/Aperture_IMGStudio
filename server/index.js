import path from "node:path";
import { existsSync } from "node:fs";
import { PROVIDERS, MODELS, getModelCapabilities } from "../shared/models.js";
import { createHistoryStore } from "./db.js";
import { buildZipArchive } from "./zip.js";
import { generateWithOpenAi, ProviderApiError } from "./providers/openai.js";
import { generateWithGemini } from "./providers/gemini.js";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const SHARED_DIR = path.join(ROOT_DIR, "shared");
const DATA_DIR = process.env.STUDIO_DATA_DIR
  ? path.resolve(process.env.STUDIO_DATA_DIR)
  : path.join(ROOT_DIR, "data");

const store = createHistoryStore(DATA_DIR);

const STATIC_MIMES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function errorResponse(err) {
  if (err instanceof ProviderApiError) {
    return jsonResponse(
      {
        error: {
          code: err.code,
          message: err.message,
          hint: err.hint || null,
          status: err.status,
        },
      },
      err.status || 500
    );
  }
  return jsonResponse(
    {
      error: {
        code: "internal_error",
        message: err?.message || "Unexpected server error",
        hint: null,
        status: 500,
      },
    },
    500
  );
}

function resolveEffectiveToken(provider, routing) {
  const clientToken = typeof routing?.token === "string" ? routing.token.trim() : "";
  if (clientToken) return clientToken;

  if (provider === "openai" && process.env.OPENAI_API_KEY) {
    return process.env.OPENAI_API_KEY.trim();
  }
  if (provider === "gemini" && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) {
    return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY).trim();
  }
  return "";
}

function validateCustomEndpointUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new ProviderApiError({
      code: "validation_error",
      message: "Custom API Endpoint mode is selected, but no Custom Endpoint URL is configured.",
      hint: "Open Settings and enter a valid HTTP/HTTPS Base URL, or switch to a Direct Endpoint.",
      status: 400,
    });
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ProviderApiError({
      code: "validation_error",
      message: `Invalid Custom Endpoint URL: "${rawUrl}"`,
      hint: "Include protocol (e.g. https://your-gateway.example.com/v1).",
      status: 400,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ProviderApiError({
      code: "validation_error",
      message: "Custom Endpoint URL must use http:// or https://.",
      status: 400,
    });
  }
}

function isPathInside(parentDir, targetPath) {
  return targetPath === parentDir || targetPath.startsWith(parentDir + path.sep);
}

export function startStudioServer({
  port = Number(process.env.PORT) || 3456,
  hostname = process.env.HOST || "0.0.0.0",
} = {}) {
  const server = Bun.serve({
    port,
    hostname,
    maxRequestBodySize: 128 * 1024 * 1024, // 128 MB for multi-image reference payloads
    async fetch(req) {
      const url = new URL(req.url);
      const { pathname } = url;

      try {
        // ─── REST API ROUTES ──────────────────────────────────────────
        if (pathname === "/api/health" && req.method === "GET") {
          return jsonResponse({
            ok: true,
            serverEnvTokens: {
              openai: Boolean(process.env.OPENAI_API_KEY),
              gemini: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
            },
            historyCount: store.getCount(),
          });
        }

        if (pathname === "/api/models" && req.method === "GET") {
          return jsonResponse({
            providers: PROVIDERS,
            models: MODELS,
          });
        }

        if (pathname === "/api/history" && req.method === "GET") {
          const sessionId = url.searchParams.get("sessionId") || null;
          const q = url.searchParams.get("q") || null;
          const items = store.listHistory({ sessionId, q });
          return jsonResponse({ items });
        }

        if (pathname === "/api/history" && req.method === "DELETE") {
          const deletedCount = store.clearAllHistory();
          return jsonResponse({ ok: true, deletedCount });
        }

        if (pathname === "/api/history/download" && req.method === "GET") {
          const sessionId = url.searchParams.get("sessionId");
          if (!sessionId) {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Missing sessionId query parameter for session download.",
              status: 400,
            });
          }

          const sessionItems = store.listHistory({ sessionId });
          if (sessionItems.length === 0) {
            throw new ProviderApiError({
              code: "empty_session",
              message: "No generated images exist in the current session yet.",
              hint: "Generate at least one image in this session to download a session archive.",
              status: 404,
            });
          }

          const entries = [];
          const manifestItems = [];

          sessionItems.forEach((item, idx) => {
            const bytes = store.readImageBytes(item.filename);
            if (!bytes) return;
            const ext = path.extname(item.filename) || ".png";
            const safeModel = item.model.replace(/[^a-zA-Z0-9._-]/g, "_");
            const zipEntryName = `${String(idx + 1).padStart(2, "0")}_${safeModel}_${item.id}${ext}`;
            entries.push({
              name: zipEntryName,
              data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
              mtime: new Date(item.createdAt),
            });
            manifestItems.push({
              file: zipEntryName,
              id: item.id,
              createdAt: item.createdAt,
              provider: item.provider,
              model: item.model,
              prompt: item.prompt,
              revisedPrompt: item.revisedPrompt,
              aspectRatio: item.aspectRatio,
              resolution: item.resolution,
              dimensions: item.dimensions,
              thinkingLevel: item.thinkingLevel,
              tools: item.tools,
              referenceCount: item.referenceCount,
            });
          });

          if (entries.length === 0) {
            throw new ProviderApiError({
              code: "empty_session",
              message: "Session image files were not found on disk.",
              status: 404,
            });
          }

          const manifestBytes = new TextEncoder().encode(
            JSON.stringify(
              {
                sessionId,
                exportedAt: new Date().toISOString(),
                totalImages: entries.length,
                images: manifestItems,
              },
              null,
              2
            )
          );
          entries.push({
            name: "manifest.json",
            data: manifestBytes,
            mtime: new Date(),
          });

          const zipBytes = buildZipArchive(entries);
          const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "session";

          return new Response(zipBytes, {
            status: 200,
            headers: {
              "Content-Type": "application/zip",
              "Content-Length": String(zipBytes.byteLength),
              "Content-Disposition": `attachment; filename="image-studio-${safeSession}.zip"`,
              "Cache-Control": "no-store",
            },
          });
        }

        if (pathname.startsWith("/api/history/") && req.method === "DELETE") {
          const id = decodeURIComponent(pathname.slice("/api/history/".length));
          const deleted = store.deleteHistoryItem(id);
          if (!deleted) {
            return jsonResponse(
              { error: { code: "not_found", message: "History item not found.", status: 404 } },
              404
            );
          }
          return jsonResponse({ ok: true, id });
        }

        if (pathname.startsWith("/api/images/") && req.method === "GET") {
          const filename = decodeURIComponent(pathname.slice("/api/images/".length));
          const filePath = store.getImageFilePath(filename);
          if (!filePath) {
            return new Response("Not Found", { status: 404 });
          }
          const ext = path.extname(filePath).toLowerCase();
          return new Response(Bun.file(filePath), {
            status: 200,
            headers: {
              "Content-Type": STATIC_MIMES[ext] || "application/octet-stream",
              "Cache-Control": "public, max-age=31536000, immutable",
            },
          });
        }

        if (pathname === "/api/generate" && req.method === "POST") {
          const startedAt = performance.now();
          let body;
          try {
            body = await req.json();
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }

          const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
          if (!prompt) {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Prompt cannot be empty.",
              hint: "Describe the image you want to generate or edit.",
              status: 400,
            });
          }

          const modelCap = MODELS.find((m) => m.id === body.model);
          if (!modelCap) {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Unsupported model "${body.model}".`,
              status: 400,
            });
          }

          const provider = modelCap.provider;
          const routing = body.routing || {};
          const mode = routing.mode || (provider === "gemini" ? "direct-gemini" : "direct-openai");

          if (mode === "direct-gemini" && provider !== "gemini") {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Endpoint is pinned to Direct Google Gemini, which cannot serve OpenAI model "${modelCap.name}".`,
              hint: "Switch Endpoint Routing in Settings to 'Auto Direct', 'Direct OpenAI', or a Custom Endpoint.",
              status: 400,
            });
          }
          if (mode === "direct-openai" && provider !== "openai") {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Endpoint is pinned to Direct OpenAI, which cannot serve Google Gemini model "${modelCap.name}".`,
              hint: "Switch Endpoint Routing in Settings to 'Auto Direct', 'Direct Google Gemini', or a Custom Endpoint.",
              status: 400,
            });
          }
          if (mode === "custom") {
            validateCustomEndpointUrl(routing.customEndpoint);
          }

          const token = resolveEffectiveToken(provider, routing);
          if (!token) {
            throw new ProviderApiError({
              code: "missing_token",
              message: `No API token configured for ${PROVIDERS[provider].name}.`,
              hint: "Open Settings and enter your API token (tokens stay local and are never logged on disk).",
              status: 401,
            });
          }

          const referenceImages = Array.isArray(body.referenceImages) ? body.referenceImages : [];
          if (referenceImages.length > modelCap.maxReferenceImages) {
            throw new ProviderApiError({
              code: "validation_error",
              message: `${modelCap.name} supports up to ${modelCap.maxReferenceImages} reference images (${referenceImages.length} attached).`,
              status: 400,
            });
          }

          const settings = body.settings || {};
          const allowedToolIds = new Set(modelCap.tools.map((t) => t.id));
          const activeTools = Array.isArray(settings.tools)
            ? settings.tools.filter((t) => allowedToolIds.has(t))
            : [];

          const normalizedSettings = {
            aspectRatioEnabled: Boolean(settings.aspectRatioEnabled),
            aspectRatio:
              settings.aspectRatioEnabled && modelCap.aspectRatios.includes(settings.aspectRatio)
                ? settings.aspectRatio
                : null,
            resolutionEnabled: Boolean(settings.resolutionEnabled),
            resolution:
              settings.resolutionEnabled &&
              modelCap.resolutions.some((r) => r.id === settings.resolution)
                ? settings.resolution
                : null,
            thinkingEnabled: Boolean(settings.thinkingEnabled),
            thinkingLevel:
              settings.thinkingEnabled &&
              modelCap.thinking?.supported &&
              modelCap.thinking.levels.some((l) => l.id === settings.thinkingLevel)
                ? settings.thinkingLevel
                : null,
            tools: activeTools,
            count: Math.max(1, Math.min(modelCap.maxImages, Number(settings.count) || 1)),
          };

          const sessionId =
            typeof body.sessionId === "string" && body.sessionId.trim()
              ? body.sessionId.trim()
              : "sess_default";

          const result =
            provider === "openai"
              ? await generateWithOpenAi({
                  modelCap,
                  prompt,
                  settings: normalizedSettings,
                  referenceImages,
                  routing: { ...routing, mode },
                  token,
                })
              : await generateWithGemini({
                  modelCap,
                  prompt,
                  settings: normalizedSettings,
                  referenceImages,
                  routing: { ...routing, mode },
                  token,
                });

          const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const savedItems = result.images.map((img) =>
            store.saveGeneratedImage({
              batchId,
              sessionId,
              provider,
              model: modelCap.id,
              prompt,
              revisedPrompt: img.revisedPrompt,
              notesText: img.notesText,
              groundingHtml: img.groundingHtml || null,
              groundingLinks: img.groundingLinks || [],
              aspectRatio: normalizedSettings.aspectRatio,
              resolution: normalizedSettings.resolution,
              dimensions: img.dimensions,
              thinkingLevel: normalizedSettings.thinkingLevel,
              tools: normalizedSettings.tools,
              referenceCount: referenceImages.length,
              mimeType: img.mimeType,
              base64Data: img.base64Data,
              endpointMode: mode,
              transport: result.transport,
            })
          );

          const elapsedMs = Math.round(performance.now() - startedAt);

          return jsonResponse({
            batchId,
            items: savedItems,
            warnings: result.warnings || [],
            routeMeta: {
              resolvedUrl: result.resolvedUrl,
              transport: result.transport,
              elapsedMs,
            },
          });
        }

        // ─── STATIC ASSET SERVING ─────────────────────────────────────
        if (pathname.startsWith("/shared/")) {
          const rel = pathname.slice("/shared/".length);
          const safePath = path.resolve(SHARED_DIR, rel);
          if (isPathInside(SHARED_DIR, safePath) && existsSync(safePath)) {
            const ext = path.extname(safePath).toLowerCase();
            return new Response(Bun.file(safePath), {
              headers: {
                "Content-Type": STATIC_MIMES[ext] || "application/octet-stream",
                "Cache-Control": "no-cache",
              },
            });
          }
          return new Response("Not Found", { status: 404 });
        }

        const relPublic = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        const resolvedPublic = path.resolve(PUBLIC_DIR, relPublic);
        if (isPathInside(PUBLIC_DIR, resolvedPublic) && existsSync(resolvedPublic)) {
          const ext = path.extname(resolvedPublic).toLowerCase();
          return new Response(Bun.file(resolvedPublic), {
            headers: {
              "Content-Type": STATIC_MIMES[ext] || "application/octet-stream",
              "Cache-Control": "no-cache",
            },
          });
        }

        return new Response("Not Found", { status: 404 });
      } catch (err) {
        return errorResponse(err);
      }
    },
  });

  return { server, store };
}

if (import.meta.main) {
  const { server, store: activeStore } = startStudioServer();
  console.log(`AI Image Studio running at http://${server.hostname}:${server.port}`);

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      server.stop();
    } catch {}
    try {
      activeStore.close();
    } catch {}
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
