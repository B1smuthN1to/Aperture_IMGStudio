/**
 * Unified Multi-Provider LLM Client (Prompt Composer & Connection Tester)
 *
 * Dispatches chat/completion requests across all 10 LLM presets and custom
 * protocols while honoring each preset's conditional endpoint routing toggles:
 *   - OpenAI / xAI: Chat Completions (`/chat/completions`) OR Responses API (`/responses`)
 *   - Claude: Anthropic Messages (`/messages`) + Prompt Caching OR OpenAI-compat proxy
 *   - Gemini: Native `:generateContent` + JSON MIME OR OpenAI-compat (`/openai/chat/completions`)
 *   - OpenRouter: Attribution headers + provider fallback routing
 *   - DeepSeek: `/beta` path toggle + `<think>` tag stripping
 *   - Groq / Mistral: JSON mode, Mistral `safe_prompt`, `<think>` stripping
 *   - Ollama: Native `/api/chat` OR OpenAI-compat `/v1/chat/completions`
 *   - Custom: Explicit `customProtocol` + `authScheme` dropdowns
 */

import { getLlmProviderPreset } from "../../shared/models.js";
import { ProviderApiError } from "./openai.js";

const DEFAULT_TIMEOUT_MS = 45_000;

export function resolveEffectiveLlmProtocol(conn = {}) {
  const preset = conn.providerPreset || "custom";
  const opts = conn.routingOptions || {};

  if (preset === "custom") {
    return conn.customProtocol || "openai-chat";
  }
  if (preset === "openai" || preset === "xai") {
    return opts.useResponsesApi ? "openai-responses" : "openai-chat";
  }
  if (preset === "claude") {
    return opts.useOpenAiCompat ? "openai-chat" : "anthropic-messages";
  }
  if (preset === "gemini") {
    return opts.useOpenAiCompat ? "openai-chat" : "gemini-native";
  }
  if (preset === "ollama") {
    return opts.useNativeOllamaChat === false ? "openai-chat" : "ollama-native";
  }
  return "openai-chat";
}

function normalizeBase(urlStr, fallback) {
  return String(urlStr || fallback || "")
    .trim()
    .replace(/\/+$/, "");
}

function buildAuthHeaders(conn, protocol) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const key = String(conn.apiKey || "").trim();
  const scheme = conn.authScheme || "auto";

  if (key && scheme !== "none") {
    const resolvedScheme =
      scheme === "auto"
        ? protocol === "anthropic-messages"
          ? "x-api-key"
          : protocol === "gemini-native"
          ? key.startsWith("ya29.")
            ? "bearer"
            : "x-goog-api-key"
          : "bearer"
        : scheme;

    if (resolvedScheme === "x-api-key") {
      headers["x-api-key"] = key;
    } else if (resolvedScheme === "x-goog-api-key") {
      headers["x-goog-api-key"] = key;
    } else {
      headers.Authorization = key.startsWith("Bearer ") ? key : `Bearer ${key}`;
    }
  }

  if (protocol === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
  }
  if (
    conn.providerPreset === "openrouter" &&
    conn.routingOptions?.includeAttributionHeaders !== false
  ) {
    headers["HTTP-Referer"] = "https://aperture-imgstudio.local";
    headers["X-Title"] = "Aperture AI Image Studio";
  }

  return headers;
}

const THINK_TAG_RE = new RegExp("\\x3cthink\\x3e[\\s\\S]*?\\x3c/think\\x3e", "gi");

export function stripThinkBlocks(text = "") {
  return String(text || "").replace(THINK_TAG_RE, "").trim();
}

function extractTextFromResponsesApi(json) {
  if (typeof json?.output_text === "string" && json.output_text.trim()) {
    return json.output_text;
  }
  if (Array.isArray(json?.output)) {
    const parts = [];
    for (const item of json.output) {
      if (typeof item?.text === "string") parts.push(item.text);
      if (Array.isArray(item?.content)) {
        for (const c of item.content) {
          if (typeof c?.text === "string") parts.push(c.text);
        }
      }
    }
    return parts.join("\n").trim();
  }
  return "";
}

async function doJsonPost(url, headers, body, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const elapsedMs = Math.round(performance.now() - startedAt);
    const raw = await res.text();
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg =
        json?.error?.message ||
        json?.message ||
        (typeof json?.error === "string" ? json.error : "") ||
        `LLM endpoint returned HTTP ${res.status}.`;
      throw new ProviderApiError({
        code: res.status === 401 || res.status === 403 ? "auth_error" : `http_${res.status}`,
        message: msg,
        hint: `Resolved URL: ${url}`,
        status: res.status >= 400 && res.status < 600 ? res.status : 502,
      });
    }
    return { json, elapsedMs, resolvedUrl: url };
  } catch (err) {
    if (err instanceof ProviderApiError) throw err;
    if (err?.name === "AbortError") {
      throw new ProviderApiError({
        code: "timeout",
        message: `LLM request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        hint: `Resolved URL: ${url}`,
        status: 504,
      });
    }
    throw new ProviderApiError({
      code: "network_error",
      message: `Could not reach LLM endpoint: ${err?.message || err}`,
      hint: `Resolved URL: ${url}`,
      status: 502,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Execute a single LLM completion call using a resolved connection object.
 */
export async function callLlmCompletion(
  conn,
  {
    systemPrompt = "",
    userPrompt = "",
    modelOverride = "",
    temperature = undefined,
    maxTokens = undefined,
    jsonMode = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}
) {
  const preset = getLlmProviderPreset(conn.providerPreset);
  const protocol = resolveEffectiveLlmProtocol(conn);
  const opts = conn.routingOptions || {};
  const model = String(modelOverride || conn.selectedModel || preset.defaultModel || "").trim();

  if (!model) {
    throw new ProviderApiError({
      code: "validation_error",
      message: "No LLM model ID is selected for this connection.",
      hint: "Poll models or type a manual model ID in Settings → LLM Composer.",
      status: 400,
    });
  }

  let base = normalizeBase(conn.baseUrl, preset.defaultBaseUrl);
  if (!base) {
    throw new ProviderApiError({
      code: "validation_error",
      message: "LLM Endpoint Base URL is missing.",
      status: 400,
    });
  }

  if (conn.providerPreset === "deepseek" && opts.useBetaPath && !/\/beta$/i.test(base)) {
    base = base.replace(/\/v1$/i, "") + "/beta";
  }

  const effTemp = Number.isFinite(Number(temperature))
    ? Number(temperature)
    : Number.isFinite(Number(conn.temperature))
    ? Number(conn.temperature)
    : 0.4;
  const effMaxTokens = Number.isFinite(Number(maxTokens))
    ? Math.round(Number(maxTokens))
    : Number.isFinite(Number(conn.maxTokens))
    ? Math.round(Number(conn.maxTokens))
    : 2048;

  const headers = buildAuthHeaders(conn, protocol);
  let text = "";
  let usage = null;
  let resultMeta = null;

  if (protocol === "anthropic-messages") {
    const url = base.endsWith("/messages")
      ? base
      : /\/v\d+$/i.test(base)
      ? `${base}/messages`
      : `${base}/v1/messages`;

    const body = {
      model,
      max_tokens: effMaxTokens,
      temperature: effTemp,
      messages: [{ role: "user", content: userPrompt }],
    };
    if (systemPrompt) {
      body.system = opts.enablePromptCache
        ? [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }]
        : systemPrompt;
    }

    const res = await doJsonPost(url, headers, body, timeoutMs);
    resultMeta = res;
    text = Array.isArray(res.json?.content)
      ? res.json.content
          .filter((b) => b?.type === "text" && typeof b.text === "string")
          .map((b) => b.text)
          .join("\n")
      : "";
    usage = res.json?.usage || null;
  } else if (protocol === "gemini-native") {
    const modelPath = model.startsWith("models/") ? model : `models/${model}`;
    const apiBase = /\/v1(beta|alpha)?$/i.test(base) ? base : `${base}/v1beta`;
    const url = `${apiBase}/${modelPath}:generateContent`;

    const generationConfig = {
      temperature: effTemp,
      maxOutputTokens: effMaxTokens,
    };
    if (jsonMode && opts.preferJsonMime !== false) {
      generationConfig.responseMimeType = "application/json";
    }

    const body = {
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig,
    };
    if (systemPrompt) {
      body.systemInstruction = { parts: [{ text: systemPrompt }] };
    }

    const res = await doJsonPost(url, headers, body, timeoutMs);
    resultMeta = res;
    const parts = res.json?.candidates?.[0]?.content?.parts || [];
    text = parts
      .filter((p) => typeof p?.text === "string")
      .map((p) => p.text)
      .join("\n");
    usage = res.json?.usageMetadata || null;
  } else if (protocol === "ollama-native") {
    const rootBase = base.replace(/\/v1$/i, "").replace(/\/api$/i, "");
    const url = `${rootBase}/api/chat`;
    const messages = [];
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push({ role: "user", content: userPrompt });

    const body = {
      model,
      stream: false,
      messages,
      options: {
        temperature: effTemp,
        num_predict: effMaxTokens,
      },
    };
    if (jsonMode) body.format = "json";

    const res = await doJsonPost(url, headers, body, timeoutMs);
    resultMeta = res;
    text = res.json?.message?.content || "";
    usage = {
      prompt_tokens: res.json?.prompt_eval_count ?? null,
      completion_tokens: res.json?.eval_count ?? null,
    };
  } else if (protocol === "openai-responses") {
    const url = base.endsWith("/responses") ? base : `${base}/responses`;
    const body = {
      model,
      input: userPrompt,
      max_output_tokens: effMaxTokens,
      temperature: effTemp,
    };
    if (systemPrompt) body.instructions = systemPrompt;
    if (jsonMode && opts.preferJsonObject !== false) {
      body.text = { format: { type: "json_object" } };
    }

    const res = await doJsonPost(url, headers, body, timeoutMs);
    resultMeta = res;
    text = extractTextFromResponsesApi(res.json);
    usage = res.json?.usage || null;
  } else {
    // OpenAI Chat Completions (OpenAI, Gemini OpenAI-compat, Claude proxy, OpenRouter, DeepSeek, xAI, Groq, Mistral, Ollama compat, Custom)
    let chatBase = base;
    if (conn.providerPreset === "gemini" && !/\/openai$/i.test(chatBase)) {
      chatBase = `${chatBase}/openai`;
    }
    const url = chatBase.endsWith("/chat/completions")
      ? chatBase
      : `${chatBase}/chat/completions`;

    const messages = [];
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push({ role: "user", content: userPrompt });

    const body = {
      model,
      messages,
      temperature: effTemp,
      max_tokens: effMaxTokens,
    };
    if (jsonMode && opts.preferJsonObject !== false) {
      body.response_format = { type: "json_object" };
    }
    if (conn.providerPreset === "mistral" && opts.safePrompt) {
      body.safe_prompt = true;
    }
    if (conn.providerPreset === "openrouter" && opts.allowFallbacks === false) {
      body.provider = { allow_fallbacks: false };
    }

    const res = await doJsonPost(url, headers, body, timeoutMs);
    resultMeta = res;
    const choiceContent = res.json?.choices?.[0]?.message?.content;
    if (Array.isArray(choiceContent)) {
      text = choiceContent
        .map((c) => (typeof c === "string" ? c : c?.text || ""))
        .join("\n");
    } else {
      text = String(choiceContent || "");
    }
    usage = res.json?.usage || null;
  }

  if (opts.stripReasoningTags !== false) {
    text = stripThinkBlocks(text);
  }

  return {
    text: text.trim(),
    model,
    protocol,
    resolvedUrl: resultMeta?.resolvedUrl || base,
    elapsedMs: resultMeta?.elapsedMs ?? 0,
    usage,
  };
}

/**
 * Lightweight live test of an LLM connection (sends a minimal 1-line handshake).
 */
export async function testLlmConnection(conn) {
  const res = await callLlmCompletion(conn, {
    systemPrompt: "You are a connectivity check endpoint. Reply with exactly: OK",
    userPrompt: "Respond with OK.",
    maxTokens: 32,
    temperature: 0,
    jsonMode: false,
    timeoutMs: 15_000,
  });
  return {
    ok: true,
    replyPreview: res.text.slice(0, 80) || "OK",
    model: res.model,
    protocol: res.protocol,
    resolvedUrl: res.resolvedUrl,
    elapsedMs: res.elapsedMs,
  };
}
