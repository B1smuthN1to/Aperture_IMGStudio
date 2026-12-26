/**
 * Server-Side Encrypted Endpoint & LLM Connection Vault v2 (AES-256-GCM)
 *
 * Manages:
 *   1. Image-generation custom endpoints (`endpoints[]`, IDs `ep_...`) with polled & manual models
 *   2. Per-provider branch auto-bindings (`branchBindings`: `{ gemini, openai, novelai }`)
 *   3. Direct-provider polled & manual model lists (`directModels`)
 *   4. LLM Prompt Composer connections (`llmConnections[]`, IDs `llm_...`) + `activeLlmConnectionId`
 *
 * Security invariant:
 *   - All raw API keys are encrypted at rest with AES-256-GCM (random 96-bit IV + 128-bit auth tag).
 *   - Browser clients ONLY receive opaque IDs and masked key hints (`sk-ant-••••9c2a`).
 *   - Raw keys and ciphertexts are NEVER serialized to any HTTP response.
 */

import {
  randomBytes,
  scryptSync,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  chmodSync,
} from "node:fs";
import path from "node:path";
import {
  CUSTOM_MODEL_ID_RE,
  LLM_PROVIDER_PRESETS,
  LLM_CUSTOM_PROTOCOLS,
  getLlmProviderPreset,
} from "../shared/models.js";

const VALID_IMAGE_FAMILIES = new Set(["novelai", "openai", "gemini"]);
const VALID_IMAGE_SCHEMES = new Set(["auto", "bearer", "x-goog-api-key"]);
const VALID_LLM_PRESETS = new Set(LLM_PROVIDER_PRESETS.map((p) => p.id));
const VALID_LLM_PROTOCOLS = new Set(LLM_CUSTOM_PROTOCOLS.map((p) => p.id));
const VALID_LLM_SCHEMES = new Set(["auto", "bearer", "x-api-key", "x-goog-api-key", "none"]);
const VAULT_SALT = "aperture-image-studio-endpoint-vault-v1";

function tryChmod600(filePath) {
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX mode bits; safe no-op
  }
}

function loadOrCreateMasterKey(dataDir) {
  const envSecret = process.env.STUDIO_VAULT_SECRET;
  if (typeof envSecret === "string" && envSecret.trim().length >= 8) {
    return scryptSync(envSecret.trim(), VAULT_SALT, 32);
  }

  const keyPath = path.join(dataDir, ".vault.key");
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath);
    if (raw.byteLength === 32) {
      return raw;
    }
    const hexBuf = Buffer.from(raw.toString("utf8").trim(), "hex");
    if (hexBuf.byteLength === 32) {
      return hexBuf;
    }
  }

  const generated = randomBytes(32);
  writeFileSync(keyPath, generated.toString("hex"), { mode: 0o600 });
  tryChmod600(keyPath);
  return generated;
}

export function maskApiKey(rawKey = "") {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) {
    return `••••${trimmed.slice(-2)}`;
  }
  const prefixMatch = trimmed.match(
    /^(sk-ant-|sk-or-v1-|sk-admin-|sk-proj-|gsk_|xai-|pst-|sk-|AIza|ya29\.)/
  );
  const prefix = prefixMatch ? prefixMatch[1] : trimmed.slice(0, 3);
  const tail = trimmed.slice(-4);
  return `${prefix}••••${tail}`;
}

function encryptSecret(plainText, masterKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: enc.toString("base64"),
  };
}

function decryptSecret(sealed, masterKey) {
  if (!sealed || sealed.alg !== "aes-256-gcm" || !sealed.iv || !sealed.tag || !sealed.ct) {
    return "";
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    masterKey,
    Buffer.from(sealed.iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(sealed.ct, "base64")),
    decipher.final(),
  ]);
  return dec.toString("utf8");
}

function normalizeHttpUrl(rawUrl, label = "Endpoint URL") {
  const cleanUrl = String(rawUrl || "").trim();
  if (!cleanUrl) {
    throw new Error(`${label} is required.`);
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    throw new Error(`Invalid ${label} "${cleanUrl}". Include http:// or https://.`);
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`${label} must use http:// or https://.`);
  }
  return cleanUrl.replace(/\/+$/, "");
}

function sanitizeManualModels(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const id = String(item || "").trim();
    if (!id || !CUSTOM_MODEL_ID_RE.test(id)) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
    if (out.length >= 200) break;
  }
  return out;
}

function sanitizePolledModels(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const id = String(typeof raw === "string" ? raw : raw?.id || "").trim();
    if (!id || !CUSTOM_MODEL_ID_RE.test(id)) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const label =
      typeof raw === "object" && raw?.label
        ? String(raw.label).trim().slice(0, 120)
        : id;
    const entry = { id, label };
    if (typeof raw === "object" && raw) {
      if (raw.ownedBy) entry.ownedBy = String(raw.ownedBy).slice(0, 80);
      if (Number.isFinite(Number(raw.contextWindow)) && Number(raw.contextWindow) > 0) {
        entry.contextWindow = Number(raw.contextWindow);
      }
      if (typeof raw.isImageCapable === "boolean") {
        entry.isImageCapable = raw.isImageCapable;
      }
    }
    out.push(entry);
    if (out.length >= 500) break;
  }
  return out;
}

function defaultRoutingOptionsForPreset(presetId) {
  const preset = getLlmProviderPreset(presetId);
  const defaults = {};
  for (const toggle of preset?.routingToggles || []) {
    defaults[toggle.key] = Boolean(toggle.defaultValue);
  }
  return defaults;
}

function sanitizeRoutingOptions(presetId, raw = {}) {
  const defaults = defaultRoutingOptionsForPreset(presetId);
  const src = raw && typeof raw === "object" ? raw : {};
  const result = {};
  for (const [k, defVal] of Object.entries(defaults)) {
    result[k] = typeof src[k] === "boolean" ? src[k] : defVal;
  }
  return result;
}

function createEmptyDirectModels() {
  return {
    gemini: { polledModels: [], polledModelsAt: null, manualModels: [] },
    openai: { polledModels: [], polledModelsAt: null, manualModels: [] },
    novelai: { polledModels: [], polledModelsAt: null, manualModels: [] },
  };
}

function normalizeImageEndpointRecord(rec) {
  return {
    id: rec.id,
    name: rec.name,
    baseUrl: rec.baseUrl,
    protocolFamily: VALID_IMAGE_FAMILIES.has(rec.protocolFamily)
      ? rec.protocolFamily
      : "openai",
    authScheme: VALID_IMAGE_SCHEMES.has(rec.authScheme) ? rec.authScheme : "auto",
    sealedKey: rec.sealedKey || null,
    maskedKey: rec.maskedKey || "",
    polledModels: sanitizePolledModels(rec.polledModels),
    polledModelsAt: rec.polledModelsAt || null,
    manualModels: sanitizeManualModels(rec.manualModels),
    defaultModelId: typeof rec.defaultModelId === "string" ? rec.defaultModelId.trim() : "",
    transportOptions:
      rec.transportOptions && typeof rec.transportOptions === "object"
        ? { ...rec.transportOptions }
        : {},
    createdAt: rec.createdAt || new Date().toISOString(),
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };
}

function normalizeLlmConnectionRecord(rec) {
  const presetId = VALID_LLM_PRESETS.has(rec.providerPreset) ? rec.providerPreset : "custom";
  const preset = getLlmProviderPreset(presetId);
  return {
    id: rec.id,
    name: rec.name,
    providerPreset: presetId,
    baseUrl: rec.baseUrl || preset.defaultBaseUrl || "",
    authScheme: VALID_LLM_SCHEMES.has(rec.authScheme)
      ? rec.authScheme
      : preset.defaultAuthScheme,
    customProtocol: VALID_LLM_PROTOCOLS.has(rec.customProtocol)
      ? rec.customProtocol
      : "openai-chat",
    routingOptions: sanitizeRoutingOptions(presetId, rec.routingOptions),
    selectedModel: typeof rec.selectedModel === "string" ? rec.selectedModel.trim() : "",
    polledModels: sanitizePolledModels(rec.polledModels),
    polledModelsAt: rec.polledModelsAt || null,
    manualModels: sanitizeManualModels(rec.manualModels),
    temperature: Number.isFinite(Number(rec.temperature))
      ? Math.max(0, Math.min(2, Number(rec.temperature)))
      : 0.4,
    maxTokens: Number.isFinite(Number(rec.maxTokens))
      ? Math.max(128, Math.min(32768, Math.round(Number(rec.maxTokens))))
      : 2048,
    sealedKey: rec.sealedKey || null,
    maskedKey: rec.maskedKey || "",
    createdAt: rec.createdAt || new Date().toISOString(),
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };
}

function toPublicImageProfile(record) {
  return {
    id: record.id,
    name: record.name,
    baseUrl: record.baseUrl,
    protocolFamily: record.protocolFamily,
    authScheme: record.authScheme,
    hasKey: Boolean(record.sealedKey),
    maskedKey: record.maskedKey || "",
    polledModels: record.polledModels || [],
    polledModelsAt: record.polledModelsAt || null,
    manualModels: record.manualModels || [],
    defaultModelId: record.defaultModelId || "",
    transportOptions: record.transportOptions || {},
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toPublicLlmConnection(record) {
  return {
    id: record.id,
    name: record.name,
    providerPreset: record.providerPreset,
    baseUrl: record.baseUrl,
    authScheme: record.authScheme,
    customProtocol: record.customProtocol,
    routingOptions: { ...(record.routingOptions || {}) },
    selectedModel: record.selectedModel || "",
    polledModels: record.polledModels || [],
    polledModelsAt: record.polledModelsAt || null,
    manualModels: record.manualModels || [],
    temperature: record.temperature ?? 0.4,
    maxTokens: record.maxTokens ?? 2048,
    hasKey: Boolean(record.sealedKey),
    maskedKey: record.maskedKey || "",
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function createEndpointVault(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const masterKey = loadOrCreateMasterKey(dataDir);
  const vaultPath = path.join(dataDir, "endpoints.vault.json");

  let records = [];
  let branchBindings = { gemini: "direct", openai: "direct", novelai: "direct" };
  let directModels = createEmptyDirectModels();
  let llmConnections = [];
  let activeLlmConnectionId = "";
  let needsMigrationPersist = false;

  if (existsSync(vaultPath)) {
    try {
      const parsed = JSON.parse(readFileSync(vaultPath, "utf8"));
      if (Array.isArray(parsed?.endpoints)) {
        records = parsed.endpoints.map(normalizeImageEndpointRecord);
      }
      if (parsed?.branchBindings && typeof parsed.branchBindings === "object") {
        for (const fam of VALID_IMAGE_FAMILIES) {
          const val = parsed.branchBindings[fam];
          if (val === "direct") {
            branchBindings[fam] = "direct";
          } else if (typeof val === "string" && records.some((r) => r.id === val && r.protocolFamily === fam)) {
            branchBindings[fam] = val;
          }
        }
      }
      if (parsed?.directModels && typeof parsed.directModels === "object") {
        for (const fam of VALID_IMAGE_FAMILIES) {
          const dm = parsed.directModels[fam];
          if (dm && typeof dm === "object") {
            directModels[fam] = {
              polledModels: sanitizePolledModels(dm.polledModels),
              polledModelsAt: dm.polledModelsAt || null,
              manualModels: sanitizeManualModels(dm.manualModels),
            };
          }
        }
      }
      if (Array.isArray(parsed?.llmConnections)) {
        llmConnections = parsed.llmConnections.map(normalizeLlmConnectionRecord);
      }
      if (
        typeof parsed?.activeLlmConnectionId === "string" &&
        llmConnections.some((c) => c.id === parsed.activeLlmConnectionId)
      ) {
        activeLlmConnectionId = parsed.activeLlmConnectionId;
      } else if (llmConnections.length > 0) {
        activeLlmConnectionId = llmConnections[0].id;
      }
      if (parsed?.version !== 2) {
        needsMigrationPersist = true;
      }
    } catch {
      records = [];
    }
  }

  function persist() {
    mkdirSync(dataDir, { recursive: true });
    const tmpPath = `${vaultPath}.tmp`;
    writeFileSync(
      tmpPath,
      JSON.stringify(
        {
          version: 2,
          endpoints: records,
          branchBindings,
          directModels,
          llmConnections,
          activeLlmConnectionId,
        },
        null,
        2
      ),
      { mode: 0o600 }
    );
    tryChmod600(tmpPath);
    renameSync(tmpPath, vaultPath);
    tryChmod600(vaultPath);
  }

  if (needsMigrationPersist) {
    persist();
  }

  // ── Image Generation Endpoints ─────────────────────────────────────────

  function listEndpoints() {
    return records.map(toPublicImageProfile);
  }

  function saveEndpoint({
    id = "",
    name = "",
    baseUrl = "",
    protocolFamily = "openai",
    authScheme = "auto",
    apiKey = undefined,
    clearKey = false,
    polledModels = undefined,
    polledModelsAt = undefined,
    manualModels = undefined,
    defaultModelId = undefined,
    transportOptions = undefined,
  } = {}) {
    const cleanName = String(name || "").trim().slice(0, 80);
    if (!cleanName) {
      throw new Error("Endpoint profile name is required.");
    }
    const cleanUrl = normalizeHttpUrl(baseUrl, "Custom Endpoint Base URL");
    const family = VALID_IMAGE_FAMILIES.has(protocolFamily) ? protocolFamily : "openai";
    const scheme = VALID_IMAGE_SCHEMES.has(authScheme) ? authScheme : "auto";
    const nowIso = new Date().toISOString();

    const existingIdx = id ? records.findIndex((r) => r.id === id) : -1;
    const prev = existingIdx >= 0 ? records[existingIdx] : null;

    let sealedKey = prev?.sealedKey || null;
    let maskedKey = prev?.maskedKey || "";

    if (clearKey) {
      sealedKey = null;
      maskedKey = "";
    } else if (typeof apiKey === "string" && apiKey.trim()) {
      const trimmedKey = apiKey.trim();
      sealedKey = encryptSecret(trimmedKey, masterKey);
      maskedKey = maskApiKey(trimmedKey);
    }

    const nextRecord = normalizeImageEndpointRecord({
      id: prev ? prev.id : `ep_${Date.now()}_${randomBytes(4).toString("hex")}`,
      name: cleanName,
      baseUrl: cleanUrl,
      protocolFamily: family,
      authScheme: scheme,
      sealedKey,
      maskedKey,
      polledModels: polledModels !== undefined ? polledModels : prev?.polledModels || [],
      polledModelsAt:
        polledModelsAt !== undefined ? polledModelsAt : prev?.polledModelsAt || null,
      manualModels: manualModels !== undefined ? manualModels : prev?.manualModels || [],
      defaultModelId:
        defaultModelId !== undefined
          ? String(defaultModelId || "").trim()
          : prev?.defaultModelId || "",
      transportOptions:
        transportOptions !== undefined
          ? transportOptions
          : prev?.transportOptions || {},
      createdAt: prev ? prev.createdAt : nowIso,
      updatedAt: nowIso,
    });

    if (existingIdx >= 0) {
      records[existingIdx] = nextRecord;
      // If protocolFamily changed and a branch was bound to this endpoint, clear stale binding
      for (const fam of VALID_IMAGE_FAMILIES) {
        if (branchBindings[fam] === nextRecord.id && nextRecord.protocolFamily !== fam) {
          branchBindings[fam] = "direct";
        }
      }
    } else {
      records.push(nextRecord);
    }
    persist();
    return toPublicImageProfile(nextRecord);
  }

  function updateEndpointModels(id, { polledModels, polledModelsAt, manualModels, defaultModelId } = {}) {
    const idx = records.findIndex((r) => r.id === id);
    if (idx < 0) {
      throw new Error(`Endpoint "${id}" not found.`);
    }
    const prev = records[idx];
    const next = normalizeImageEndpointRecord({
      ...prev,
      polledModels: polledModels !== undefined ? polledModels : prev.polledModels,
      polledModelsAt: polledModelsAt !== undefined ? polledModelsAt : prev.polledModelsAt,
      manualModels: manualModels !== undefined ? manualModels : prev.manualModels,
      defaultModelId: defaultModelId !== undefined ? defaultModelId : prev.defaultModelId,
      updatedAt: new Date().toISOString(),
    });
    records[idx] = next;
    persist();
    return toPublicImageProfile(next);
  }

  function deleteEndpoint(id) {
    const before = records.length;
    records = records.filter((r) => r.id !== id);
    if (records.length === before) return false;
    for (const fam of VALID_IMAGE_FAMILIES) {
      if (branchBindings[fam] === id) {
        branchBindings[fam] = "direct";
      }
    }
    persist();
    return true;
  }

  function resolveEndpointWithSecret(id) {
    if (!id) return null;
    const rec = records.find((r) => r.id === id);
    if (!rec) return null;
    let decryptedKey = "";
    if (rec.sealedKey) {
      try {
        decryptedKey = decryptSecret(rec.sealedKey, masterKey);
      } catch {
        decryptedKey = "";
      }
    }
    return {
      ...toPublicImageProfile(rec),
      apiKey: decryptedKey,
    };
  }

  // ── Per-Branch Auto-Bindings & Direct Models ───────────────────────────

  function getBranchBindings() {
    return { ...branchBindings };
  }

  function setBranchBindings(patch = {}) {
    if (!patch || typeof patch !== "object") {
      throw new Error("Branch bindings payload must be an object.");
    }
    const next = { ...branchBindings };
    for (const [fam, target] of Object.entries(patch)) {
      if (!VALID_IMAGE_FAMILIES.has(fam)) {
        throw new Error(`Unsupported provider branch "${fam}".`);
      }
      const cleanTarget = String(target || "direct").trim();
      if (!cleanTarget || cleanTarget === "direct") {
        next[fam] = "direct";
        continue;
      }
      const ep = records.find((r) => r.id === cleanTarget);
      if (!ep) {
        throw new Error(`Endpoint "${cleanTarget}" does not exist in the server vault.`);
      }
      if (ep.protocolFamily !== fam) {
        throw new Error(
          `Endpoint "${ep.name}" uses protocol "${ep.protocolFamily}" and cannot be bound to the "${fam}" branch.`
        );
      }
      next[fam] = ep.id;
    }
    branchBindings = next;
    persist();
    return { ...branchBindings };
  }

  function getDirectModels() {
    return {
      gemini: {
        polledModels: [...directModels.gemini.polledModels],
        polledModelsAt: directModels.gemini.polledModelsAt,
        manualModels: [...directModels.gemini.manualModels],
      },
      openai: {
        polledModels: [...directModels.openai.polledModels],
        polledModelsAt: directModels.openai.polledModelsAt,
        manualModels: [...directModels.openai.manualModels],
      },
      novelai: {
        polledModels: [...directModels.novelai.polledModels],
        polledModelsAt: directModels.novelai.polledModelsAt,
        manualModels: [...directModels.novelai.manualModels],
      },
    };
  }

  function updateDirectModels(provider, { polledModels, polledModelsAt, manualModels } = {}) {
    if (!VALID_IMAGE_FAMILIES.has(provider)) {
      throw new Error(`Unsupported provider "${provider}".`);
    }
    const prev = directModels[provider];
    directModels[provider] = {
      polledModels:
        polledModels !== undefined ? sanitizePolledModels(polledModels) : prev.polledModels,
      polledModelsAt:
        polledModelsAt !== undefined ? polledModelsAt : prev.polledModelsAt,
      manualModels:
        manualModels !== undefined ? sanitizeManualModels(manualModels) : prev.manualModels,
    };
    persist();
    return { ...directModels[provider] };
  }

  // ── LLM Composer Connections Vault ─────────────────────────────────────

  function listLlmConnections() {
    return llmConnections.map(toPublicLlmConnection);
  }

  function getActiveLlmConnectionId() {
    return activeLlmConnectionId;
  }

  function setActiveLlmConnectionId(id = "") {
    const cleanId = String(id || "").trim();
    if (!cleanId) {
      activeLlmConnectionId = "";
      persist();
      return "";
    }
    if (!llmConnections.some((c) => c.id === cleanId)) {
      throw new Error(`LLM connection "${cleanId}" not found.`);
    }
    activeLlmConnectionId = cleanId;
    persist();
    return activeLlmConnectionId;
  }

  function saveLlmConnection({
    id = "",
    name = "",
    providerPreset = "openai",
    baseUrl = "",
    authScheme = undefined,
    customProtocol = "openai-chat",
    routingOptions = undefined,
    selectedModel = "",
    polledModels = undefined,
    polledModelsAt = undefined,
    manualModels = undefined,
    temperature = undefined,
    maxTokens = undefined,
    apiKey = undefined,
    clearKey = false,
    setActive = false,
  } = {}) {
    const cleanName = String(name || "").trim().slice(0, 80);
    if (!cleanName) {
      throw new Error("LLM connection name is required.");
    }
    const presetId = VALID_LLM_PRESETS.has(providerPreset) ? providerPreset : "custom";
    const preset = getLlmProviderPreset(presetId);

    const rawUrl = String(baseUrl || "").trim() || preset.defaultBaseUrl;
    const cleanUrl = normalizeHttpUrl(rawUrl, "LLM Endpoint Base URL");

    const scheme =
      authScheme && VALID_LLM_SCHEMES.has(authScheme)
        ? authScheme
        : preset.defaultAuthScheme;
    const protocol = VALID_LLM_PROTOCOLS.has(customProtocol)
      ? customProtocol
      : "openai-chat";
    const nowIso = new Date().toISOString();

    const existingIdx = id ? llmConnections.findIndex((c) => c.id === id) : -1;
    const prev = existingIdx >= 0 ? llmConnections[existingIdx] : null;

    let sealedKey = prev?.sealedKey || null;
    let maskedKey = prev?.maskedKey || "";

    if (clearKey) {
      sealedKey = null;
      maskedKey = "";
    } else if (typeof apiKey === "string" && apiKey.trim()) {
      const trimmedKey = apiKey.trim();
      sealedKey = encryptSecret(trimmedKey, masterKey);
      maskedKey = maskApiKey(trimmedKey);
    }

    const nextRecord = normalizeLlmConnectionRecord({
      id: prev ? prev.id : `llm_${Date.now()}_${randomBytes(4).toString("hex")}`,
      name: cleanName,
      providerPreset: presetId,
      baseUrl: cleanUrl,
      authScheme: scheme,
      customProtocol: protocol,
      routingOptions:
        routingOptions !== undefined
          ? routingOptions
          : prev?.providerPreset === presetId
          ? prev.routingOptions
          : defaultRoutingOptionsForPreset(presetId),
      selectedModel:
        typeof selectedModel === "string" && selectedModel.trim()
          ? selectedModel.trim()
          : prev?.selectedModel || preset.defaultModel || "",
      polledModels: polledModels !== undefined ? polledModels : prev?.polledModels || [],
      polledModelsAt:
        polledModelsAt !== undefined ? polledModelsAt : prev?.polledModelsAt || null,
      manualModels: manualModels !== undefined ? manualModels : prev?.manualModels || [],
      temperature: temperature !== undefined ? temperature : prev?.temperature ?? 0.4,
      maxTokens: maxTokens !== undefined ? maxTokens : prev?.maxTokens ?? 2048,
      sealedKey,
      maskedKey,
      createdAt: prev ? prev.createdAt : nowIso,
      updatedAt: nowIso,
    });

    if (existingIdx >= 0) {
      llmConnections[existingIdx] = nextRecord;
    } else {
      llmConnections.push(nextRecord);
    }
    if (setActive || !activeLlmConnectionId) {
      activeLlmConnectionId = nextRecord.id;
    }
    persist();
    return toPublicLlmConnection(nextRecord);
  }

  function updateLlmConnectionModels(
    id,
    { polledModels, polledModelsAt, manualModels, selectedModel } = {}
  ) {
    const idx = llmConnections.findIndex((c) => c.id === id);
    if (idx < 0) {
      throw new Error(`LLM connection "${id}" not found.`);
    }
    const prev = llmConnections[idx];
    const next = normalizeLlmConnectionRecord({
      ...prev,
      polledModels: polledModels !== undefined ? polledModels : prev.polledModels,
      polledModelsAt: polledModelsAt !== undefined ? polledModelsAt : prev.polledModelsAt,
      manualModels: manualModels !== undefined ? manualModels : prev.manualModels,
      selectedModel:
        selectedModel !== undefined ? String(selectedModel || "").trim() : prev.selectedModel,
      updatedAt: new Date().toISOString(),
    });
    llmConnections[idx] = next;
    persist();
    return toPublicLlmConnection(next);
  }

  function deleteLlmConnection(id) {
    const before = llmConnections.length;
    llmConnections = llmConnections.filter((c) => c.id !== id);
    if (llmConnections.length === before) return false;
    if (activeLlmConnectionId === id) {
      activeLlmConnectionId = llmConnections[0]?.id || "";
    }
    persist();
    return true;
  }

  function resolveLlmConnectionWithSecret(id) {
    const targetId = id || activeLlmConnectionId;
    if (!targetId) return null;
    const rec = llmConnections.find((c) => c.id === targetId);
    if (!rec) return null;
    let decryptedKey = "";
    if (rec.sealedKey) {
      try {
        decryptedKey = decryptSecret(rec.sealedKey, masterKey);
      } catch {
        decryptedKey = "";
      }
    }
    return {
      ...toPublicLlmConnection(rec),
      apiKey: decryptedKey,
    };
  }

  return {
    listEndpoints,
    saveEndpoint,
    updateEndpointModels,
    deleteEndpoint,
    resolveEndpointWithSecret,
    getBranchBindings,
    setBranchBindings,
    getDirectModels,
    updateDirectModels,
    listLlmConnections,
    getActiveLlmConnectionId,
    setActiveLlmConnectionId,
    saveLlmConnection,
    updateLlmConnectionModels,
    deleteLlmConnection,
    resolveLlmConnectionWithSecret,
  };
}
