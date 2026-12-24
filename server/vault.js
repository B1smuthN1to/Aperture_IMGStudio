/**
 * Option 1: Server-Side Encrypted Custom Endpoint & Key Vault (AES-256-GCM)
 *
 * Raw API keys saved to custom endpoint profiles are encrypted at rest with
 * AES-256-GCM (random 96-bit IV + 128-bit authentication tag) using either
 * `STUDIO_VAULT_SECRET` or an auto-generated 256-bit host master key stored
 * at `DATA_DIR/.vault.key` (mode 0600).
 *
 * Security invariant: Browser clients ONLY receive opaque profile IDs (`ep_...`)
 * and non-reversible masked key hints (`pst-••••8a3f`). Raw keys and ciphertexts
 * are never serialized to any HTTP response.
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

const VALID_FAMILIES = new Set(["novelai", "openai", "gemini"]);
const VALID_SCHEMES = new Set(["auto", "bearer", "x-goog-api-key"]);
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

function maskApiKey(rawKey = "") {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) {
    return `••••${trimmed.slice(-2)}`;
  }
  const prefixMatch = trimmed.match(/^(pst-|sk-admin-|sk-proj-|sk-|AIza|ya29\.)/);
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

function toPublicProfile(record) {
  return {
    id: record.id,
    name: record.name,
    baseUrl: record.baseUrl,
    protocolFamily: record.protocolFamily,
    authScheme: record.authScheme,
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
  if (existsSync(vaultPath)) {
    try {
      const parsed = JSON.parse(readFileSync(vaultPath, "utf8"));
      if (Array.isArray(parsed?.endpoints)) {
        records = parsed.endpoints;
      }
    } catch {
      records = [];
    }
  }

  function persist() {
    const tmpPath = `${vaultPath}.tmp`;
    writeFileSync(
      tmpPath,
      JSON.stringify({ version: 1, endpoints: records }, null, 2),
      { mode: 0o600 }
    );
    tryChmod600(tmpPath);
    renameSync(tmpPath, vaultPath);
    tryChmod600(vaultPath);
  }

  function listEndpoints() {
    return records.map(toPublicProfile);
  }

  function saveEndpoint({
    id = "",
    name = "",
    baseUrl = "",
    protocolFamily = "openai",
    authScheme = "auto",
    apiKey = undefined,
    clearKey = false,
  } = {}) {
    const cleanName = String(name || "").trim().slice(0, 80);
    if (!cleanName) {
      throw new Error("Endpoint profile name is required.");
    }
    const cleanUrl = String(baseUrl || "").trim();
    if (!cleanUrl) {
      throw new Error("Custom Endpoint Base URL is required.");
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(cleanUrl);
    } catch {
      throw new Error(`Invalid endpoint URL "${cleanUrl}". Include http:// or https://.`);
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("Endpoint URL must use http:// or https://.");
    }

    const family = VALID_FAMILIES.has(protocolFamily) ? protocolFamily : "openai";
    const scheme = VALID_SCHEMES.has(authScheme) ? authScheme : "auto";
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

    const nextRecord = {
      id: prev ? prev.id : `ep_${Date.now()}_${randomBytes(4).toString("hex")}`,
      name: cleanName,
      baseUrl: cleanUrl.replace(/\/+$/, ""),
      protocolFamily: family,
      authScheme: scheme,
      sealedKey,
      maskedKey,
      createdAt: prev ? prev.createdAt : nowIso,
      updatedAt: nowIso,
    };

    if (existingIdx >= 0) {
      records[existingIdx] = nextRecord;
    } else {
      records.push(nextRecord);
    }
    persist();
    return toPublicProfile(nextRecord);
  }

  function deleteEndpoint(id) {
    const before = records.length;
    records = records.filter((r) => r.id !== id);
    if (records.length === before) return false;
    persist();
    return true;
  }

  /**
   * Server-internal resolution ONLY: decrypts the stored key in memory for an outbound call.
   */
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
      ...toPublicProfile(rec),
      apiKey: decryptedKey,
    };
  }

  return {
    listEndpoints,
    saveEndpoint,
    deleteEndpoint,
    resolveEndpointWithSecret,
  };
}
