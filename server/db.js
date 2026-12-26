import { Database } from "bun:sqlite";
import { mkdirSync, existsSync, unlinkSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sniffImageFormatAndDimensions } from "../shared/image-metadata.js";

const MIME_TO_EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

export function createHistoryStore(dataDir) {
  const imagesDir = path.join(dataDir, "images");
  mkdirSync(imagesDir, { recursive: true });

  const dbPath = path.join(dataDir, "history.sqlite");
  const db = new Database(dbPath, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS generated_images (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt TEXT NOT NULL,
      revised_prompt TEXT,
      notes_text TEXT,
      grounding_html TEXT,
      grounding_links_json TEXT,
      aspect_ratio TEXT,
      resolution TEXT,
      dimensions TEXT,
      thinking_level TEXT,
      tools_json TEXT,
      reference_count INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL,
      filename TEXT NOT NULL,
      endpoint_mode TEXT NOT NULL,
      transport TEXT NOT NULL,
      category TEXT,
      nai_options_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_images_created_at ON generated_images(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_images_session_id ON generated_images(session_id);
  `);

  // Seamless migrations for pre-existing SQLite databases
  const existingCols = db.prepare("PRAGMA table_info(generated_images)").all();
  if (!existingCols.some((c) => c.name === "category")) {
    db.exec("ALTER TABLE generated_images ADD COLUMN category TEXT;");
  }
  if (!existingCols.some((c) => c.name === "nai_options_json")) {
    db.exec("ALTER TABLE generated_images ADD COLUMN nai_options_json TEXT;");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_images_category ON generated_images(category);");

  const insertStmt = db.prepare(`
    INSERT INTO generated_images (
      id, batch_id, session_id, created_at, provider, model, prompt,
      revised_prompt, notes_text, grounding_html, grounding_links_json,
      aspect_ratio, resolution, dimensions, thinking_level, tools_json,
      reference_count, mime_type, filename, endpoint_mode, transport, category,
      nai_options_json
    ) VALUES (
      $id, $batchId, $sessionId, $createdAt, $provider, $model, $prompt,
      $revisedPrompt, $notesText, $groundingHtml, $groundingLinksJson,
      $aspectRatio, $resolution, $dimensions, $thinkingLevel, $toolsJson,
      $referenceCount, $mimeType, $filename, $endpointMode, $transport, $category,
      $naiOptionsJson
    )
  `);

  const listAllStmt = db.prepare(`
    SELECT * FROM generated_images ORDER BY created_at DESC, rowid DESC
  `);

  const listBySessionStmt = db.prepare(`
    SELECT * FROM generated_images WHERE session_id = $sessionId ORDER BY created_at DESC, rowid DESC
  `);

  const getByIdStmt = db.prepare(`
    SELECT * FROM generated_images WHERE id = $id
  `);

  const deleteByIdStmt = db.prepare(`
    DELETE FROM generated_images WHERE id = $id
  `);

  const countStmt = db.prepare(`
    SELECT COUNT(*) AS count FROM generated_images
  `);

  const clearAllStmt = db.prepare(`
    DELETE FROM generated_images
  `);

  const updateCategoryStmt = db.prepare(`
    UPDATE generated_images SET category = $category WHERE id = $id
  `);

  const listCategoriesStmt = db.prepare(`
    SELECT DISTINCT category FROM generated_images
    WHERE category IS NOT NULL AND TRIM(category) != ''
    ORDER BY category COLLATE NOCASE ASC
  `);

  const usageSinceStmt = db.prepare(`
    SELECT provider, COUNT(*) AS images, COUNT(DISTINCT batch_id) AS requests
    FROM generated_images
    WHERE created_at >= $sinceIso
    GROUP BY provider
  `);

  const usageTotalByProviderStmt = db.prepare(`
    SELECT provider, COUNT(*) AS images, COUNT(DISTINCT batch_id) AS requests
    FROM generated_images
    GROUP BY provider
  `);

  function rowToItem(row) {
    if (!row) return null;
    let tools = [];
    let groundingLinks = [];
    let naiOptions = null;
    try {
      tools = row.tools_json ? JSON.parse(row.tools_json) : [];
    } catch {
      tools = [];
    }
    try {
      groundingLinks = row.grounding_links_json ? JSON.parse(row.grounding_links_json) : [];
    } catch {
      groundingLinks = [];
    }
    try {
      naiOptions = row.nai_options_json ? JSON.parse(row.nai_options_json) : null;
    } catch {
      naiOptions = null;
    }
    return {
      id: row.id,
      batchId: row.batch_id,
      sessionId: row.session_id,
      createdAt: row.created_at,
      provider: row.provider,
      model: row.model,
      prompt: row.prompt,
      revisedPrompt: row.revised_prompt || null,
      notesText: row.notes_text || null,
      groundingHtml: row.grounding_html || null,
      groundingLinks,
      aspectRatio: row.aspect_ratio || null,
      resolution: row.resolution || null,
      dimensions: row.dimensions || null,
      thinkingLevel: row.thinking_level || null,
      tools,
      referenceCount: row.reference_count || 0,
      mimeType: row.mime_type,
      filename: row.filename,
      imageUrl: `/api/images/${encodeURIComponent(row.filename)}`,
      endpointMode: row.endpoint_mode,
      transport: row.transport,
      category: row.category || null,
      naiOptions,
    };
  }

  function sniffImageDimensions(bytes) {
    try {
      const info = sniffImageFormatAndDimensions(bytes);
      if (info.width > 0 && info.height > 0) {
        return `${info.width}x${info.height}`;
      }
    } catch {
      // Ignore dimension sniff failure
    }
    return null;
  }

  function sniffImageMime(bytes, fallbackMime) {
    if (!bytes || bytes.length < 4) return fallbackMime;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return "image/png";
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return "image/gif";
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return "image/webp";
    }
    const headAscii = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(0, Math.min(256, bytes.length)))
      .trimStart();
    if (headAscii.startsWith("<svg") || (headAscii.startsWith("<?xml") && headAscii.includes("<svg"))) {
      return "image/svg+xml";
    }
    return fallbackMime;
  }

  function saveGeneratedImage({
    batchId,
    sessionId,
    provider,
    model,
    prompt,
    revisedPrompt = null,
    notesText = null,
    groundingHtml = null,
    groundingLinks = [],
    aspectRatio = null,
    resolution = null,
    dimensions = null,
    thinkingLevel = null,
    tools = [],
    referenceCount = 0,
    mimeType = "image/png",
    base64Data,
    endpointMode,
    transport,
    category = null,
    naiOptions = null,
  }) {
    const bytes = Buffer.from(base64Data, "base64");
    const declaredMime = (mimeType || "image/png").split(";")[0].trim().toLowerCase();
    const cleanMime = sniffImageMime(bytes, declaredMime);
    const ext = MIME_TO_EXT[cleanMime] || "png";
    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const filename = `${id}.${ext}`;
    const filePath = path.join(imagesDir, filename);
    writeFileSync(filePath, bytes);

    const detectedDims = sniffImageDimensions(bytes) || dimensions || null;
    const createdAt = new Date().toISOString();

    insertStmt.run({
      $id: id,
      $batchId: batchId,
      $sessionId: sessionId,
      $createdAt: createdAt,
      $provider: provider,
      $model: model,
      $prompt: prompt,
      $revisedPrompt: revisedPrompt,
      $notesText: notesText,
      $groundingHtml: groundingHtml,
      $groundingLinksJson: JSON.stringify(groundingLinks || []),
      $aspectRatio: aspectRatio,
      $resolution: resolution,
      $dimensions: detectedDims,
      $thinkingLevel: thinkingLevel,
      $toolsJson: JSON.stringify(tools || []),
      $referenceCount: referenceCount,
      $mimeType: cleanMime,
      $filename: filename,
      $endpointMode: endpointMode,
      $transport: transport,
      $category: typeof category === "string" && category.trim() ? category.trim().slice(0, 64) : null,
      $naiOptionsJson: naiOptions && typeof naiOptions === "object" ? JSON.stringify(naiOptions) : null,
    });
    return rowToItem(getByIdStmt.get({ $id: id }));
  }

  function listHistory({ sessionId = null, q = null, category = null } = {}) {
    const rows = sessionId
      ? listBySessionStmt.all({ $sessionId: sessionId })
      : listAllStmt.all();
    let items = rows.map(rowToItem);
    if (category && category.trim()) {
      const targetCat = category.trim().toLowerCase();
      items = items.filter((it) => (it.category || "").toLowerCase() === targetCat);
    }
    if (q && q.trim()) {
      const needle = q.trim().toLowerCase();
      items = items.filter(
        (it) =>
          it.prompt.toLowerCase().includes(needle) ||
          it.model.toLowerCase().includes(needle) ||
          (it.category && it.category.toLowerCase().includes(needle)) ||
          (it.revisedPrompt && it.revisedPrompt.toLowerCase().includes(needle))
      );
    }
    return items;
  }

  function updateImageCategory(id, rawCategory) {
    const existing = getByIdStmt.get({ $id: id });
    if (!existing) return null;
    const normalized =
      typeof rawCategory === "string" && rawCategory.trim()
        ? rawCategory.trim().slice(0, 64)
        : null;
    updateCategoryStmt.run({ $id: id, $category: normalized });
    return rowToItem(getByIdStmt.get({ $id: id }));
  }

  function listCategories() {
    return listCategoriesStmt
      .all()
      .map((r) => r.category)
      .filter(Boolean);
  }

  function getUsageSummary(now = new Date()) {
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const mapRows = (rows) => {
      const summary = {
        openai: { images: 0, requests: 0 },
        gemini: { images: 0, requests: 0 },
        novelai: { images: 0, requests: 0 },
      };
      for (const r of rows) {
        if (r.provider === "openai" || r.provider === "gemini" || r.provider === "novelai") {
          summary[r.provider] = {
            images: Number(r.images) || 0,
            requests: Number(r.requests) || 0,
          };
        }
      }
      return summary;
    };

    return {
      dayStartIso: startOfDay.toISOString(),
      monthStartIso: startOfMonth.toISOString(),
      today: mapRows(usageSinceStmt.all({ $sinceIso: startOfDay.toISOString() })),
      currentMonth: mapRows(usageSinceStmt.all({ $sinceIso: startOfMonth.toISOString() })),
      allTime: mapRows(usageTotalByProviderStmt.all()),
    };
  }

  function getImageFilePath(filename) {
    const safeName = path.basename(filename);
    if (safeName !== filename || safeName.includes("..")) return null;
    const fullPath = path.join(imagesDir, safeName);
    return existsSync(fullPath) ? fullPath : null;
  }

  function readImageBytes(filename) {
    const fullPath = getImageFilePath(filename);
    if (!fullPath) return null;
    return readFileSync(fullPath);
  }

  function deleteHistoryItem(id) {
    const row = getByIdStmt.get({ $id: id });
    if (!row) return false;
    deleteByIdStmt.run({ $id: id });
    const fullPath = getImageFilePath(row.filename);
    if (fullPath) {
      try {
        unlinkSync(fullPath);
      } catch {
        // Ignore if already unlinked
      }
    }
    return true;
  }

  function clearAllHistory() {
    const currentCount = countStmt.get()?.count || 0;
    clearAllStmt.run();
    for (const entry of readdirSync(imagesDir)) {
      try {
        unlinkSync(path.join(imagesDir, entry));
      } catch {
        // Ignore individual unlink issues
      }
    }
    return currentCount;
  }

  function getCount() {
    return countStmt.get()?.count || 0;
  }

  function getHistoryItem(id) {
    if (!id) return null;
    return rowToItem(getByIdStmt.get({ $id: id }));
  }

  function close() {
    db.close();
  }

  return {
    saveGeneratedImage,
    getHistoryItem,
    listHistory,
    updateImageCategory,
    listCategories,
    getUsageSummary,
    getImageFilePath,
    readImageBytes,
    deleteHistoryItem,
    clearAllHistory,
    getCount,
    close,
  };
}
