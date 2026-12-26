/**
 * AI Image Studio — REST API Client & Session Archive Downloader
 */

export class ApiError extends Error {
  constructor({
    code = "unknown_error",
    message = "Request failed.",
    hint = "",
    status = 0,
  } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.hint = hint;
    this.status = status;
  }
}

async function parseErrorResponse(response) {
  const status = response.status;
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    try {
      const data = await response.json();
      if (data && typeof data.error === "object" && data.error !== null) {
        return new ApiError({
          code: data.error.code || `http_${status}`,
          message:
            data.error.message ||
            `Server returned HTTP ${status}.`,
          hint: data.error.hint || "",
          status: data.error.status || status,
        });
      }
      if (data && typeof data.message === "string") {
        return new ApiError({
          code: data.code || `http_${status}`,
          message: data.message,
          hint: data.hint || "",
          status,
        });
      }
    } catch {
      // Fall through to plain-text handling
    }
  }

  let fallbackText = "";
  try {
    fallbackText = (await response.text()).trim();
  } catch {
    fallbackText = "";
  }

  return new ApiError({
    code: `http_${status}`,
    message:
      fallbackText && fallbackText.length < 280
        ? fallbackText
        : `Request failed with HTTP ${status} (${response.statusText || "Error"}).`,
    hint:
      status >= 500
        ? "Verify that the studio backend server and upstream endpoint are reachable."
        : "",
    status,
  });
}

async function requestJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      ...options,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new ApiError({
        code: "request_aborted",
        message: "Request was cancelled.",
        status: 0,
      });
    }
    throw new ApiError({
      code: "network_error",
      message: "Unable to reach the AI Image Studio server.",
      hint: "Check your local connection and confirm the studio server is running.",
      status: 0,
    });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  try {
    return await response.json();
  } catch {
    throw new ApiError({
      code: "invalid_response",
      message: "Received malformed JSON response from the studio server.",
      status: response.status,
    });
  }
}

export async function fetchHealth() {
  return requestJson("/api/health", { method: "GET" });
}

export async function fetchStats() {
  return requestJson("/api/stats", { method: "GET" });
}

export async function probeQuota(payload = {}) {
  return requestJson("/api/quota", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchSavedEndpoints() {
  return requestJson("/api/endpoints", { method: "GET" });
}

export async function saveVaultEndpoint(payload = {}) {
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  const url = id ? `/api/endpoints/${encodeURIComponent(id)}` : "/api/endpoints";
  return requestJson(url, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteVaultEndpoint(id) {
  if (!id) {
    throw new ApiError({
      code: "validation_error",
      message: "Missing saved endpoint ID.",
      status: 400,
    });
  }
  return requestJson(`/api/endpoints/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function runNovelAiDirectorTool(payload = {}) {
  return requestJson("/api/novelai/augment", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function runNovelAiUpscale(payload = {}) {
  return requestJson("/api/novelai/upscale", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchModels() {
  return requestJson("/api/models", { method: "GET" });
}

export async function fetchHistory({ sessionId = "", q = "" } = {}) {
  const params = new URLSearchParams();
  if (sessionId) params.set("sessionId", sessionId);
  if (q) params.set("q", q);
  const qs = params.toString();
  return requestJson(qs ? `/api/history?${qs}` : "/api/history", {
    method: "GET",
  });
}

export async function generateImages(payload, { signal } = {}) {
  return requestJson("/api/generate", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export async function deleteAllHistory() {
  return requestJson("/api/history", {
    method: "DELETE",
  });
}

export async function deleteHistoryItem(id) {
  if (!id) {
    throw new ApiError({
      code: "validation_error",
      message: "Missing history item ID.",
      status: 400,
    });
  }
  return requestJson(`/api/history/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function updateHistoryItemCategory(id, category) {
  if (!id) {
    throw new ApiError({
      code: "validation_error",
      message: "Missing history item ID.",
      status: 400,
    });
  }
  return requestJson(`/api/history/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ category: category || null }),
  });
}

function extractFilenameFromDisposition(disposition, fallbackName) {
  if (!disposition) return fallbackName;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // Fall through
    }
  }
  const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (asciiMatch && asciiMatch[1]) {
    return asciiMatch[1].trim();
  }
  return fallbackName;
}

/**
 * Fetches and triggers browser download of `/api/history/download?sessionId=...`
 * without navigating away on 404/500 JSON errors.
 */
export async function triggerSessionZipDownload(
  sessionId,
  { namingEnabled = false, namingTemplate = "" } = {}
) {
  if (!sessionId) {
    throw new ApiError({
      code: "empty_session",
      message: "No active session identifier available.",
      status: 400,
    });
  }

  const params = new URLSearchParams({ sessionId });
  if (namingEnabled) {
    params.set("namingEnabled", "1");
    if (namingTemplate) {
      params.set("namingTemplate", namingTemplate);
    }
  }
  const url = `/api/history/download?${params.toString()}`;
  let response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/zip, application/json",
      },
    });
  } catch {
    throw new ApiError({
      code: "network_error",
      message: "Unable to connect to the server to download the session archive.",
      hint: "Verify the studio server is running and try again.",
      status: 0,
    });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  const fallbackName = `studio-session-${sessionId}.zip`;
  const filename = extractFilenameFromDisposition(
    response.headers.get("content-disposition"),
    fallbackName
  );

  const blobUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15_000);
  }

  return { filename, sizeBytes: blob.size };
}

// ─── Branch Auto-Bindings, Model Polling & LLM Connections ──────────────────

export async function fetchBranchBindings() {
  return requestJson("/api/branch-bindings", { method: "GET" });
}

export async function saveBranchBindings(branchBindings) {
  return requestJson("/api/branch-bindings", {
    method: "PUT",
    body: JSON.stringify({ branchBindings }),
  });
}

export async function pollImageModels(payload = {}) {
  return requestJson("/api/endpoints/models", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function patchEndpointModels(id, payload = {}) {
  return requestJson(`/api/endpoints/${encodeURIComponent(id)}/models`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function patchDirectModels(provider, payload = {}) {
  return requestJson(`/api/direct-models/${encodeURIComponent(provider)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function fetchLlmConnections() {
  return requestJson("/api/llm/connections", { method: "GET" });
}

export async function saveLlmConnection(payload = {}) {
  const isUpdate = Boolean(payload?.id);
  const path = isUpdate
    ? `/api/llm/connections/${encodeURIComponent(payload.id)}`
    : "/api/llm/connections";
  return requestJson(path, {
    method: isUpdate ? "PUT" : "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteLlmConnection(id) {
  return requestJson(`/api/llm/connections/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function setActiveLlmConnection(id) {
  return requestJson("/api/llm/active", {
    method: "PUT",
    body: JSON.stringify({ id: id || "" }),
  });
}

export async function pollLlmModels(payload = {}) {
  return requestJson("/api/llm/connections/models", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function testLlmConnectionApi(payload = {}) {
  return requestJson("/api/llm/connections/test", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ─── Prompt Composer & Tag Wiki Catalog ─────────────────────────────────────

export async function fetchComposerSkills() {
  return requestJson("/api/prompt-composer/skills", { method: "GET" });
}

export async function composePromptApi(payload = {}) {
  return requestJson("/api/prompt-composer/compose", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function lintPromptApi(payload = {}) {
  return requestJson("/api/prompt-composer/lint", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchTagCatalog({ q = "", category = "", limit = 200 } = {}) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (category) params.set("category", category);
  if (limit) params.set("limit", String(limit));
  const qs = params.toString();
  return requestJson(`/api/tag-catalog${qs ? `?${qs}` : ""}`, { method: "GET" });
}
