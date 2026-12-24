import { ProviderApiError } from "./openai.js";

function normalizeGeminiBaseUrl(rawUrl) {
  let base = (rawUrl || "https://generativelanguage.googleapis.com/v1beta")
    .trim()
    .replace(/\/+$/, "");
  // Strip accidental trailing /interactions or /models/{m}:generateContent
  base = base
    .replace(/\/interactions$/i, "")
    .replace(/\/models\/[^/]+:generateContent$/i, "")
    .replace(/\/models$/i, "");
  // If user entered bare host https://generativelanguage.googleapis.com without version path, append /v1beta
  if (/^https?:\/\/[^/]+$/i.test(base)) {
    base = `${base}/v1beta`;
  }
  return base;
}

function isGoogleOAuthToken(token, authScheme = "auto") {
  if (authScheme === "bearer" || authScheme === "oauth") return true;
  if (authScheme === "x-goog-api-key") {
    // Still auto-promote Google OAuth access tokens (ya29.*) so users pasting gcloud/OAuth tokens in Direct Gemini work seamlessly
    return typeof token === "string" && /^ya29\./.test(token.trim());
  }
  return typeof token === "string" && /^ya29\./.test(token.trim());
}

function buildGeminiAuthHeaders(token, authScheme = "auto", projectId = "") {
  const headers = {};
  if (isGoogleOAuthToken(token, authScheme)) {
    headers["Authorization"] = `Bearer ${token}`;
  } else {
    headers["x-goog-api-key"] = token;
  }
  if (typeof projectId === "string" && projectId.trim()) {
    headers["x-goog-user-project"] = projectId.trim();
  }
  return headers;
}

function stripDataUrlPrefix(dataUrl, fallbackMime = "image/png") {
  if (!dataUrl || typeof dataUrl !== "string") {
    throw new ProviderApiError({
      code: "validation_error",
      message: "Reference image is missing base64 data.",
      status: 400,
    });
  }
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1].toLowerCase(), base64: match[2].trim() };
  }
  return { mimeType: fallbackMime, base64: dataUrl.trim() };
}

function parseGeminiError(status, payload, rawText) {
  const errObj = payload?.error || {};
  const msg =
    errObj.message ||
    (typeof rawText === "string" && rawText.slice(0, 300)) ||
    `Gemini endpoint returned HTTP ${status}`;
  const statusStr = errObj.status || "";

  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(msg)) {
    return new ProviderApiError({
      code: "auth_error",
      message: msg,
      hint: "Verify your Google Gemini API key in Settings.",
      status: 401,
    });
  }
  if (status === 401 || status === 403 || statusStr === "PERMISSION_DENIED" || statusStr === "UNAUTHENTICATED") {
    return new ProviderApiError({
      code: "auth_error",
      message: msg,
      hint: "Check your Gemini API token and model permissions in Settings.",
      status,
    });
  }
  if (status === 429 || statusStr === "RESOURCE_EXHAUSTED") {
    return new ProviderApiError({
      code: "rate_limited",
      message: msg,
      hint: "Gemini API quota or rate limit reached.",
      status: 429,
    });
  }
  return new ProviderApiError({
    code: "upstream_error",
    message: msg,
    hint: "Verify selected Gemini model capabilities and endpoint transport in Settings.",
    status: status || 502,
  });
}

function extractGeminiRateHeaders(headers) {
  if (!headers || typeof headers.get !== "function") return null;
  const limit = headers.get("x-ratelimit-limit") || headers.get("x-ratelimit-limit-requests");
  const remaining =
    headers.get("x-ratelimit-remaining") || headers.get("x-ratelimit-remaining-requests");
  const reset = headers.get("x-ratelimit-reset") || headers.get("x-ratelimit-reset-requests");
  const retryAfter = headers.get("retry-after");
  if (!limit && !remaining && !retryAfter) return null;
  return {
    limitRequests: limit !== null ? Number(limit) : null,
    remainingRequests: remaining !== null ? Number(remaining) : null,
    resetRequests: reset || null,
    retryAfter: retryAfter || null,
    capturedAt: new Date().toISOString(),
  };
}

async function postGeminiJson(url, headers, body, timeoutMs = 300_000) {
  // Official Gemini docs specify 300s+ client timeout for 4K/8K & high thinking levels
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const rateLimits = extractGeminiRateHeaders(res.headers);
    const rawText = await res.text();
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = null;
    }
    if (!res.ok) {
      throw parseGeminiError(res.status, payload, rawText);
    }
    if (payload && typeof payload === "object") {
      Object.defineProperty(payload, "__rateLimits", {
        value: rateLimits,
        enumerable: false,
      });
    }
    return payload;
  } catch (err) {
    if (err instanceof ProviderApiError) throw err;
    if (err?.name === "AbortError") {
      throw new ProviderApiError({
        code: "timeout",
        message: "Gemini image generation timed out after 300 seconds.",
        hint: "4K/8K resolutions with High thinking can take several minutes; try 1K/2K or Minimal/Medium thinking.",
        status: 504,
      });
    }
    throw new ProviderApiError({
      code: "network_error",
      message: `Failed to reach Gemini endpoint (${url}): ${err.message}`,
      hint: "Check your network connection or Custom Endpoint URL in Settings.",
      status: 502,
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseGenerateContentOutput(payload) {
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  if (candidates.length === 0) {
    const blockReason = payload?.promptFeedback?.blockReason;
    if (blockReason) {
      throw new ProviderApiError({
        code: "moderation_blocked",
        message: `Gemini blocked prompt (${blockReason}).`,
        hint: "Revise the prompt or reference images to comply with Gemini safety filters.",
        status: 400,
      });
    }
  }

  const extracted = [];
  for (const cand of candidates) {
    if (cand.finishReason === "IMAGE_SAFETY" || cand.finishReason === "SAFETY") {
      throw new ProviderApiError({
        code: "moderation_blocked",
        message: `Gemini blocked generated output (${cand.finishReason}).`,
        hint: "Try adjusting the prompt description and generating again.",
        status: 400,
      });
    }

    const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    // Filter out intermediate thinking parts (`part.thought === true`) per Gemini Nano Banana 3 spec
    const outputParts = parts.filter((p) => !p.thought);

    const textNotes = outputParts
      .filter((p) => typeof p.text === "string" && p.text.trim())
      .map((p) => p.text.trim())
      .join("\n");

    const groundingMeta = cand.groundingMetadata || {};
    const groundingHtml = groundingMeta?.searchEntryPoint?.renderedContent || null;
    const groundingLinks = [];
    if (Array.isArray(groundingMeta.groundingChunks)) {
      for (const chunk of groundingMeta.groundingChunks) {
        if (chunk?.web?.uri) {
          groundingLinks.push({
            title: chunk.web.title || chunk.web.uri,
            url: chunk.web.uri,
          });
        } else if (chunk?.image?.sourceUri || chunk?.image?.uri) {
          const uri = chunk.image.sourceUri || chunk.image.uri;
          groundingLinks.push({
            title: chunk.image.title || "Google Image Search Source",
            url: uri,
          });
        }
      }
    }

    for (const part of outputParts) {
      const inline = part.inlineData || part.inline_data;
      if (inline?.data) {
        extracted.push({
          base64Data: inline.data,
          mimeType: inline.mimeType || inline.mime_type || "image/png",
          revisedPrompt: null,
          notesText: textNotes || null,
          groundingHtml,
          groundingLinks,
          dimensions: null,
        });
      }
    }
  }

  if (extracted.length === 0) {
    const fallbackText = candidates
      .flatMap((c) => c?.content?.parts || [])
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join(" ")
      .slice(0, 240);
    throw new ProviderApiError({
      code: "empty_generation",
      message: fallbackText
        ? `Gemini returned text without an image: "${fallbackText}"`
        : "Gemini generateContent returned no image inlineData.",
      hint: "Ensure the prompt clearly asks to create or edit an image.",
      status: 502,
    });
  }

  return extracted;
}

function parseInteractionsOutput(payload) {
  const root = payload?.interaction || payload || {};
  const steps = Array.isArray(root.steps) ? root.steps : [];

  const images = [];
  const textBlocks = [];
  let groundingHtml = null;
  const groundingLinks = [];

  for (const step of steps) {
    if (step.type === "google_search_result" || step.google_search_result) {
      const gsr = step.google_search_result || step;
      if (gsr.search_suggestions) {
        groundingHtml = gsr.search_suggestions;
      }
    }
    if (step.type === "model_output" && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block.type === "text" && block.text) {
          textBlocks.push(block.text.trim());
          if (Array.isArray(block.annotations)) {
            for (const ann of block.annotations) {
              if (ann.url) {
                groundingLinks.push({
                  title: ann.title || ann.url,
                  url: ann.url,
                });
              }
            }
          }
        } else if (block.type === "image" && block.data) {
          images.push({
            base64Data: block.data,
            mimeType: block.mime_type || block.mimeType || "image/png",
          });
        }
      }
    }
  }

  // Fallback to convenience `output_image` property if present
  if (images.length === 0 && root.output_image?.data) {
    images.push({
      base64Data: root.output_image.data,
      mimeType: root.output_image.mime_type || root.output_image.mimeType || "image/png",
    });
  }

  if (textBlocks.length === 0 && typeof root.output_text === "string" && root.output_text.trim()) {
    textBlocks.push(root.output_text.trim());
  }

  if (images.length === 0) {
    const note = textBlocks.join(" ").slice(0, 240);
    throw new ProviderApiError({
      code: "empty_generation",
      message: note
        ? `Gemini Interactions API returned text without an image: "${note}"`
        : "Gemini Interactions API returned no generated image block.",
      hint: "Make sure your prompt explicitly requests generating or editing an image.",
      status: 502,
    });
  }

  const joinedNotes = textBlocks.join("\n").trim() || null;
  return images.map((img) => ({
    base64Data: img.base64Data,
    mimeType: img.mimeType,
    revisedPrompt: null,
    notesText: joinedNotes,
    groundingHtml,
    groundingLinks,
    dimensions: null,
  }));
}

export async function generateWithGemini({
  modelCap,
  prompt,
  settings,
  referenceImages = [],
  routing,
  token,
}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeGeminiBaseUrl(routing.customEndpoint)
      : "https://generativelanguage.googleapis.com/v1beta";

  const effectiveScheme =
    routing.mode === "custom"
      ? routing.customAuthScheme || "auto"
      : routing.geminiAuthType === "oauth"
      ? "oauth"
      : "x-goog-api-key";
  const authHeaders = buildGeminiAuthHeaders(
    token,
    effectiveScheme,
    routing.geminiProjectId || ""
  );

  const transport = routing.geminiTransport === "interactions" ? "interactions" : "generateContent";
  const tools = Array.isArray(settings.tools) ? settings.tools : [];
  const hasWebSearch = tools.includes("web_search");
  const hasImageSearch = tools.includes("image_search");
  const hasTransparentBg = tools.includes("transparent_bg");

  const effectiveAspect =
    settings.aspectRatioEnabled && settings.aspectRatio ? settings.aspectRatio : null;
  const effectiveRes =
    settings.resolutionEnabled && modelCap.resolutions.length > 0 && settings.resolution
      ? settings.resolution
      : null;
  const effectiveThinking =
    settings.thinkingEnabled && modelCap.thinking?.supported && settings.thinkingLevel
      ? settings.thinkingLevel
      : null;

  const effectiveCount = Math.max(1, Math.min(modelCap.maxImages, Number(settings.count) || 1));

  // ─── TRANSPORT A: INTERACTIONS API (/v1beta/interactions) ──────────────
  if (transport === "interactions") {
    const endpointUrl = `${baseUrl}/interactions`;
    const headers = {
      ...authHeaders,
      "Api-Revision": "2026-05-20",
    };

    const inputBlocks = [{ type: "text", text: prompt }];
    for (const ref of referenceImages) {
      const parsed = stripDataUrlPrefix(ref.dataUrl, ref.mimeType || "image/png");
      inputBlocks.push({
        type: "image",
        mime_type: parsed.mimeType,
        data: parsed.base64,
      });
    }

    const imageFormatSpec = { type: "image" };
    if (effectiveAspect) imageFormatSpec.aspect_ratio = effectiveAspect;
    if (effectiveRes) imageFormatSpec.image_size = effectiveRes;
    if (hasTransparentBg) {
      imageFormatSpec.background = "transparent";
      imageFormatSpec.mime_type = "image/png";
    }

    const body = {
      model: modelCap.id,
      input: inputBlocks,
      response_format: [{ type: "text" }, imageFormatSpec],
    };

    // Never include max_output_tokens on Nano Banana models per official Gemini documentation
    if (effectiveThinking) {
      body.generation_config = {
        thinking_level: effectiveThinking.toLowerCase(),
      };
    }

    if (hasWebSearch || hasImageSearch) {
      const searchTypes = [];
      if (hasWebSearch) searchTypes.push("web_search");
      if (hasImageSearch) searchTypes.push("image_search");
      body.tools = [{ type: "google_search", search_types: searchTypes }];
    }

    const calls = Array.from({ length: effectiveCount }, () =>
      postGeminiJson(endpointUrl, headers, body)
    );
    const settled = await Promise.allSettled(calls);

    const images = [];
    const warnings = [];
    let firstErr = null;
    let latestRateLimits = null;

    for (const outcome of settled) {
      if (outcome.status === "rejected") {
        firstErr = firstErr || outcome.reason;
        warnings.push(outcome.reason?.message || "A parallel Gemini Interactions call failed.");
        continue;
      }
      if (outcome.value?.__rateLimits) latestRateLimits = outcome.value.__rateLimits;
      images.push(...parseInteractionsOutput(outcome.value));
    }

    if (images.length === 0) {
      throw firstErr || new ProviderApiError({ code: "empty_generation", message: "No images generated.", status: 502 });
    }

    return {
      images: images.slice(0, Math.max(images.length, effectiveCount)),
      warnings: images.length < effectiveCount ? warnings : [],
      resolvedUrl: endpointUrl,
      transport: "interactions",
      telemetry: {
        rateLimits: latestRateLimits,
        usageTokens: null,
      },
    };
  }

  // ─── TRANSPORT B: GENERATECONTENT API (/v1beta/models/{m}:generateContent) ─
  const endpointUrl = `${baseUrl}/models/${encodeURIComponent(modelCap.id)}:generateContent`;

  const parts = [{ text: prompt }];
  for (const ref of referenceImages) {
    const parsed = stripDataUrlPrefix(ref.dataUrl, ref.mimeType || "image/png");
    parts.push({
      inlineData: {
        mimeType: parsed.mimeType,
        data: parsed.base64,
      },
    });
  }

  const imageConfig = {};
  if (effectiveAspect) imageConfig.aspectRatio = effectiveAspect;
  if (effectiveRes) imageConfig.imageSize = effectiveRes;
  if (hasTransparentBg) imageConfig.background = "TRANSPARENT";

  const generationConfig = {
    responseModalities: ["TEXT", "IMAGE"],
  };
  if (Object.keys(imageConfig).length > 0) {
    generationConfig.imageConfig = imageConfig;
  }
  if (effectiveThinking) {
    generationConfig.thinkingConfig = {
      thinkingLevel: effectiveThinking.toUpperCase(),
    };
  }

  const body = {
    contents: [{ parts }],
    generationConfig,
  };

  if (hasWebSearch || hasImageSearch) {
    if (hasImageSearch) {
      const searchTypes = {};
      if (hasWebSearch) searchTypes.webSearch = {};
      searchTypes.imageSearch = {};
      body.tools = [{ google_search: { searchTypes } }];
    } else {
      body.tools = [{ google_search: {} }];
    }
  }

  const calls = Array.from({ length: effectiveCount }, () =>
    postGeminiJson(endpointUrl, authHeaders, body)
  );
  const settled = await Promise.allSettled(calls);

  const images = [];
  const warnings = [];
  let firstErr = null;
  let latestRateLimits = null;
  let totalUsageTokens = 0;

  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      firstErr = firstErr || outcome.reason;
      warnings.push(outcome.reason?.message || "A parallel Gemini generateContent call failed.");
      continue;
    }
    if (outcome.value?.__rateLimits) latestRateLimits = outcome.value.__rateLimits;
    const totalTok = Number(outcome.value?.usageMetadata?.totalTokenCount) || 0;
    totalUsageTokens += totalTok;
    images.push(...parseGenerateContentOutput(outcome.value));
  }

  if (images.length === 0) {
    throw firstErr || new ProviderApiError({ code: "empty_generation", message: "No images generated.", status: 502 });
  }

  return {
    images,
    warnings: images.length < effectiveCount ? warnings : [],
    resolvedUrl: endpointUrl,
    transport: "generateContent",
    telemetry: {
      rateLimits: latestRateLimits,
      usageTokens: totalUsageTokens || null,
    },
  };
}

/**
 * Probes Gemini API key or Google OAuth 2.0 Bearer credential against `GET {base}/models`,
 * verifying active access, counting accessible generative/image models, and reading any
 * `x-ratelimit-*` headers emitted by the surface.
 */
export async function probeGeminiQuota({
  token = "",
  projectId = "",
  routing = {},
} = {}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeGeminiBaseUrl(routing.customEndpoint)
      : "https://generativelanguage.googleapis.com/v1beta";

  const cleanToken = (token || "").trim();
  const effectiveScheme =
    routing.mode === "custom"
      ? routing.customAuthScheme || "auto"
      : routing.geminiAuthType === "oauth"
      ? "oauth"
      : "x-goog-api-key";
  const oauthMode = isGoogleOAuthToken(cleanToken, effectiveScheme);

  const result = {
    provider: "gemini",
    connected: false,
    authVerified: false,
    authMethod: oauthMode ? "oauth-bearer" : "api-key",
    availableModelsCount: null,
    rateLimits: null,
    quotaNote: null,
    checkedAt: new Date().toISOString(),
  };

  if (!cleanToken) {
    result.quotaNote =
      "No Gemini API key or Google OAuth token supplied. Claim monthly Google AI Pro ($10) / Ultra ($40–$100) credits in Google AI Studio and enter your key or OAuth token.";
    return result;
  }

  try {
    const headers = buildGeminiAuthHeaders(cleanToken, effectiveScheme, projectId);
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12_000),
    });
    result.rateLimits = extractGeminiRateHeaders(res.headers);
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const models = Array.isArray(json?.models) ? json.models : [];
      result.connected = true;
      result.authVerified = true;
      result.availableModelsCount = models.length;
      result.quotaNote =
        "Gemini API does not expose Cloud Billing dollar balances via REST; tracking Studio cycle usage + live rate-limit headers.";
    } else if (res.status === 429) {
      result.connected = true;
      result.quotaNote = "Gemini endpoint is currently rate-limited or out of quota (HTTP 429).";
    } else {
      result.quotaNote = `Gemini credential check returned HTTP ${res.status}.`;
    }
  } catch (err) {
    result.quotaNote = `Unable to reach ${baseUrl}/models (${err?.message || "network error"}).`;
  }

  return result;
}
