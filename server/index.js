import path from "node:path";
import { existsSync } from "node:fs";
import {
  PROVIDERS,
  MODELS,
  LLM_PROVIDER_PRESETS,
  LLM_CUSTOM_PROTOCOLS,
  resolveModelCapabilities,
  getModelCapabilities,
} from "../shared/models.js";
import {
  DEFAULT_NAMING_TEMPLATE,
  formatDownloadFilename,
  dedupeFilenames,
} from "../shared/naming.js";
import { createHistoryStore } from "./db.js";
import { createEndpointVault } from "./vault.js";
import { pollImageEndpointModels, pollLlmConnectionModels } from "./model-poller.js";
import { testLlmConnection } from "./providers/llm.js";
import {
  getComposerMetadata,
  composePromptWithLlm,
  lintAndFixPromptDraft,
  inferTargetPreset,
} from "./prompt-composer/index.js";
import {
  TAG_CATALOG_META,
  TAG_CATEGORIES,
  searchTagCatalog,
} from "../shared/tag-catalog.js";
import { buildZipArchive } from "./zip.js";
import {
  generateWithOpenAi,
  probeOpenAiQuota,
  ProviderApiError,
} from "./providers/openai.js";
import { generateWithGemini, probeGeminiQuota } from "./providers/gemini.js";
import {
  generateWithNovelAi,
  augmentWithNovelAi,
  upscaleWithNovelAi,
  probeNovelAiSubscription,
} from "./providers/novelai.js";
const ROOT_DIR = path.resolve(import.meta.dir, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const SHARED_DIR = path.join(ROOT_DIR, "shared");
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

function resolveEnvToken(provider) {
  if (provider === "openai" && process.env.OPENAI_API_KEY) {
    return process.env.OPENAI_API_KEY.trim();
  }
  if (provider === "gemini" && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) {
    return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY).trim();
  }
  if (provider === "novelai" && process.env.NOVELAI_API_KEY) {
    return process.env.NOVELAI_API_KEY.trim();
  }
  return "";
}

function resolveEffectiveRoutingAndToken(vault, provider, rawRouting = {}) {
  const routing = { ...rawRouting };
  const clientToken = typeof routing.token === "string" ? routing.token.trim() : "";

  // Auto-resolve persisted branch binding when routing mode is auto (or omitted) and no explicit endpoint/direct override is given
  let effectiveSavedId = routing.savedEndpointId || "";
  if (!effectiveSavedId && (!routing.mode || routing.mode === "auto")) {
    const bound = vault.getBranchBindings()?.[provider];
    if (bound && bound !== "direct") {
      effectiveSavedId = bound;
    }
  }

  if (effectiveSavedId) {
    const saved = vault.resolveEndpointWithSecret(effectiveSavedId);
    if (!saved) {
      throw new ProviderApiError({
        code: "validation_error",
        message: "Selected Saved Custom Endpoint profile was not found in the server vault.",
        hint: "Open Settings → Saved Custom Endpoints to select or re-save your endpoint profile.",
        status: 400,
      });
    }
    if (saved.protocolFamily !== provider) {
      throw new ProviderApiError({
        code: "validation_error",
        message: `Saved endpoint "${saved.name}" uses the ${saved.protocolFamily.toUpperCase()} protocol and cannot serve ${PROVIDERS[provider]?.name || provider} models.`,
        hint: `Switch provider to ${PROVIDERS[saved.protocolFamily]?.name || saved.protocolFamily} or choose a matching endpoint profile.`,
        status: 400,
      });
    }
    return {
      mode: "custom",
      routing: {
        ...routing,
        mode: "custom",
        customEndpoint: saved.baseUrl,
        customAuthScheme: saved.authScheme || "auto",
      },
      token: clientToken || saved.apiKey || resolveEnvToken(provider),
      savedProfile: saved,
    };
  }

  const defaultDirect =
    provider === "gemini"
      ? "direct-gemini"
      : provider === "novelai"
      ? "direct-novelai"
      : "direct-openai";
  const mode = routing.mode || defaultDirect;

  return {
    mode,
    routing: { ...routing, mode },
    token: clientToken || resolveEnvToken(provider),
    savedProfile: null,
  };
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
  dataDir = "",
} = {}) {
  const effectiveDataDir = dataDir
    ? path.resolve(dataDir)
    : process.env.STUDIO_DATA_DIR
    ? path.resolve(process.env.STUDIO_DATA_DIR)
    : path.join(ROOT_DIR, "data");
  const store = createHistoryStore(effectiveDataDir);
  const vault = createEndpointVault(effectiveDataDir);
  const serverStartedAt = new Date().toISOString();
  let generationsSinceStart = 0;
  let imagesGeneratedSinceStart = 0;
  const latestTelemetry = {
    openai: null,
    gemini: null,
    novelai: null,
  };
  const getServerStats = () => ({
    generationsSinceStart,
    imagesGeneratedSinceStart,
    serverStartedAt,
  });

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
              openaiAdmin: Boolean(process.env.OPENAI_ADMIN_KEY),
              gemini: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
              novelai: Boolean(process.env.NOVELAI_API_KEY),
            },
            historyCount: store.getCount(),
            categories: store.listCategories(),
            savedEndpoints: vault.listEndpoints(),
            branchBindings: vault.getBranchBindings(),
            directModels: vault.getDirectModels(),
            llmConnections: vault.listLlmConnections(),
            activeLlmConnectionId: vault.getActiveLlmConnectionId(),
            llmPresets: LLM_PROVIDER_PRESETS,
            llmCustomProtocols: LLM_CUSTOM_PROTOCOLS,
            vaultMode: "server-aes-256-gcm",
            serverStats: getServerStats(),
            usageSummary: store.getUsageSummary(),
          });
        }

        if (pathname === "/api/stats" && req.method === "GET") {
          return jsonResponse({
            ...getServerStats(),
            historyCount: store.getCount(),
            usageSummary: store.getUsageSummary(),
            latestTelemetry,
          });
        }

        if (pathname === "/api/quota" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            body = {};
          }
          const routing = body.routing || {};
          const tokens = body.tokens || {};
          const probeUpstream = body.probeUpstream !== false;

          // Resolve tokens per provider honoring explicit savedEndpointId or persisted branchBindings
          const bindings = vault.getBranchBindings();
          const resolveSecretFor = (fam) => {
            if (routing.savedEndpointId) {
              const explicit = vault.resolveEndpointWithSecret(routing.savedEndpointId);
              if (explicit?.protocolFamily === fam) return explicit;
            }
            const boundId = bindings?.[fam];
            if (boundId && boundId !== "direct") {
              const bound = vault.resolveEndpointWithSecret(boundId);
              if (bound?.protocolFamily === fam) return bound;
            }
            return null;
          };

          const openaiSecret = resolveSecretFor("openai");
          const geminiSecret = resolveSecretFor("gemini");
          const novelaiSecret = resolveSecretFor("novelai");

          const openaiToken =
            (typeof tokens.openaiToken === "string" && tokens.openaiToken.trim()) ||
            openaiSecret?.apiKey ||
            (routing.mode === "custom" &&
              typeof tokens.customToken === "string" &&
              tokens.customToken.trim()) ||
            (process.env.OPENAI_API_KEY || "").trim();
          const openaiAdminToken =
            (typeof tokens.openaiAdminToken === "string" && tokens.openaiAdminToken.trim()) ||
            (process.env.OPENAI_ADMIN_KEY || "").trim();
          const geminiToken =
            (typeof tokens.geminiToken === "string" && tokens.geminiToken.trim()) ||
            geminiSecret?.apiKey ||
            (routing.mode === "custom" &&
              typeof tokens.customToken === "string" &&
              tokens.customToken.trim()) ||
            (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
          const geminiProjectId =
            (typeof routing.geminiProjectId === "string" && routing.geminiProjectId.trim()) ||
            (process.env.GOOGLE_CLOUD_PROJECT || "").trim();
          const novelaiToken =
            (typeof tokens.novelaiToken === "string" && tokens.novelaiToken.trim()) ||
            novelaiSecret?.apiKey ||
            (routing.mode === "custom" &&
              typeof tokens.customToken === "string" &&
              tokens.customToken.trim()) ||
            (process.env.NOVELAI_API_KEY || "").trim();

          const openaiRouting = openaiSecret
            ? {
                ...routing,
                mode: "custom",
                customEndpoint: openaiSecret.baseUrl,
                customAuthScheme: openaiSecret.authScheme,
              }
            : routing;
          const geminiRouting = geminiSecret
            ? {
                ...routing,
                mode: "custom",
                customEndpoint: geminiSecret.baseUrl,
                customAuthScheme: geminiSecret.authScheme,
              }
            : routing;
          const naiRouting = novelaiSecret
            ? {
                ...routing,
                mode: "custom",
                customEndpoint: novelaiSecret.baseUrl,
                customAuthScheme: novelaiSecret.authScheme,
              }
            : routing;

          let upstream = { openai: null, gemini: null, novelai: null };
          if (probeUpstream) {
            const [openaiProbe, geminiProbe, novelaiProbe] = await Promise.all([
              probeOpenAiQuota({
                token: openaiToken,
                adminToken: openaiAdminToken,
                routing: openaiRouting,
              }),
              probeGeminiQuota({
                token: geminiToken,
                projectId: geminiProjectId,
                routing: geminiRouting,
              }),
              probeNovelAiSubscription({
                token: novelaiToken,
                routing: naiRouting,
              }),
            ]);
            if (openaiProbe?.rateLimits) {
              latestTelemetry.openai = {
                ...(latestTelemetry.openai || {}),
                rateLimits: openaiProbe.rateLimits,
              };
            }
            if (geminiProbe?.rateLimits) {
              latestTelemetry.gemini = {
                ...(latestTelemetry.gemini || {}),
                rateLimits: geminiProbe.rateLimits,
              };
            }
            if (novelaiProbe?.authVerified) {
              latestTelemetry.novelai = novelaiProbe;
            }
            upstream = { openai: openaiProbe, gemini: geminiProbe, novelai: novelaiProbe };
          }

          return jsonResponse({
            usageSummary: store.getUsageSummary(),
            latestTelemetry,
            upstream,
            serverStats: getServerStats(),
          });
        }

        // ─── SAVED CUSTOM ENDPOINTS VAULT (SERVER AES-256-GCM v2) ─────────
        if (pathname === "/api/endpoints" && req.method === "GET") {
          return jsonResponse({
            vaultMode: "server-aes-256-gcm",
            endpoints: vault.listEndpoints(),
            branchBindings: vault.getBranchBindings(),
            directModels: vault.getDirectModels(),
          });
        }

        if (pathname === "/api/branch-bindings" && req.method === "GET") {
          return jsonResponse({
            branchBindings: vault.getBranchBindings(),
            directModels: vault.getDirectModels(),
          });
        }

        if (pathname === "/api/branch-bindings" && req.method === "PUT") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const patch = body.branchBindings && typeof body.branchBindings === "object"
              ? body.branchBindings
              : body;
            const branchBindings = vault.setBranchBindings(patch);
            return jsonResponse({ ok: true, branchBindings });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to update branch connection bindings.",
              status: 400,
            });
          }
        }

        // Poll models from a direct or saved image endpoint (optionally saving results to vault)
        if (pathname === "/api/endpoints/models" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          const savedEp = body.endpointId
            ? vault.resolveEndpointWithSecret(body.endpointId)
            : null;
          if (body.endpointId && !savedEp) {
            throw new ProviderApiError({
              code: "not_found",
              message: `Saved endpoint "${body.endpointId}" not found.`,
              status: 404,
            });
          }

          const provider = savedEp?.protocolFamily || body.provider || "openai";
          if (!PROVIDERS[provider]) {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Unsupported image provider "${provider}".`,
              status: 400,
            });
          }

          const baseUrl = savedEp?.baseUrl || (typeof body.baseUrl === "string" ? body.baseUrl.trim() : "");
          const authScheme = savedEp?.authScheme || body.authScheme || "auto";
          const apiKey =
            (typeof body.apiKey === "string" && body.apiKey.trim()) ||
            savedEp?.apiKey ||
            resolveEnvToken(provider);
          const geminiProjectId =
            (typeof body.geminiProjectId === "string" && body.geminiProjectId.trim()) ||
            (process.env.GOOGLE_CLOUD_PROJECT || "").trim();

          try {
            const result = await pollImageEndpointModels({
              provider,
              baseUrl,
              authScheme,
              apiKey,
              geminiProjectId,
            });

            let updatedEndpoint = null;
            let updatedDirect = null;
            if (body.persist !== false) {
              if (savedEp) {
                updatedEndpoint = vault.updateEndpointModels(savedEp.id, {
                  polledModels: result.models,
                  polledModelsAt: result.polledAt,
                });
              } else if (!baseUrl) {
                updatedDirect = vault.updateDirectModels(provider, {
                  polledModels: result.models,
                  polledModelsAt: result.polledAt,
                });
              }
            }

            return jsonResponse({
              ok: true,
              provider,
              models: result.models,
              polledAt: result.polledAt,
              resolvedUrl: result.resolvedUrl,
              warning: result.warning,
              endpoint: updatedEndpoint,
              endpoints: vault.listEndpoints(),
              directModels: vault.getDirectModels(),
              updatedDirect,
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "poll_failed",
              message: err.message || "Failed to poll models from endpoint.",
              hint: "Check your endpoint URL and API key, or add a model ID manually.",
              status: 502,
            });
          }
        }

        // Patch manual/polled models on a saved image endpoint
        if (
          pathname.startsWith("/api/endpoints/") &&
          pathname.endsWith("/models") &&
          req.method === "PATCH"
        ) {
          const id = decodeURIComponent(
            pathname.slice("/api/endpoints/".length, -"/models".length)
          );
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const endpoint = vault.updateEndpointModels(id, body);
            return jsonResponse({
              ok: true,
              endpoint,
              endpoints: vault.listEndpoints(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to update endpoint models.",
              status: 400,
            });
          }
        }

        // Patch manual/polled models on a direct provider branch
        if (pathname.startsWith("/api/direct-models/") && req.method === "PATCH") {
          const provider = decodeURIComponent(pathname.slice("/api/direct-models/".length));
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const direct = vault.updateDirectModels(provider, body);
            return jsonResponse({
              ok: true,
              provider,
              direct,
              directModels: vault.getDirectModels(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to update direct provider models.",
              status: 400,
            });
          }
        }

        if (pathname === "/api/endpoints" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const endpoint = vault.saveEndpoint(body);
            return jsonResponse({
              ok: true,
              endpoint,
              endpoints: vault.listEndpoints(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to save custom endpoint.",
              status: 400,
            });
          }
        }

        if (pathname.startsWith("/api/endpoints/") && req.method === "PUT") {
          const id = decodeURIComponent(pathname.slice("/api/endpoints/".length));
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const endpoint = vault.saveEndpoint({ ...body, id });
            return jsonResponse({
              ok: true,
              endpoint,
              endpoints: vault.listEndpoints(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to update custom endpoint.",
              status: 400,
            });
          }
        }

        if (pathname.startsWith("/api/endpoints/") && req.method === "DELETE") {
          const id = decodeURIComponent(pathname.slice("/api/endpoints/".length));
          const deleted = vault.deleteEndpoint(id);
          if (!deleted) {
            return jsonResponse(
              { error: { code: "not_found", message: "Saved endpoint profile not found.", status: 404 } },
              404
            );
          }
          return jsonResponse({
            ok: true,
            id,
            endpoints: vault.listEndpoints(),
            branchBindings: vault.getBranchBindings(),
          });
        }

        // ─── LLM PROMPT COMPOSER CONNECTIONS VAULT ────────────────────────
        if (pathname === "/api/llm/connections" && req.method === "GET") {
          return jsonResponse({
            connections: vault.listLlmConnections(),
            activeLlmConnectionId: vault.getActiveLlmConnectionId(),
            presets: LLM_PROVIDER_PRESETS,
            customProtocols: LLM_CUSTOM_PROTOCOLS,
          });
        }

        if (pathname === "/api/llm/connections" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const connection = vault.saveLlmConnection(body);
            return jsonResponse({
              ok: true,
              connection,
              connections: vault.listLlmConnections(),
              activeLlmConnectionId: vault.getActiveLlmConnectionId(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to save LLM connection.",
              status: 400,
            });
          }
        }

        if (pathname === "/api/llm/active" && req.method === "PUT") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const activeLlmConnectionId = vault.setActiveLlmConnectionId(body.id || "");
            return jsonResponse({ ok: true, activeLlmConnectionId });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to set active LLM connection.",
              status: 400,
            });
          }
        }

        if (pathname === "/api/llm/connections/models" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          const savedConn = body.connectionId
            ? vault.resolveLlmConnectionWithSecret(body.connectionId)
            : null;
          if (body.connectionId && !savedConn) {
            throw new ProviderApiError({
              code: "not_found",
              message: `LLM connection "${body.connectionId}" not found.`,
              status: 404,
            });
          }
          const providerPreset = body.providerPreset || savedConn?.providerPreset || "openai";
          const baseUrl =
            (typeof body.baseUrl === "string" && body.baseUrl.trim()) ||
            savedConn?.baseUrl ||
            "";
          const authScheme = body.authScheme || savedConn?.authScheme || "auto";
          const customProtocol = body.customProtocol || savedConn?.customProtocol || "openai-chat";
          const routingOptions =
            body.routingOptions && typeof body.routingOptions === "object"
              ? body.routingOptions
              : savedConn?.routingOptions || {};
          const apiKey =
            (typeof body.apiKey === "string" && body.apiKey.trim()) ||
            savedConn?.apiKey ||
            "";

          try {
            const result = await pollLlmConnectionModels({
              providerPreset,
              baseUrl,
              authScheme,
              customProtocol,
              routingOptions,
              apiKey,
            });
            let connection = null;
            if (savedConn && body.persist !== false) {
              connection = vault.updateLlmConnectionModels(savedConn.id, {
                polledModels: result.models,
                polledModelsAt: result.polledAt,
              });
            }
            return jsonResponse({
              ok: true,
              models: result.models,
              polledAt: result.polledAt,
              resolvedUrl: result.resolvedUrl,
              warning: result.warning,
              connection,
              connections: vault.listLlmConnections(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "poll_failed",
              message: err.message || "Failed to poll models from LLM endpoint.",
              hint: "Verify the LLM Base URL, API key, and routing toggle, or type a model ID manually.",
              status: 502,
            });
          }
        }

        if (pathname === "/api/llm/connections/test" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          const savedConn = body.connectionId
            ? vault.resolveLlmConnectionWithSecret(body.connectionId)
            : null;
          if (body.connectionId && !savedConn) {
            throw new ProviderApiError({
              code: "not_found",
              message: `LLM connection "${body.connectionId}" not found.`,
              status: 404,
            });
          }
          const effectiveConn = {
            ...(savedConn || {}),
            providerPreset: body.providerPreset || savedConn?.providerPreset || "openai",
            baseUrl:
              (typeof body.baseUrl === "string" && body.baseUrl.trim()) ||
              savedConn?.baseUrl ||
              "",
            authScheme: body.authScheme || savedConn?.authScheme || "auto",
            customProtocol: body.customProtocol || savedConn?.customProtocol || "openai-chat",
            routingOptions:
              body.routingOptions && typeof body.routingOptions === "object"
                ? body.routingOptions
                : savedConn?.routingOptions || {},
            selectedModel:
              (typeof body.selectedModel === "string" && body.selectedModel.trim()) ||
              savedConn?.selectedModel ||
              "",
            apiKey:
              (typeof body.apiKey === "string" && body.apiKey.trim()) ||
              savedConn?.apiKey ||
              "",
          };
          const testResult = await testLlmConnection(effectiveConn);
          return jsonResponse(testResult);
        }

        if (pathname.startsWith("/api/llm/connections/") && req.method === "PUT") {
          const id = decodeURIComponent(pathname.slice("/api/llm/connections/".length));
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          try {
            const connection = vault.saveLlmConnection({ ...body, id });
            return jsonResponse({
              ok: true,
              connection,
              connections: vault.listLlmConnections(),
              activeLlmConnectionId: vault.getActiveLlmConnectionId(),
            });
          } catch (err) {
            throw new ProviderApiError({
              code: "validation_error",
              message: err.message || "Failed to update LLM connection.",
              status: 400,
            });
          }
        }

        if (pathname.startsWith("/api/llm/connections/") && req.method === "DELETE") {
          const id = decodeURIComponent(pathname.slice("/api/llm/connections/".length));
          const deleted = vault.deleteLlmConnection(id);
          if (!deleted) {
            return jsonResponse(
              { error: { code: "not_found", message: "LLM connection not found.", status: 404 } },
              404
            );
          }
          return jsonResponse({
            ok: true,
            id,
            connections: vault.listLlmConnections(),
            activeLlmConnectionId: vault.getActiveLlmConnectionId(),
          });
        }

        if (pathname === "/api/prompt-composer/skills" && req.method === "GET") {
          return jsonResponse({
            ok: true,
            ...getComposerMetadata(),
          });
        }

        if (pathname === "/api/prompt-composer/compose" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }

          const requestedConnId =
            (typeof body.llmConnectionId === "string" && body.llmConnectionId.trim()) ||
            vault.getActiveLlmConnectionId() ||
            "";
          const connection = requestedConnId
            ? vault.resolveLlmConnectionWithSecret(requestedConnId)
            : null;
          if (!connection) {
            throw new ProviderApiError({
              code: "validation_error",
              message: "No active LLM Connection found for Prompt Composer.",
              hint: "Open Settings → LLM Composer to create and activate an LLM connection.",
              status: 400,
            });
          }

          const composed = await composePromptWithLlm({
            connection,
            idea: typeof body.idea === "string" ? body.idea : "",
            mode: typeof body.mode === "string" ? body.mode : "compile",
            targetPreset: typeof body.targetPreset === "string" ? body.targetPreset : "",
            depth: typeof body.depth === "string" ? body.depth : "balanced",
            requestedSkills: Array.isArray(body.skills) ? body.skills : [],
            autoDetectSkills: body.autoDetectSkills !== false,
            currentState:
              body.currentState && typeof body.currentState === "object"
                ? body.currentState
                : {},
            modelOverride:
              typeof body.modelOverride === "string" ? body.modelOverride.trim() : "",
          });
          return jsonResponse(composed);
        }

        if (pathname === "/api/prompt-composer/lint" && req.method === "POST") {
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          const targetPreset =
            typeof body.targetPreset === "string" && body.targetPreset
              ? body.targetPreset
              : inferTargetPreset(body.provider, body.model);
          const linted = lintAndFixPromptDraft(
            {
              basePrompt: body.basePrompt ?? body.prompt ?? "",
              negativePrompt: body.negativePrompt ?? body.uc ?? "",
              characters: Array.isArray(body.characters) ? body.characters : [],
              recommendedSettings:
                body.recommendedSettings && typeof body.recommendedSettings === "object"
                  ? body.recommendedSettings
                  : { model: body.model, ucPreset: body.ucPreset, qualityTags: body.qualityTags },
            },
            { targetPreset, modelId: body.model || "" }
          );
          return jsonResponse({
            ok: true,
            targetPreset,
            ...linted,
          });
        }

        if (pathname === "/api/tag-catalog" && req.method === "GET") {
          const q = url.searchParams.get("q") || "";
          const category = url.searchParams.get("category") || "";
          const limit = Number(url.searchParams.get("limit")) || 200;
          const totalTags = TAG_CATEGORIES.reduce((s, c) => s + c.tags.length, 0);
          if (q || category) {
            return jsonResponse({
              ok: true,
              meta: TAG_CATALOG_META,
              totalTags,
              results: searchTagCatalog(q, { categoryId: category, limit }),
            });
          }
          return jsonResponse({
            ok: true,
            meta: TAG_CATALOG_META,
            totalTags,
            categories: TAG_CATEGORIES,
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
          const category = url.searchParams.get("category") || null;
          const items = store.listHistory({ sessionId, q, category });
          return jsonResponse({ items, categories: store.listCategories() });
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

          const namingEnabled =
            url.searchParams.get("namingEnabled") === "1" ||
            url.searchParams.get("namingEnabled") === "true";
          const namingTemplate =
            url.searchParams.get("namingTemplate") || DEFAULT_NAMING_TEMPLATE;

          const rawEntryNames = sessionItems.map((item, idx) => {
            if (namingEnabled) {
              return formatDownloadFilename(item, {
                enabled: true,
                template: namingTemplate,
                index: idx + 1,
              });
            }
            const ext = path.extname(item.filename) || ".png";
            const safeModel = item.model.replace(/[^a-zA-Z0-9._-]/g, "_");
            return `${String(idx + 1).padStart(2, "0")}_${safeModel}_${item.id}${ext}`;
          });
          const uniqueEntryNames = dedupeFilenames(rawEntryNames);

          const entries = [];
          const manifestItems = [];

          sessionItems.forEach((item, idx) => {
            const bytes = store.readImageBytes(item.filename);
            if (!bytes) return;
            const zipEntryName = uniqueEntryNames[idx];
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
              category: item.category || null,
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

        if (pathname.startsWith("/api/history/") && req.method === "PATCH") {
          const id = decodeURIComponent(pathname.slice("/api/history/".length));
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }
          const updated = store.updateImageCategory(id, body.category ?? null);
          if (!updated) {
            return jsonResponse(
              { error: { code: "not_found", message: "History item not found.", status: 404 } },
              404
            );
          }
          return jsonResponse({
            ok: true,
            item: updated,
            categories: store.listCategories(),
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
          return jsonResponse({ ok: true, id, categories: store.listCategories() });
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

        // ─── NOVELAI DIRECTOR TOOLS & DEDICATED 4x UPSCALE ────────────
        if (
          (pathname === "/api/novelai/augment" || pathname === "/api/novelai/upscale") &&
          req.method === "POST"
        ) {
          const startedAt = performance.now();
          let body = {};
          try {
            body = (await req.json()) || {};
          } catch {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Invalid JSON request body.",
              status: 400,
            });
          }

          const resolved = resolveEffectiveRoutingAndToken(vault, "novelai", body.routing || {});
          if (resolved.mode === "custom") {
            validateCustomEndpointUrl(resolved.routing.customEndpoint);
          }
          if (!resolved.token) {
            throw new ProviderApiError({
              code: "missing_token",
              message: "No API token configured for NovelAI.",
              hint: "Enter your NovelAI Persistent API Token (pst-…) or select a Vault-sealed NovelAI Custom Endpoint in Settings.",
              status: 401,
            });
          }

          let imageDataUrl = body.imageDataUrl || "";
          let width = Number(body.width) || 832;
          let height = Number(body.height) || 1216;
          let sourcePrompt = body.prompt || "";
          let sourceCategory = body.category || null;

          if (body.sourceItemId) {
            const srcItem = store.getHistoryItem(body.sourceItemId);
            if (!srcItem) {
              throw new ProviderApiError({
                code: "not_found",
                message: "Source preview frame was not found in studio history.",
                status: 404,
              });
            }
            const rawBytes = store.readImageBytes(srcItem.filename);
            if (!rawBytes) {
              throw new ProviderApiError({
                code: "not_found",
                message: "Source image file is missing on disk.",
                status: 404,
              });
            }
            imageDataUrl = `data:${srcItem.mimeType || "image/png"};base64,${Buffer.from(rawBytes).toString("base64")}`;
            if (srcItem.dimensions && /^\d+x\d+$/i.test(srcItem.dimensions)) {
              const [sw, sh] = srcItem.dimensions.split(/x/i).map(Number);
              if (sw > 0 && sh > 0) {
                width = sw;
                height = sh;
              }
            }
            if (!sourcePrompt) sourcePrompt = srcItem.prompt;
            if (!sourceCategory) sourceCategory = srcItem.category;
          }

          if (!imageDataUrl) {
            throw new ProviderApiError({
              code: "validation_error",
              message: "Select or generate an image before running NovelAI post-processing.",
              status: 400,
            });
          }

          const isUpscale = pathname === "/api/novelai/upscale";
          const opResult = isUpscale
            ? await upscaleWithNovelAi({
                imageDataUrl,
                width,
                height,
                scale: 4,
                routing: resolved.routing,
                token: resolved.token,
              })
            : await augmentWithNovelAi({
                tool: body.tool || "lineart",
                imageDataUrl,
                width,
                height,
                prompt: body.toolPrompt || "",
                emotion: body.emotion || "happy",
                defry: body.defry ?? 0,
                routing: resolved.routing,
                token: resolved.token,
              });

          const sessionId =
            typeof body.sessionId === "string" && body.sessionId.trim()
              ? body.sessionId.trim()
              : "sess_default";
          const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const labelPrompt = isUpscale
            ? `[4x Upscale] ${sourcePrompt || "NovelAI Frame"}`
            : `[Director: ${body.tool || "lineart"}] ${sourcePrompt || "NovelAI Frame"}`;

          const savedItems = opResult.images.map((img) =>
            store.saveGeneratedImage({
              batchId,
              sessionId,
              provider: "novelai",
              model: body.model || "nai-diffusion-5-full",
              prompt: labelPrompt,
              notesText: isUpscale
                ? `NovelAI 4× Neural Upscale (${width}×${height} → ${width * 4}×${height * 4})`
                : `NovelAI Director Tool: ${body.tool}${body.emotion && body.tool === "emotion" ? ` (${body.emotion})` : ""}`,
              dimensions: img.dimensions || null,
              tools: [isUpscale ? "upscale_4x" : `director_${body.tool || "lineart"}`],
              referenceCount: 1,
              mimeType: img.mimeType || "image/png",
              base64Data: img.base64Data,
              endpointMode: resolved.mode,
              transport: opResult.transport,
              category: sourceCategory,
            })
          );

          generationsSinceStart += 1;
          imagesGeneratedSinceStart += savedItems.length;
          const elapsedMs = Math.round(performance.now() - startedAt);

          return jsonResponse({
            batchId,
            items: savedItems,
            warnings: [],
            serverStats: getServerStats(),
            usageSummary: store.getUsageSummary(),
            routeMeta: {
              resolvedUrl: opResult.resolvedUrl,
              transport: opResult.transport,
              elapsedMs,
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

          const modelCap = resolveModelCapabilities(body.model, body.provider);
          if (!modelCap) {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Unsupported model "${body.model}".`,
              hint: "Select a built-in model, poll models from your endpoint, or specify a valid provider branch for custom model IDs.",
              status: 400,
            });
          }

          const provider = modelCap.provider;
          const resolved = resolveEffectiveRoutingAndToken(vault, provider, body.routing || {});
          const { mode, routing, token } = resolved;

          if (mode === "direct-gemini" && provider !== "gemini") {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Endpoint is pinned to Direct Google Gemini, which cannot serve ${PROVIDERS[provider].name} model "${modelCap.name}".`,
              hint: "Switch Endpoint Routing in Settings to 'Auto Direct', matching Direct provider, or a Saved Custom Endpoint.",
              status: 400,
            });
          }
          if (mode === "direct-openai" && provider !== "openai") {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Endpoint is pinned to Direct OpenAI, which cannot serve ${PROVIDERS[provider].name} model "${modelCap.name}".`,
              hint: "Switch Endpoint Routing in Settings to 'Auto Direct', matching Direct provider, or a Saved Custom Endpoint.",
              status: 400,
            });
          }
          if (mode === "direct-novelai" && provider !== "novelai") {
            throw new ProviderApiError({
              code: "validation_error",
              message: `Endpoint is pinned to Direct NovelAI, which cannot serve ${PROVIDERS[provider].name} model "${modelCap.name}".`,
              hint: "Switch Endpoint Routing in Settings to 'Auto Direct', matching Direct provider, or a Saved Custom Endpoint.",
              status: 400,
            });
          }
          if (mode === "custom") {
            validateCustomEndpointUrl(routing.customEndpoint);
          }

          if (!token) {
            throw new ProviderApiError({
              code: "missing_token",
              message: `No API token configured for ${PROVIDERS[provider].name}.`,
              hint: "Open Settings to enter your API token or select a Vault-sealed Custom Endpoint (keys are encrypted on the server and never exposed to browser storage).",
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
              : provider === "novelai"
              ? await generateWithNovelAi({
                  modelCap,
                  prompt,
                  settings: normalizedSettings,
                  naiOptions: body.naiOptions || {},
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

          const requestedCategory =
            typeof body.category === "string" && body.category.trim()
              ? body.category.trim().slice(0, 64)
              : null;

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
              category: requestedCategory,
              naiOptions: provider === "novelai" ? normalizedSettings.naiOptions || null : null,
            })
          );

          generationsSinceStart += 1;
          imagesGeneratedSinceStart += savedItems.length;
          if (result.telemetry) {
            latestTelemetry[provider] = {
              rateLimits: result.telemetry.rateLimits || latestTelemetry[provider]?.rateLimits || null,
              lastUsageTokens: result.telemetry.usageTokens || null,
              updatedAt: new Date().toISOString(),
            };
          }

          const elapsedMs = Math.round(performance.now() - startedAt);

          return jsonResponse({
            batchId,
            items: savedItems,
            warnings: result.warnings || [],
            serverStats: getServerStats(),
            usageSummary: store.getUsageSummary(),
            telemetry: latestTelemetry[provider],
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

  return { server, store, vault };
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
