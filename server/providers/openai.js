import { resolveOpenAiSizeAndQuality } from "../../shared/models.js";

export class ProviderApiError extends Error {
  constructor({ code, message, hint = null, status = 500 }) {
    super(message);
    this.name = "ProviderApiError";
    this.code = code;
    this.hint = hint;
    this.status = status;
  }
}

function normalizeOpenAiBaseUrl(rawUrl) {
  let base = (rawUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  // If user pasted full endpoint path like .../v1/images/generations, strip trailing endpoint suffix
  base = base
    .replace(/\/images\/(generations|edits)$/i, "")
    .replace(/\/responses$/i, "");
  return base;
}

function buildAuthHeaders(token, authScheme = "auto") {
  const headers = {};
  if (authScheme === "x-goog-api-key") {
    headers["x-goog-api-key"] = token;
  } else {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

function parseDataUrl(dataUrl, fallbackMime = "image/png") {
  if (!dataUrl || typeof dataUrl !== "string") {
    throw new ProviderApiError({
      code: "validation_error",
      message: "Reference image is missing base64 data.",
      status: 400,
    });
  }
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1].toLowerCase(), base64: match[2].trim(), dataUrl };
  }
  const cleanB64 = dataUrl.trim();
  return {
    mimeType: fallbackMime,
    base64: cleanB64,
    dataUrl: `data:${fallbackMime};base64,${cleanB64}`,
  };
}

function parseOpenAiError(status, payload, rawText) {
  const errObj = payload?.error || {};
  const code = errObj.code || errObj.type || "upstream_error";
  const msg =
    errObj.message ||
    (typeof rawText === "string" && rawText.slice(0, 300)) ||
    `OpenAI endpoint returned HTTP ${status}`;

  if (code === "moderation_blocked" || errObj.type === "image_generation_user_error") {
    const details = errObj.moderation_details || {};
    const categories = Array.isArray(details.categories) ? details.categories : [];
    const stage = details.moderation_stage;
    let hint =
      "This request was blocked by OpenAI safety moderation. Modify the prompt or reference image before retrying.";
    if (categories.includes("harassment")) {
      hint = "Remove targeting or abusive phrasing and focus on neutral visual descriptions.";
    } else if (stage === "input") {
      hint = "Safety check triggered on prompt or input reference image; revise inputs and retry.";
    } else if (stage === "output") {
      hint = "Generated output triggered downstream safety check; rephrase the visual prompt and retry.";
    }
    return new ProviderApiError({
      code: "moderation_blocked",
      message: msg,
      hint,
      status: status || 400,
    });
  }

  if (status === 401 || status === 403) {
    return new ProviderApiError({
      code: "auth_error",
      message: msg,
      hint: "Verify your OpenAI API token (or organization verification for GPT-Image models) in Settings.",
      status,
    });
  }

  if (status === 429) {
    if (code === "credit_balance_exhausted" || /credit_balance_exhausted/i.test(msg)) {
      return new ProviderApiError({
        code: "rate_limited",
        message: msg,
        hint: "Your monthly ChatGPT subscription API credit grant (or prepaid balance) is exhausted. Add credits or wait for your subscription cycle renewal in OpenAI Billing.",
        status: 429,
      });
    }
    return new ProviderApiError({
      code: "rate_limited",
      message: msg,
      hint: "Rate limit or billing quota reached on the configured OpenAI endpoint.",
      status,
    });
  }

  return new ProviderApiError({
    code: "upstream_error",
    message: msg,
    hint: "Check model availability and custom endpoint compatibility in Settings.",
    status: status || 502,
  });
}

function extractOpenAiRateHeaders(headers) {
  if (!headers || typeof headers.get !== "function") return null;
  const limitReq = headers.get("x-ratelimit-limit-requests");
  const remReq = headers.get("x-ratelimit-remaining-requests");
  const resetReq = headers.get("x-ratelimit-reset-requests");
  const limitTok = headers.get("x-ratelimit-limit-tokens");
  const remTok = headers.get("x-ratelimit-remaining-tokens");
  if (!limitReq && !remReq && !limitTok && !remTok) return null;
  return {
    limitRequests: limitReq !== null ? Number(limitReq) : null,
    remainingRequests: remReq !== null ? Number(remReq) : null,
    resetRequests: resetReq || null,
    limitTokens: limitTok !== null ? Number(limitTok) : null,
    remainingTokens: remTok !== null ? Number(remTok) : null,
    capturedAt: new Date().toISOString(),
  };
}

function extractOpenAiUsagePayload(payload) {
  const u = payload?.usage;
  if (!u || typeof u !== "object") return null;
  return {
    inputTokens: Number(u.input_tokens) || 0,
    outputTokens: Number(u.output_tokens) || 0,
    totalTokens: Number(u.total_tokens) || 0,
  };
}

async function postJsonOrThrow(url, headers, body, timeoutMs = 240_000) {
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
    const rateLimits = extractOpenAiRateHeaders(res.headers);
    const rawText = await res.text();
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = null;
    }
    if (!res.ok) {
      throw parseOpenAiError(res.status, payload, rawText);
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
        message: "OpenAI image generation request timed out after 240 seconds.",
        hint: "High-complexity or 4K generations can take up to 2–3 minutes; try lower complexity or resolution.",
        status: 504,
      });
    }
    throw new ProviderApiError({
      code: "network_error",
      message: `Failed to reach OpenAI endpoint (${url}): ${err.message}`,
      hint: "Check your network connection or Custom Endpoint URL in Settings.",
      status: 502,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUrlAsBase64(imageUrl) {
  const res = await fetch(imageUrl);
  if (!res.ok) {
    throw new ProviderApiError({
      code: "upstream_error",
      message: `Failed to download image URL returned by endpoint (HTTP ${res.status}).`,
      status: 502,
    });
  }
  const mime = res.headers.get("content-type") || "image/png";
  const buf = Buffer.from(await res.arrayBuffer());
  return { base64Data: buf.toString("base64"), mimeType: mime };
}

/**
 * Fallback multipart/form-data request for /images/edits in case a custom OpenAI-compatible
 * gateway only accepts legacy multipart uploads rather than JSON `images: [{ image_url }]`.
 */
async function postMultipartEdits(url, authHeaders, fields, referenceImages) {
  const form = new FormData();
  for (const [key, val] of Object.entries(fields)) {
    if (val !== undefined && val !== null) {
      form.append(key, String(val));
    }
  }
  referenceImages.forEach((img, index) => {
    const parsed = parseDataUrl(img.dataUrl, img.mimeType || "image/png");
    const bytes = Buffer.from(parsed.base64, "base64");
    const ext = parsed.mimeType.split("/")[1] || "png";
    const blob = new Blob([bytes], { type: parsed.mimeType });
    form.append("image[]", blob, img.name || `reference-${index + 1}.${ext}`);
  });

  const res = await fetch(url, {
    method: "POST",
    headers: authHeaders,
    body: form,
  });
  const rawText = await res.text();
  let payload = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw parseOpenAiError(res.status, payload, rawText);
  }
  return payload;
}

export async function generateWithOpenAi({
  modelCap,
  prompt,
  settings,
  referenceImages = [],
  routing,
  token,
}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeOpenAiBaseUrl(routing.customEndpoint)
      : "https://api.openai.com/v1";

  const authHeaders = buildAuthHeaders(
    token,
    routing.mode === "custom" ? routing.customAuthScheme || "auto" : "bearer"
  );

  const tools = Array.isArray(settings.tools) ? settings.tools : [];
  const hasWebSearch = tools.includes("web_search");
  const hasTransparentBg = tools.includes("transparent_bg");
  const hasSvgOutput = tools.includes("svg_vector");

  const effectiveAspect = settings.aspectRatioEnabled ? settings.aspectRatio : null;
  const effectiveRes = settings.resolutionEnabled ? settings.resolution : null;
  const { size, quality } = resolveOpenAiSizeAndQuality(modelCap, effectiveAspect, effectiveRes);

  const outputFormat = hasSvgOutput ? "svg" : "png";
  const outputMimeType = hasSvgOutput ? "image/svg+xml" : "image/png";

  const effectiveCount = hasSvgOutput
    ? 1
    : Math.max(1, Math.min(modelCap.maxImages, Number(settings.count) || 1));

  const useResponsesApi =
    (routing.openaiTransport === "responses" || hasWebSearch) && modelCap.id !== "dall-e-3";

  // ─── ROUTE 1: RESPONSES API (/v1/responses) ────────────────────────────
  if (useResponsesApi) {
    const endpointUrl = `${baseUrl}/responses`;
    const orchestratorModel = routing.responsesOrchestratorModel || "gpt-5.5";

    const contentBlocks = [{ type: "input_text", text: prompt }];
    for (const ref of referenceImages) {
      const parsed = parseDataUrl(ref.dataUrl, ref.mimeType || "image/png");
      contentBlocks.push({
        type: "input_image",
        image_url: parsed.dataUrl,
        detail: "auto",
      });
    }

    const imageGenTool = {
      type: "image_generation",
      model: modelCap.id,
      output_format: outputFormat,
    };
    if (size && size !== "auto") imageGenTool.size = size;
    if (quality && quality !== "auto") imageGenTool.quality = quality;
    if (hasTransparentBg && !hasSvgOutput) imageGenTool.background = "transparent";

    const responsesTools = [imageGenTool];
    if (hasWebSearch) {
      responsesTools.push({ type: "web_search" });
    }

    const reqBody = {
      model: orchestratorModel,
      input: [{ role: "user", content: contentBlocks }],
      tools: responsesTools,
    };

    if (!hasWebSearch) {
      reqBody.tool_choice = { type: "image_generation" };
    }
    if (settings.thinkingEnabled && modelCap.thinking?.supported && settings.thinkingLevel) {
      reqBody.reasoning = { effort: settings.thinkingLevel };
    }

    const calls = Array.from({ length: effectiveCount }, () =>
      postJsonOrThrow(endpointUrl, authHeaders, reqBody)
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
        warnings.push(outcome.reason?.message || "A parallel Responses API call failed.");
        continue;
      }
      const resp = outcome.value;
      if (resp?.__rateLimits) latestRateLimits = resp.__rateLimits;
      const usage = extractOpenAiUsagePayload(resp);
      if (usage) totalUsageTokens += usage.totalTokens;
      const outputs = Array.isArray(resp?.output) ? resp.output : [];
      const imgCalls = outputs.filter((o) => o.type === "image_generation_call" && o.result);
      const msgTexts = outputs
        .filter((o) => o.type === "message" && Array.isArray(o.content))
        .flatMap((o) => o.content)
        .filter((c) => c.type === "output_text" && c.text)
        .map((c) => c.text)
        .join("\n")
        .trim();

      for (const call of imgCalls) {
        images.push({
          base64Data: call.result,
          mimeType: outputMimeType,
          revisedPrompt: call.revised_prompt || null,
          notesText: msgTexts || resp?.output_text || null,
          dimensions: size !== "auto" ? size : null,
        });
      }
    }

    if (images.length === 0) {
      throw (
        firstErr ||
        new ProviderApiError({
          code: "empty_generation",
          message: "Responses API completed without emitting an image_generation_call output.",
          hint: "Include explicit visual verbs like 'Generate an image of...' when using Responses tool mode.",
          status: 502,
        })
      );
    }

    return {
      images,
      warnings: images.length < effectiveCount ? warnings : [],
      resolvedUrl: endpointUrl,
      transport: "responses",
      telemetry: {
        rateLimits: latestRateLimits,
        usageTokens: totalUsageTokens || null,
      },
    };
  }

  // ─── ROUTE 2: IMAGE EDITS API (/v1/images/edits) ───────────────────────
  if (referenceImages.length > 0) {
    if (modelCap.maxReferenceImages === 0) {
      throw new ProviderApiError({
        code: "validation_error",
        message: `${modelCap.name} does not support reference image editing.`,
        hint: "Remove reference images or switch to a GPT-Image 2.6 / 2.5 / 1.5 or Gemini Nano Banana model.",
        status: 400,
      });
    }

    const endpointUrl = `${baseUrl}/images/edits`;
    const commonFields = {
      model: modelCap.id,
      prompt,
      n: effectiveCount,
      output_format: outputFormat,
    };
    if (size && size !== "auto") commonFields.size = size;
    if (quality && quality !== "auto") commonFields.quality = quality;
    if (hasTransparentBg && !hasSvgOutput) commonFields.background = "transparent";
    if (settings.thinkingEnabled && modelCap.thinking?.supported && settings.thinkingLevel) {
      commonFields.complexity = settings.thinkingLevel;
    }

    const jsonBody = {
      ...commonFields,
      images: referenceImages.map((ref) => {
        const parsed = parseDataUrl(ref.dataUrl, ref.mimeType || "image/png");
        return { image_url: parsed.dataUrl };
      }),
    };

    let payload;
    try {
      payload = await postJsonOrThrow(endpointUrl, authHeaders, jsonBody);
    } catch (err) {
      // Fallback to multipart/form-data if a custom proxy rejects JSON on /images/edits with 415
      if (err instanceof ProviderApiError && err.status === 415) {
        payload = await postMultipartEdits(endpointUrl, authHeaders, commonFields, referenceImages);
      } else {
        throw err;
      }
    }

    const images = await extractImagesFromImagesApiResponse(payload, outputMimeType, size);
    return {
      images,
      warnings: [],
      resolvedUrl: endpointUrl,
      transport: "images/edits",
      telemetry: {
        rateLimits: payload?.__rateLimits || null,
        usageTokens: extractOpenAiUsagePayload(payload)?.totalTokens || null,
      },
    };
  }

  // ─── ROUTE 3: IMAGE GENERATIONS API (/v1/images/generations) ───────────
  const endpointUrl = `${baseUrl}/images/generations`;
  const isDalle3 = modelCap.id === "dall-e-3";

  const body = {
    model: modelCap.id,
    prompt,
    n: effectiveCount,
  };

  if (isDalle3) {
    body.size = size || "1024x1024";
    body.quality = quality || "hd";
    body.response_format = "b64_json";
  } else {
    body.output_format = outputFormat;
    if (size && size !== "auto") body.size = size;
    if (quality && quality !== "auto") body.quality = quality;
    if (hasTransparentBg && !hasSvgOutput) body.background = "transparent";
    if (settings.thinkingEnabled && modelCap.thinking?.supported && settings.thinkingLevel) {
      body.complexity = settings.thinkingLevel;
    }
  }

  const payload = await postJsonOrThrow(endpointUrl, authHeaders, body);
  const images = await extractImagesFromImagesApiResponse(payload, outputMimeType, size);

  return {
    images,
    warnings: [],
    resolvedUrl: endpointUrl,
    transport: "images/generations",
    telemetry: {
      rateLimits: payload?.__rateLimits || null,
      usageTokens: extractOpenAiUsagePayload(payload)?.totalTokens || null,
    },
  };
}

async function extractImagesFromImagesApiResponse(payload, defaultMimeType, requestedSize) {
  const dataArr = Array.isArray(payload?.data) ? payload.data : [];
  const images = [];

  for (const item of dataArr) {
    if (item.b64_json) {
      images.push({
        base64Data: item.b64_json,
        mimeType: defaultMimeType,
        revisedPrompt: item.revised_prompt || null,
        notesText: null,
        dimensions: requestedSize && requestedSize !== "auto" ? requestedSize : null,
      });
    } else if (item.url) {
      const downloaded = await fetchUrlAsBase64(item.url);
      images.push({
        base64Data: downloaded.base64Data,
        mimeType: downloaded.mimeType || defaultMimeType,
        revisedPrompt: item.revised_prompt || null,
        notesText: null,
        dimensions: requestedSize && requestedSize !== "auto" ? requestedSize : null,
      });
    }
  }

  if (images.length === 0) {
    throw new ProviderApiError({
      code: "empty_generation",
      message: "OpenAI Images endpoint returned 200 OK without image data.",
      status: 502,
    });
  }

  return images;
}

/**
 * Probes OpenAI credential connectivity, rate-limit headers, and (when an
 * `sk-admin-...` Admin API key is supplied) billing-cycle image usage & USD spend
 * via `/v1/organization/usage/images` and `/v1/organization/costs`.
 */
export async function probeOpenAiQuota({
  token = "",
  adminToken = "",
  routing = {},
  now = new Date(),
} = {}) {
  const baseUrl =
    routing.mode === "custom" && routing.customEndpoint
      ? normalizeOpenAiBaseUrl(routing.customEndpoint)
      : "https://api.openai.com/v1";

  const authScheme =
    routing.mode === "custom" ? routing.customAuthScheme || "auto" : "bearer";

  const result = {
    provider: "openai",
    connected: false,
    authVerified: false,
    orgUsageVerified: false,
    orgUsageNote: null,
    monthImagesUsed: null,
    monthRequestsUsed: null,
    monthSpendUsd: null,
    rateLimits: null,
    checkedAt: new Date().toISOString(),
  };

  const primaryKey = (token || adminToken || "").trim();
  if (primaryKey) {
    try {
      const res = await fetch(`${baseUrl}/models`, {
        method: "GET",
        headers: buildAuthHeaders(primaryKey, authScheme),
        signal: AbortSignal.timeout(12_000),
      });
      result.rateLimits = extractOpenAiRateHeaders(res.headers);
      if (res.ok) {
        result.connected = true;
        result.authVerified = true;
      } else {
        result.orgUsageNote = `OpenAI key check returned HTTP ${res.status}.`;
      }
    } catch (err) {
      result.orgUsageNote = `Unable to reach ${baseUrl}/models (${err?.message || "network error"}).`;
    }
  }

  const effectiveAdminKey = (adminToken || "").trim();
  if (!effectiveAdminKey) {
    if (!result.orgUsageNote) {
      result.orgUsageNote =
        "Enter an OpenAI Admin Key (sk-admin-…) to query live organization billing-cycle image counts & USD credit spend, or use the Studio Monthly Quota tracker.";
    }
    return result;
  }

  const startOfMonthUnix = Math.floor(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0) / 1000
  );
  const adminHeaders = buildAuthHeaders(effectiveAdminKey, "bearer");

  try {
    const [imgRes, costRes] = await Promise.all([
      fetch(
        `${baseUrl}/organization/usage/images?start_time=${startOfMonthUnix}&bucket_width=1d&limit=31`,
        {
          method: "GET",
          headers: adminHeaders,
          signal: AbortSignal.timeout(15_000),
        }
      ),
      fetch(
        `${baseUrl}/organization/costs?start_time=${startOfMonthUnix}&bucket_width=1d&limit=31`,
        {
          method: "GET",
          headers: adminHeaders,
          signal: AbortSignal.timeout(15_000),
        }
      ),
    ]);

    if (imgRes.ok) {
      const imgJson = await imgRes.json();
      let imagesCount = 0;
      let reqCount = 0;
      for (const bucket of Array.isArray(imgJson?.data) ? imgJson.data : []) {
        for (const row of Array.isArray(bucket?.results) ? bucket.results : []) {
          imagesCount += Number(row.images) || 0;
          reqCount += Number(row.num_model_requests) || 0;
        }
      }
      result.monthImagesUsed = imagesCount;
      result.monthRequestsUsed = reqCount;
      result.orgUsageVerified = true;
      result.connected = true;
    } else if (imgRes.status === 401 || imgRes.status === 403) {
      result.orgUsageNote =
        "Admin Usage API rejected key (requires an Organization Admin key starting with sk-admin-…).";
    }

    if (costRes.ok) {
      const costJson = await costRes.json();
      let usdTotal = 0;
      for (const bucket of Array.isArray(costJson?.data) ? costJson.data : []) {
        for (const row of Array.isArray(bucket?.results) ? bucket.results : []) {
          const val = Number(row?.amount?.value ?? row?.amount ?? 0);
          if (!Number.isNaN(val)) usdTotal += val;
        }
      }
      result.monthSpendUsd = Math.round(usdTotal * 10000) / 10000;
      result.orgUsageVerified = true;
      result.connected = true;
    }

    if (result.orgUsageVerified) {
      result.orgUsageNote =
        "Verified live from OpenAI Organization Usage & Costs API for the current UTC month.";
    }
  } catch (err) {
    result.orgUsageNote = `OpenAI Organization Usage probe failed: ${err?.message || "network error"}`;
  }

  return result;
}
