/**
 * Isomorphic Download Filename Macro Formatter & Date Grouping Helpers
 * Shared across browser UI (public/js/) and Bun backend ZIP streamer (server/).
 */

export const DEFAULT_NAMING_TEMPLATE = "{date}_{provider}_{model}_{id}";

export const NAMING_MACROS = [
  { token: "{date}", desc: "ISO date (YYYY-MM-DD)" },
  { token: "{time}", desc: "24h time (HH-mm-ss)" },
  { token: "{YYYY}", desc: "4-digit year" },
  { token: "{YY}", desc: "2-digit year" },
  { token: "{MM}", desc: "2-digit month (01–12)" },
  { token: "{DD}", desc: "2-digit day (01–31)" },
  { token: "{HH}", desc: "24h hour (00–23)" },
  { token: "{mm}", desc: "Minute (00–59)" },
  { token: "{ss}", desc: "Second (00–59)" },
  { token: "{timestamp}", desc: "Compact timestamp (YYYYMMDD-HHmmss)" },
  { token: "{provider}", desc: "Provider ID (gemini / openai)" },
  { token: "{model}", desc: "Model ID slug" },
  { token: "{category}", desc: "Assigned category or date" },
  { token: "{ratio}", desc: "Aspect ratio (e.g. 16x9)" },
  { token: "{resolution}", desc: "Resolution or dimensions" },
  { token: "{prompt}", desc: "Short prompt slug" },
  { token: "{index}", desc: "Zero-padded index (01, 02…)" },
  { token: "{id}", desc: "Unique image ID" },
];

const MIME_EXT_MAP = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
};

function pad2(n) {
  return String(n).padStart(2, "0");
}

function parseValidDate(input) {
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return input;
  }
  if (input) {
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

/**
 * Returns local calendar YYYY-MM-DD key for grouping & date macros.
 * Uses UTC components only when `useUtc` is explicitly true.
 */
export function formatDateKey(dateInput, { useUtc = false } = {}) {
  const d = parseValidDate(dateInput);
  const yyyy = useUtc ? d.getUTCFullYear() : d.getFullYear();
  const mm = pad2((useUtc ? d.getUTCMonth() : d.getMonth()) + 1);
  const dd = pad2(useUtc ? d.getUTCDate() : d.getDate());
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Formats a YYYY-MM-DD date key into a readable section header ("Today · Dec 13, 2026").
 */
export function formatDateSectionHeading(dateKey, nowInput = new Date()) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return String(dateKey || "Unknown Date");
  }
  const todayKey = formatDateKey(nowInput);
  const yesterdayDate = parseValidDate(nowInput);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayKey = formatDateKey(yesterdayDate);

  const [y, m, d] = dateKey.split("-").map(Number);
  const localDate = new Date(y, m - 1, d);
  let formatted = dateKey;
  try {
    formatted = new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(localDate);
  } catch {
    formatted = dateKey;
  }

  if (dateKey === todayKey) return `Today · ${formatted}`;
  if (dateKey === yesterdayKey) return `Yesterday · ${formatted}`;
  return formatted;
}

export function slugifySegment(value, fallback = "", maxLen = 40) {
  const cleaned = String(value ?? "")
    .trim()
    .replace(/\.{2,}/g, " ")
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "");
  if (!cleaned) return fallback;
  return maxLen > 0 ? cleaned.slice(0, maxLen).replace(/[-._]+$/g, "") : cleaned;
}

export function resolveItemExtension(item = {}) {
  if (typeof item.filename === "string") {
    const dotIdx = item.filename.lastIndexOf(".");
    if (dotIdx > 0 && dotIdx < item.filename.length - 1) {
      const ext = item.filename.slice(dotIdx).toLowerCase();
      if (/^\.[a-z0-9]{2,5}$/.test(ext)) return ext;
    }
  }
  const mime = String(item.mimeType || "").split(";")[0].trim().toLowerCase();
  return MIME_EXT_MAP[mime] || ".png";
}

export function sanitizeBaseFilename(rawName, fallbackBase = "image") {
  const cleaned = String(rawName ?? "")
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
    .replace(/\.\.+/g, ".")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._\s]+|[._\s]+$/g, "");
  if (!cleaned) return fallbackBase;
  // Guard Windows reserved device names
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(cleaned)) {
    return `_${cleaned}`;
  }
  return cleaned.slice(0, 180).replace(/[._\s]+$/g, "") || fallbackBase;
}

/**
 * Formats an image download filename from an item and optional macro template.
 */
export function formatDownloadFilename(
  item = {},
  {
    enabled = false,
    template = DEFAULT_NAMING_TEMPLATE,
    index = 1,
    useUtc = false,
  } = {}
) {
  const ext = resolveItemExtension(item);
  const rawId = String(item.id || "frame");
  const shortId = rawId.replace(/^img_/, "");
  const safeIndex = String(Math.max(1, Number(index) || 1)).padStart(2, "0");

  if (!enabled) {
    if (typeof item.filename === "string" && item.filename.trim()) {
      const base = item.filename.trim().replace(/\.[^.]+$/, "");
      return `${sanitizeBaseFilename(base, rawId)}${ext}`;
    }
    return `${sanitizeBaseFilename(rawId, "image")}${ext}`;
  }

  const d = parseValidDate(item.createdAt);
  const yyyy = String(useUtc ? d.getUTCFullYear() : d.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = pad2((useUtc ? d.getUTCMonth() : d.getMonth()) + 1);
  const dd = pad2(useUtc ? d.getUTCDate() : d.getDate());
  const hh = pad2(useUtc ? d.getUTCHours() : d.getHours());
  const min = pad2(useUtc ? d.getUTCMinutes() : d.getMinutes());
  const ss = pad2(useUtc ? d.getUTCSeconds() : d.getSeconds());

  const dateStr = `${yyyy}-${mm}-${dd}`;
  const timeStr = `${hh}-${min}-${ss}`;
  const timestampStr = `${yyyy}${mm}${dd}-${hh}${min}${ss}`;

  const replacements = {
    "{YYYY}": yyyy,
    "{YY}": yy,
    "{MM}": mm,
    "{DD}": dd,
    "{HH}": hh,
    "{mm}": min,
    "{ss}": ss,
    "{date}": dateStr,
    "{time}": timeStr,
    "{timestamp}": timestampStr,
    "{provider}": slugifySegment(item.provider, "studio", 20),
    "{model}": slugifySegment(item.model, "model", 40),
    "{category}": slugifySegment(item.category, dateStr, 32),
    "{ratio}": slugifySegment(
      item.aspectRatio ? String(item.aspectRatio).replace(":", "x") : "",
      "auto",
      12
    ),
    "{resolution}": slugifySegment(
      item.resolution || item.dimensions || "",
      "std",
      18
    ),
    "{prompt}": slugifySegment(item.prompt, "prompt", 36),
    "{index}": safeIndex,
    "{id}": slugifySegment(shortId, "frame", 28),
  };

  const activeTemplate =
    typeof template === "string" && template.trim()
      ? template.trim()
      : DEFAULT_NAMING_TEMPLATE;

  // Strip trailing extension if user typed ".png" into template
  const templateWithoutExt = activeTemplate.replace(/\.(png|jpe?g|webp|gif|svg)$/i, "");

  const expanded = templateWithoutExt.replace(
    /\{(YYYY|YY|MM|DD|HH|mm|ss|date|time|timestamp|provider|model|category|ratio|resolution|prompt|index|id)\}/g,
    (match) => replacements[match] ?? match
  );

  const fallbackBase = `${dateStr}_${slugifySegment(item.model, "image", 30)}_${slugifySegment(shortId, safeIndex, 24)}`;
  const safeBase = sanitizeBaseFilename(expanded, fallbackBase);
  return `${safeBase}${ext}`;
}

/**
 * Deduplicates an array of filenames (e.g. inside a session .zip archive) by
 * appending `_2`, `_3` before the extension when collisions occur.
 */
export function dedupeFilenames(filenames = []) {
  const seen = new Map();
  return filenames.map((name) => {
    const key = name.toLowerCase();
    const count = seen.get(key) || 0;
    if (count === 0) {
      seen.set(key, 1);
      return name;
    }
    const dotIdx = name.lastIndexOf(".");
    const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
    const ext = dotIdx > 0 ? name.slice(dotIdx) : "";
    let nextNum = count + 1;
    let candidate = `${base}_${nextNum}${ext}`;
    while (seen.has(candidate.toLowerCase())) {
      nextNum += 1;
      candidate = `${base}_${nextNum}${ext}`;
    }
    seen.set(key, nextNum);
    seen.set(candidate.toLowerCase(), 1);
    return candidate;
  });
}
