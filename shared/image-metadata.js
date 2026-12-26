/**
 * Isomorphic Zero-Dependency Image Metadata Parser & Normalizer
 * Works identically in Browser ES Modules (/shared/image-metadata.js) and Bun/Node.
 *
 * Supported formats:
 * - PNG: IHDR, tEXt, zTXt (RFC 1950 zlib), iTXt (compressed/uncompressed), eXIf
 * - WebP: RIFF container with VP8X/VP8L/VP8 dimensions, EXIF (TIFF), XMP
 * - JPEG: SOF dimensions, APP1 EXIF (TIFF), APP1 XMP, COM comments
 * - NovelAI Stealth Alpha-Channel LSB metadata (stealth_pngcomp / stealth_pnginfo / stealth_rgbcomp / stealth_rgbinfo)
 * - Normalizers: NovelAI V5 / V4.5 / V4 / V3, Automatic1111 / Forge, ComfyUI graph
 */

import { NOVELAI_RATIOS, resolveNovelAiDimensions } from "./models.js";

const MAX_DECOMPRESSED_BYTES = 8 * 1024 * 1024; // 8 MiB metadata zip-bomb safety cap
const MAX_PNG_PIXEL_BYTES = 48 * 1024 * 1024; // 48 MiB raw IDAT scanline cap (~3.5K RGBA)
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const NOVELAI_UC_PRESET_PREFIXES = [
  // Human Focus V5 / V4.5 Full
  "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy",
  // Heavy V5 / V4.5 Full
  "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page",
  // Light V5
  "lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::",
  // Light V4.5 Full
  "lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page",
  // Furry Focus V5
  "{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic",
  // V4.5 Curated Human Focus / Heavy / Light
  "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, bad anatomy, negative space, blank page",
  "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page",
  "blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page",
];

const NOVELAI_QUALITY_SUFFIXES = [
  ", very aesthetic, masterpiece, no text",
  ", very aesthetic, amazing quality, no text",
  ", location, very aesthetic, masterpiece, no text",
  ", very aesthetic, masterpiece, no text.",
  ", very aesthetic, amazing quality, no text.",
];

const SAMPLER_MAP = {
  k_euler_ancestral: "k_euler_ancestral",
  "euler ancestral": "k_euler_ancestral",
  "euler a": "k_euler_ancestral",
  euler_ancestral: "k_euler_ancestral",
  k_euler: "k_euler",
  euler: "k_euler",
  k_dpmpp_2m: "k_dpmpp_2m",
  "dpm++ 2m": "k_dpmpp_2m",
  dpmpp_2m: "k_dpmpp_2m",
  k_dpmpp_2m_sde: "k_dpmpp_2m_sde",
  "dpm++ 2m sde": "k_dpmpp_2m_sde",
  dpmpp_2m_sde: "k_dpmpp_2m_sde",
  k_dpmpp_2s_ancestral: "k_dpmpp_2s_ancestral",
  "dpm++ 2s ancestral": "k_dpmpp_2s_ancestral",
  dpmpp_2s_ancestral: "k_dpmpp_2s_ancestral",
  k_dpmpp_sde: "k_dpmpp_2m_sde",
  "dpm++ sde": "k_dpmpp_2m_sde",
};

const VALID_NOISE_SCHEDULES = new Set([
  "karras",
  "exponential",
  "polyexponential",
  "native",
]);

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(0);
}

function decodeAscii(bytes, start = 0, end = bytes.length) {
  let out = "";
  const lim = Math.min(end, bytes.length);
  for (let i = start; i < lim; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function decodeUtf8OrLatin1(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("iso-8859-1").decode(bytes);
    } catch {
      return decodeAscii(bytes);
    }
  }
}

async function decompressWithLimit(compressedBytes, format, maxBytes = MAX_DECOMPRESSED_BYTES) {
  if (typeof DecompressionStream !== "function") {
    throw new Error(`DecompressionStream("${format}") unavailable in runtime`);
  }
  const stream = new Blob([compressedBytes])
    .stream()
    .pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`Decompressed payload exceeds ${maxBytes} byte limit`);
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Detects image MIME type and pixel dimensions from binary header bytes.
 * Supports PNG, WebP (VP8X / VP8L / VP8 ), JPEG (SOF0..SOF3), and GIF.
 */
export function sniffImageFormatAndDimensions(input) {
  const bytes = toUint8Array(input);
  if (bytes.length < 4) return { mimeType: null, width: null, height: null };

  // PNG
  if (
    bytes.length >= 24 &&
    PNG_SIGNATURE.every((b, idx) => bytes[idx] === b)
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return {
      mimeType: "image/png",
      width: width > 0 ? width : null,
      height: height > 0 ? height : null,
    };
  }

  // WebP (RIFF....WEBP)
  if (
    bytes.length >= 16 &&
    decodeAscii(bytes, 0, 4) === "RIFF" &&
    decodeAscii(bytes, 8, 12) === "WEBP"
  ) {
    let width = null;
    let height = null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const fourcc = decodeAscii(bytes, offset, offset + 4);
      const chunkSize = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      if (dataStart + chunkSize > bytes.length) break;

      if (fourcc === "VP8X" && chunkSize >= 10) {
        width = 1 + (bytes[dataStart + 4] | (bytes[dataStart + 5] << 8) | (bytes[dataStart + 6] << 16));
        height = 1 + (bytes[dataStart + 7] | (bytes[dataStart + 8] << 8) | (bytes[dataStart + 9] << 16));
        break;
      }
      if (fourcc === "VP8L" && chunkSize >= 5 && bytes[dataStart] === 0x2f) {
        const bits = view.getUint32(dataStart + 1, true);
        width = 1 + (bits & 0x3fff);
        height = 1 + ((bits >>> 14) & 0x3fff);
        break;
      }
      if (
        fourcc === "VP8 " &&
        chunkSize >= 10 &&
        bytes[dataStart + 3] === 0x9d &&
        bytes[dataStart + 4] === 0x01 &&
        bytes[dataStart + 5] === 0x2a
      ) {
        width = view.getUint16(dataStart + 6, true) & 0x3fff;
        height = view.getUint16(dataStart + 8, true) & 0x3fff;
        break;
      }

      offset = dataStart + chunkSize + (chunkSize & 1);
    }
    return {
      mimeType: "image/webp",
      width: width > 0 ? width : null,
      height: height > 0 ? height : null,
    };
  }

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    let width = null;
    let height = null;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker >= 0xc0 && marker <= 0xc3) {
        height = (bytes[i + 5] << 8) | bytes[i + 6];
        width = (bytes[i + 7] << 8) | bytes[i + 8];
        break;
      }
      const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (segLen < 2) break;
      i += 2 + segLen;
    }
    return {
      mimeType: "image/jpeg",
      width: width > 0 ? width : null,
      height: height > 0 ? height : null,
    };
  }

  // GIF
  if (bytes.length >= 10 && decodeAscii(bytes, 0, 4) === "GIF8") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      mimeType: "image/gif",
      width: view.getUint16(6, true) || null,
      height: view.getUint16(8, true) || null,
    };
  }

  return { mimeType: null, width: null, height: null };
}

// ─── TIFF / EXIF & XMP Decoders ───────────────────────────────────────────

function decodeUserCommentBytes(rawBytes) {
  if (!rawBytes || rawBytes.length === 0) return "";
  if (rawBytes.length >= 8) {
    const prefix = decodeAscii(rawBytes, 0, 8);
    if (prefix === "ASCII\0\0\0") {
      return decodeUtf8OrLatin1(rawBytes.subarray(8)).replace(/\0+$/g, "").trim();
    }
    if (prefix === "UNICODE\0") {
      const payload = rawBytes.subarray(8);
      // Detect UTF-16BE vs UTF-16LE vs accidental UTF-8
      let zeroEven = 0;
      let zeroOdd = 0;
      const sampleLen = Math.min(payload.length, 64);
      for (let i = 0; i + 1 < sampleLen; i += 2) {
        if (payload[i] === 0) zeroEven++;
        if (payload[i + 1] === 0) zeroOdd++;
      }
      try {
        if (zeroEven > sampleLen / 6 && zeroOdd === 0) {
          return new TextDecoder("utf-16be").decode(payload).replace(/\0+$/g, "").trim();
        }
        if (zeroOdd > sampleLen / 6 && zeroEven === 0) {
          return new TextDecoder("utf-16le").decode(payload).replace(/\0+$/g, "").trim();
        }
      } catch {
        // Fallback below
      }
      return decodeUtf8OrLatin1(payload).replace(/\0+$/g, "").trim();
    }
    if (prefix === "\0\0\0\0\0\0\0\0") {
      return decodeUtf8OrLatin1(rawBytes.subarray(8)).replace(/\0+$/g, "").trim();
    }
  }
  return decodeUtf8OrLatin1(rawBytes).replace(/\0+$/g, "").trim();
}

function parseTiffExif(rawTiffBytes) {
  const fields = {};
  let bytes = toUint8Array(rawTiffBytes);
  if (bytes.length >= 6 && decodeAscii(bytes, 0, 6) === "Exif\0\0") {
    bytes = bytes.subarray(6);
  }
  if (bytes.length < 8) return fields;

  const endian = decodeAscii(bytes, 0, 2);
  let littleEndian;
  if (endian === "II") littleEndian = true;
  else if (endian === "MM") littleEndian = false;
  else return fields;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, littleEndian) !== 42) return fields;

  const readIfd = (ifdOffset) => {
    if (!ifdOffset || ifdOffset + 2 > bytes.length) return;
    const count = view.getUint16(ifdOffset, littleEndian);
    let exifSubIfdOffset = 0;

    for (let i = 0; i < count; i++) {
      const entryOff = ifdOffset + 2 + i * 12;
      if (entryOff + 12 > bytes.length) break;
      const tag = view.getUint16(entryOff, littleEndian);
      const type = view.getUint16(entryOff + 2, littleEndian);
      const valueCount = view.getUint32(entryOff + 4, littleEndian);

      if (tag === 0x8769) {
        exifSubIfdOffset = view.getUint32(entryOff + 8, littleEndian);
        continue;
      }

      const typeSizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
      const byteSize = (typeSizes[type] || 1) * valueCount;
      if (byteSize <= 0 || byteSize > MAX_DECOMPRESSED_BYTES) continue;

      let valueBytes;
      if (byteSize <= 4) {
        valueBytes = bytes.subarray(entryOff + 8, entryOff + 8 + byteSize);
      } else {
        const valOff = view.getUint32(entryOff + 8, littleEndian);
        if (valOff + byteSize > bytes.length) continue;
        valueBytes = bytes.subarray(valOff, valOff + byteSize);
      }

      if (tag === 0x010e) {
        fields.Description = decodeUtf8OrLatin1(valueBytes).replace(/\0+$/g, "").trim();
      } else if (tag === 0x0131) {
        fields.Software = decodeUtf8OrLatin1(valueBytes).replace(/\0+$/g, "").trim();
      } else if (tag === 0x013b) {
        fields.Artist = decodeUtf8OrLatin1(valueBytes).replace(/\0+$/g, "").trim();
      } else if (tag === 0x9286) {
        fields.UserComment = decodeUserCommentBytes(valueBytes);
      } else if (tag === 0x9c9c) {
        // Windows XPComment (UTF-16LE)
        try {
          fields.XPComment = new TextDecoder("utf-16le").decode(valueBytes).replace(/\0+$/g, "").trim();
        } catch {
          fields.XPComment = decodeUtf8OrLatin1(valueBytes).replace(/\0+$/g, "").trim();
        }
      }
    }

    if (exifSubIfdOffset > 0 && exifSubIfdOffset < bytes.length) {
      readIfd(exifSubIfdOffset);
    }
  };

  const firstIfdOffset = view.getUint32(4, littleEndian);
  readIfd(firstIfdOffset);
  return fields;
}

function unescapeXmlEntities(str) {
  return String(str || "")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseXmpFields(xmlText) {
  const fields = {};
  const text = String(xmlText || "");
  if (!text) return fields;

  const extractTag = (tagRegex) => {
    const m = text.match(tagRegex);
    return m ? unescapeXmlEntities(m[1]).trim() : "";
  };

  const desc =
    extractTag(/<dc:description[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i) ||
    extractTag(/dc:description="([^"]+)"/i);
  const comment =
    extractTag(/<exif:UserComment[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i) ||
    extractTag(/exif:UserComment="([^"]+)"/i) ||
    extractTag(/<nai:Comment[^>]*>([\s\S]*?)<\/nai:Comment>/i);
  const software =
    extractTag(/<xmp:CreatorTool[^>]*>([\s\S]*?)<\/xmp:CreatorTool>/i) ||
    extractTag(/xmp:CreatorTool="([^"]+)"/i) ||
    extractTag(/<tiff:Software[^>]*>([\s\S]*?)<\/tiff:Software>/i) ||
    extractTag(/tiff:Software="([^"]+)"/i);
  const source =
    extractTag(/<dc:source[^>]*>([\s\S]*?)<\/dc:source>/i) ||
    extractTag(/dc:source="([^"]+)"/i);

  if (desc) fields.Description = desc;
  if (comment) fields.UserComment = comment;
  if (software) fields.Software = software;
  if (source) fields.Source = source;
  return fields;
}

// ─── Stage 1: Binary Chunk Walkers (PNG / WebP / JPEG) ────────────────────

async function extractPngChunks(bytes) {
  const fields = {};
  let sourceChannel = "png-text";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = decodeAscii(bytes, offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    const chunkData = bytes.subarray(dataStart, dataEnd);

    if (type === "tEXt") {
      const nul = chunkData.indexOf(0);
      if (nul > 0) {
        const key = decodeAscii(chunkData, 0, nul);
        const val = decodeUtf8OrLatin1(chunkData.subarray(nul + 1));
        fields[key] = val;
      }
    } else if (type === "zTXt") {
      const nul = chunkData.indexOf(0);
      if (nul > 0 && nul + 2 <= chunkData.length) {
        const key = decodeAscii(chunkData, 0, nul);
        const compMethod = chunkData[nul + 1];
        if (compMethod === 0) {
          try {
            const inflated = await decompressWithLimit(chunkData.subarray(nul + 2), "deflate");
            fields[key] = decodeUtf8OrLatin1(inflated);
            sourceChannel = "png-ztxt";
          } catch {
            // Skip malformed zTXt chunk
          }
        }
      }
    } else if (type === "iTXt") {
      const nul1 = chunkData.indexOf(0);
      if (nul1 > 0 && nul1 + 3 <= chunkData.length) {
        const key = decodeAscii(chunkData, 0, nul1);
        const compFlag = chunkData[nul1 + 1];
        const compMethod = chunkData[nul1 + 2];
        const nul2 = chunkData.indexOf(0, nul1 + 3);
        const nul3 = nul2 >= 0 ? chunkData.indexOf(0, nul2 + 1) : -1;
        if (nul3 >= 0) {
          const textBytes = chunkData.subarray(nul3 + 1);
          try {
            if (compFlag === 1 && compMethod === 0) {
              const inflated = await decompressWithLimit(textBytes, "deflate");
              fields[key] = decodeUtf8OrLatin1(inflated);
            } else {
              fields[key] = decodeUtf8OrLatin1(textBytes);
            }
            sourceChannel = "png-itxt";
          } catch {
            // Skip malformed iTXt chunk
          }
        }
      }
    } else if (type === "eXIf") {
      const exif = parseTiffExif(chunkData);
      Object.assign(fields, exif);
      if (Object.keys(exif).length > 0 && Object.keys(fields).length === Object.keys(exif).length) {
        sourceChannel = "png-exif";
      }
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4; // skip 4-byte CRC
  }

  return { fields, sourceChannel };
}

function extractWebpChunks(bytes) {
  const fields = {};
  let sourceChannel = "webp-exif";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const fourcc = decodeAscii(bytes, offset, offset + 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > bytes.length) break;

    const chunkData = bytes.subarray(dataStart, dataEnd);
    if (fourcc === "EXIF") {
      const exif = parseTiffExif(chunkData);
      Object.assign(fields, exif);
      sourceChannel = "webp-exif";
    } else if (fourcc === "XMP ") {
      const xmp = parseXmpFields(decodeUtf8OrLatin1(chunkData));
      for (const [k, v] of Object.entries(xmp)) {
        if (!fields[k]) fields[k] = v;
      }
      if (!fields.UserComment && Object.keys(xmp).length > 0) {
        sourceChannel = "webp-xmp";
      }
    }

    offset = dataEnd + (chunkSize & 1);
  }

  return { fields, sourceChannel };
}

function extractJpegChunks(bytes) {
  const fields = {};
  let sourceChannel = "jpeg-exif";
  let i = 2;

  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2 || i + 2 + segLen > bytes.length) break;

    const payload = bytes.subarray(i + 4, i + 2 + segLen);
    if (marker === 0xe1) {
      const head6 = decodeAscii(payload, 0, Math.min(6, payload.length));
      if (head6 === "Exif\0\0") {
        Object.assign(fields, parseTiffExif(payload));
        sourceChannel = "jpeg-exif";
      } else {
        const xmpHeader = "http://ns.adobe.com/xap/1.0/\0";
        if (payload.length > xmpHeader.length && decodeAscii(payload, 0, xmpHeader.length) === xmpHeader) {
          const xmp = parseXmpFields(decodeUtf8OrLatin1(payload.subarray(xmpHeader.length)));
          for (const [k, v] of Object.entries(xmp)) {
            if (!fields[k]) fields[k] = v;
          }
          if (!fields.UserComment && Object.keys(xmp).length > 0) {
            sourceChannel = "jpeg-xmp";
          }
        }
      }
    } else if (marker === 0xfe) {
      const com = decodeUtf8OrLatin1(payload).trim();
      if (com && !fields.Comment && !fields.parameters) {
        fields.JPEGComment = com;
      }
    }

    i += 2 + segLen;
  }

  return { fields, sourceChannel };
}

// ─── Bit-Exact Pure-JS PNG IDAT RGBA Decoder (Immune to Canvas LSB Noise) ──

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes non-interlaced 8-bit RGB/RGBA PNG IDAT scanlines directly to exact RGBA bytes,
 * avoiding browser Canvas2D anti-fingerprinting noise or alpha premultiplication that
 * otherwise corrupts NovelAI stealth alpha LSBs.
 */
async function decodePngRgbaExact(bytes) {
  if (bytes.length < 33 || !PNG_SIGNATURE.every((b, idx) => bytes[idx] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatParts = [];
  let totalIdat = 0;

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = decodeAscii(bytes, offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    if (type === "IHDR" && length >= 13) {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      interlace = bytes[dataStart + 12];
    } else if (type === "IDAT") {
      idatParts.push(bytes.subarray(dataStart, dataEnd));
      totalIdat += length;
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  // Only handle standard 8-bit non-interlaced RGB (2) or RGBA (6) PNGs
  if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    return null;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const expectedRawSize = height * (stride + 1);
  if (expectedRawSize > MAX_PNG_PIXEL_BYTES || totalIdat === 0) return null;

  const idatConcat = new Uint8Array(totalIdat);
  let p = 0;
  for (const part of idatParts) {
    idatConcat.set(part, p);
    p += part.byteLength;
  }

  let raw;
  try {
    raw = await decompressWithLimit(idatConcat, "deflate", expectedRawSize + 64);
  } catch {
    return null;
  }
  if (raw.length < expectedRawSize) return null;

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    const prevOff = (y - 1) * stride;

    for (let i = 0; i < stride; i++) {
      const xByte = raw[srcOff + i];
      const a = i >= bpp ? recon[dstOff + i - bpp] : 0;
      const b = y > 0 ? recon[prevOff + i] : 0;
      const c = y > 0 && i >= bpp ? recon[prevOff + i - bpp] : 0;

      let val;
      if (filter === 0) val = xByte;
      else if (filter === 1) val = (xByte + a) & 0xff;
      else if (filter === 2) val = (xByte + b) & 0xff;
      else if (filter === 3) val = (xByte + ((a + b) >>> 1)) & 0xff;
      else if (filter === 4) val = (xByte + paethPredictor(a, b, c)) & 0xff;
      else return null;

      recon[dstOff + i] = val;
    }
  }

  if (colorType === 6) {
    return { rgba: recon, width, height };
  }

  // Expand RGB to RGBA (alpha = 255) for stealth_rgb* support
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { rgba, width, height };
}

// ─── Stage 2: NovelAI Stealth Alpha-Channel LSB Decoder ───────────────────

const STEALTH_ALPHA_COMP = "stealth_pngcomp";
const STEALTH_ALPHA_RAW = "stealth_pnginfo";
const STEALTH_RGB_COMP = "stealth_rgbcomp";
const STEALTH_RGB_RAW = "stealth_rgbinfo";

function makeColumnMajorBitReader(rgba, width, height, mode = "alpha") {
  let x = 0;
  let y = 0;
  let c = 0; // 0,1,2 for rgb mode
  const totalBits = width * height * (mode === "rgb" ? 3 : 1);
  let bitsRead = 0;

  function readBit() {
    if (bitsRead >= totalBits) return -1;
    const pixelIdx = (y * width + x) * 4;
    let bit;
    if (mode === "rgb") {
      bit = rgba[pixelIdx + c] & 1;
      c++;
      if (c >= 3) {
        c = 0;
        y++;
        if (y >= height) {
          y = 0;
          x++;
        }
      }
    } else {
      bit = rgba[pixelIdx + 3] & 1;
      y++;
      if (y >= height) {
        y = 0;
        x++;
      }
    }
    bitsRead++;
    return bit;
  }

  function readBytes(byteCount) {
    if (bitsRead + byteCount * 8 > totalBits) return null;
    const out = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      let b = 0;
      for (let bitIdx = 0; bitIdx < 8; bitIdx++) {
        const bit = readBit();
        if (bit < 0) return null;
        b = (b << 1) | bit;
      }
      out[i] = b;
    }
    return out;
  }

  return { readBytes, getRemainingBits: () => totalBits - bitsRead };
}

/**
 * Extracts NovelAI stealth metadata embedded in RGBA alpha (or RGB) channel LSBs.
 * Returns `{ fields, sourceChannel: "stealth-alpha" }` or `null` if no valid header.
 */
export async function extractStealthAlphaMetadata(rgba, width, height) {
  if (!rgba || !width || !height || rgba.length < width * height * 4) return null;

  for (const mode of ["alpha", "rgb"]) {
    const reader = makeColumnMajorBitReader(rgba, width, height, mode);
    const sigBytes = reader.readBytes(15);
    if (!sigBytes) continue;
    const sig = decodeAscii(sigBytes);

    const isValidAlpha =
      mode === "alpha" && (sig === STEALTH_ALPHA_COMP || sig === STEALTH_ALPHA_RAW);
    const isValidRgb =
      mode === "rgb" && (sig === STEALTH_RGB_COMP || sig === STEALTH_RGB_RAW);
    if (!isValidAlpha && !isValidRgb) continue;

    const lenBytes = reader.readBytes(4);
    if (!lenBytes) continue;
    const lenView = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength);
    const bitLen = lenView.getUint32(0, false);
    const byteLen = Math.floor(bitLen / 8);

    if (byteLen <= 0 || byteLen > MAX_DECOMPRESSED_BYTES || bitLen > reader.getRemainingBits()) {
      continue;
    }

    const payloadBytes = reader.readBytes(byteLen);
    if (!payloadBytes) continue;

    let decodedText = "";
    try {
      if (sig.endsWith("comp")) {
        const inflated = await decompressWithLimit(payloadBytes, "gzip");
        decodedText = decodeUtf8OrLatin1(inflated);
      } else {
        decodedText = decodeUtf8OrLatin1(payloadBytes);
      }
    } catch {
      continue;
    }

    const trimmed = decodedText.trim();
    if (!trimmed) continue;

    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        // Wrapper form: { Description, Software, Source, Comment, Title }
        if (parsed.Comment !== undefined || parsed.Description !== undefined || parsed.Software !== undefined) {
          const fields = {};
          for (const [k, v] of Object.entries(parsed)) {
            fields[k] = typeof v === "string" ? v : JSON.stringify(v);
          }
          return {
            fields,
            sourceChannel: mode === "rgb" ? "stealth-rgb" : "stealth-alpha",
          };
        }
        // Direct Comment JSON form: { prompt, uc, steps, scale, v4_prompt, ... }
        return {
          fields: {
            Software: "NovelAI",
            Comment: trimmed,
          },
          sourceChannel: mode === "rgb" ? "stealth-rgb" : "stealth-alpha",
        };
      }
    } catch {
      // Non-JSON stealth payload (e.g., A1111 parameters text)
      return {
        fields: { parameters: trimmed },
        sourceChannel: mode === "rgb" ? "stealth-rgb" : "stealth-alpha",
      };
    }
  }

  return null;
}

// ─── Prompt Emphasis Cleaning Helper ──────────────────────────────────────

/**
 * Strips positive emphasis weights & brackets for clean V4.5 / A1111 -> V5 imports,
 * while preserving negative emphasis (-1::tag::), randomizers (||a|b||), and emotes.
 */
export function cleanEmphasisWeights(text) {
  let out = String(text || "");
  if (!out.trim()) return out;

  // 1. Unwrap positive numeric weights: e.g. `1.4::foo, bar::` or `0.6::artist:name ::`
  // Keep negative weights like `-1::hat::` or `-::hat::` intact!
  out = out.replace(/(^|[^-\d.])(?:\d+(?:\.\d+)?)::\s*([\s\S]*?)\s*::/g, (_, prefix, inner) => {
    return `${prefix}${inner.trim()}`;
  });

  // 2. Unwrap nested NovelAI curly/square brackets `{tag}` and `[tag]`
  let prev = "";
  let guard = 0;
  while (out !== prev && guard < 12) {
    prev = out;
    out = out
      .replace(/\{([^{}]+)\}/g, "$1")
      .replace(/\[([^\[\]]+)\]/g, "$1");
    guard++;
  }

  // 3. Unwrap A1111 weighted parens `(tag:1.3)` -> `tag` (preserve Danbooru disambiguators like `miku (vocaloid)`)
  out = out.replace(/\(([^():]+):\s*-?\d+(?:\.\d+)?\)/g, "$1");

  // Clean accidental double spaces/commas
  return out
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*,+/g, ", ")
    .trim();
}

/**
 * Converts A1111 `(tag:1.3)` emphasis syntax to NovelAI numeric `1.3::tag::` syntax.
 */
export function convertA1111WeightsToNovelAi(text) {
  let out = String(text || "");
  if (!out.trim()) return out;
  out = out.replace(/\(([^():]+):\s*(-?\d+(?:\.\d+)?)\)/g, (_, body, weight) => {
    const cleanBody = body.trim();
    const trailingSpace = /[0-9.]$/.test(cleanBody) ? " " : "";
    return `${weight}::${cleanBody}${trailingSpace}::`;
  });
  return out.trim();
}

// ─── Normalizers ──────────────────────────────────────────────────────────

function tryParseJson(str) {
  if (typeof str !== "string") return null;
  const trimmed = str.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function mapDimensionsToNovelAiPreset(width, height) {
  if (!width || !height || width <= 0 || height <= 0) {
    return { aspectRatio: "2:3", resolution: "Normal", exact: false };
  }

  const tiers = ["Small", "Normal", "Large", "Wallpaper"];
  for (const res of tiers) {
    for (const ar of NOVELAI_RATIOS) {
      const d = resolveNovelAiDimensions(ar, res);
      if (d.width === width && d.height === height) {
        return { aspectRatio: ar, resolution: res, exact: true, mappedWidth: d.width, mappedHeight: d.height };
      }
    }
  }

  // Nearest aspect ratio by log-ratio distance
  const targetRatio = width / height;
  let bestAr = "2:3";
  let bestArDist = Infinity;
  for (const ar of NOVELAI_RATIOS) {
    const [rw, rh] = ar.split(":").map(Number);
    const dist = Math.abs(Math.log(targetRatio / (rw / rh)));
    if (dist < bestArDist) {
      bestArDist = dist;
      bestAr = ar;
    }
  }

  const pixels = width * height;
  let bestRes = "Normal";
  if (pixels <= 560_000) bestRes = "Small";
  else if (pixels <= 1_150_000) bestRes = "Normal";
  else if (pixels <= 2_300_000) bestRes = "Large";
  else bestRes = "Wallpaper";

  const mapped = resolveNovelAiDimensions(bestAr, bestRes);
  return {
    aspectRatio: bestAr,
    resolution: bestRes,
    exact: false,
    mappedWidth: mapped.width,
    mappedHeight: mapped.height,
  };
}

function normalizeSampler(raw) {
  if (!raw) return "k_euler_ancestral";
  const key = String(raw).trim().toLowerCase();
  return SAMPLER_MAP[key] || "k_euler_ancestral";
}

function normalizeNoiseSchedule(raw) {
  if (!raw) return "karras";
  const key = String(raw).trim().toLowerCase();
  if (VALID_NOISE_SCHEDULES.has(key)) return key;
  return "karras";
}

function normalizeUcPreset(raw) {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 4) {
    return raw;
  }
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "0" || s.includes("heavy")) return 0;
  if (s === "1" || s.includes("light")) return 1;
  if (s === "2" || s.includes("furry")) return 2;
  if (s === "3" || s.includes("human")) return 3;
  if (s === "4" || s === "none" || s.includes("no default")) return 4;
  return 1;
}

function inferNovelAiModel(sourceStr, commentObj) {
  const src = String(sourceStr || "");
  const modelHint = String(commentObj?.model || commentObj?.actual_model || "");
  const combined = `${src} ${modelHint}`.trim();

  if (/nai-diffusion-5-curated|V5\b.*curated/i.test(combined)) {
    return {
      format: "novelai-v5",
      formatLabel: "NovelAI Diffusion V5 Curated",
      modelId: "nai-diffusion-5-curated",
    };
  }
  if (/nai-diffusion-5-full-medium|V5\b.*medium/i.test(combined)) {
    return {
      format: "novelai-v5",
      formatLabel: "NovelAI Diffusion V5 Medium (14-Step)",
      modelId: "nai-diffusion-5-full-medium",
    };
  }
  if (/nai-diffusion-5|Diffusion\s+V5\b|NAI\s*V5\b/i.test(combined) || Number(commentObj?.params_version) >= 4) {
    return {
      format: "novelai-v5",
      formatLabel: "NovelAI Diffusion V5 Full",
      modelId: "nai-diffusion-5-full",
    };
  }
  if (/nai-diffusion-4-5-curated|V4\.5\b.*curated/i.test(combined)) {
    return {
      format: "novelai-v4.5",
      formatLabel: "NovelAI Diffusion V4.5 Curated",
      modelId: "nai-diffusion-4-5-curated",
    };
  }
  if (/nai-diffusion-4-5|V4\.5\b/i.test(combined)) {
    return {
      format: "novelai-v4.5",
      formatLabel: "NovelAI Diffusion V4.5 Full",
      modelId: "nai-diffusion-4-5-full",
    };
  }
  if (/V4\b|nai-diffusion-4/i.test(combined) || commentObj?.v4_prompt) {
    return {
      format: "novelai-v4",
      formatLabel: "NovelAI Diffusion V4",
      modelId: "nai-diffusion-4-5-full",
    };
  }
  return {
    format: "novelai-v3",
    formatLabel: "NovelAI Diffusion (Legacy V3)",
    modelId: "nai-diffusion-5-full",
  };
}

function stripKnownUcPresetPrefix(ucString, ucPreset) {
  let text = String(ucString || "").trim();
  if (!text || ucPreset === 4) return text;

  const lower = text.toLowerCase();
  // Some NovelAI exports prepend `nsfw, ` before the preset
  const withoutLeadingNsfw = lower.startsWith("nsfw, ") ? text.slice(6).trim() : text;
  const hasLeadingNsfw = lower.startsWith("nsfw, ");

  for (const prefix of NOVELAI_UC_PRESET_PREFIXES) {
    const candidate = withoutLeadingNsfw.toLowerCase();
    if (candidate === prefix.toLowerCase()) {
      return hasLeadingNsfw ? "nsfw" : "";
    }
    if (candidate.startsWith(`${prefix.toLowerCase()},`)) {
      const remainder = withoutLeadingNsfw.slice(prefix.length + 1).trim();
      return hasLeadingNsfw ? (remainder ? `nsfw, ${remainder}` : "nsfw") : remainder;
    }
  }
  return text;
}

function stripAutoAppendedV5Suffixes(promptText, qualityToggle) {
  let text = String(promptText || "").trim();
  let autoTextBlock = false;
  let transparentBg = false;

  // NovelAI frontend uses exact mixed-case `teXt:` to mark auto-extracted quoted text blocks
  const autoTextMatch = text.match(/(?:\r?\n|\s)+teXt:[\s\S]*$/);
  if (autoTextMatch) {
    autoTextBlock = true;
    text = text.slice(0, autoTextMatch.index).trim();
  }

  // Strip known Quality Tags suffix ONLY when qualityToggle was enabled so we don't duplicate
  if (qualityToggle) {
    const lower = text.toLowerCase();
    for (const suffix of NOVELAI_QUALITY_SUFFIXES) {
      if (lower.endsWith(suffix)) {
        text = text.slice(0, text.length - suffix.length).trim();
        break;
      }
    }
  }

  if (/(?:^|,\s*)transparent background(?:$|,)/i.test(text)) {
    transparentBg = true;
  }

  return { text, autoTextBlock, transparentBg };
}

function normalizeNovelAiMetadata(fields, commentObj, dims, sourceChannel) {
  const warnings = [];
  const sourceStr = fields.Source || "";
  const modelInfo = inferNovelAiModel(sourceStr, commentObj);

  const v4Prompt = commentObj?.v4_prompt;
  const v4Neg = commentObj?.v4_negative_prompt;

  const rawBasePrompt =
    (typeof v4Prompt?.caption?.base_caption === "string" && v4Prompt.caption.base_caption) ||
    (typeof commentObj?.prompt === "string" && commentObj.prompt) ||
    (typeof fields.Description === "string" && fields.Description) ||
    "";

  const rawUc =
    (typeof v4Neg?.caption?.base_caption === "string" && v4Neg.caption.base_caption) ||
    (typeof commentObj?.uc === "string" && commentObj.uc) ||
    "";

  const ucPreset = normalizeUcPreset(commentObj?.ucPreset ?? commentObj?.uc_preset ?? 1);
  const qualityToggle =
    commentObj?.qualityToggle !== undefined
      ? Boolean(commentObj.qualityToggle)
      : commentObj?.quality_toggle !== undefined
      ? Boolean(commentObj.quality_toggle)
      : true;

  const { text: cleanedBasePrompt, autoTextBlock, transparentBg } = stripAutoAppendedV5Suffixes(
    rawBasePrompt,
    qualityToggle
  );
  const cleanedUc = stripKnownUcPresetPrefix(rawUc, ucPreset);

  // Extract multi-character prompts & coordinates cleanly (never coerce 0 to 0.5!)
  const charCaps = Array.isArray(v4Prompt?.caption?.char_captions)
    ? v4Prompt.caption.char_captions
    : [];
  const negCharCaps = Array.isArray(v4Neg?.caption?.char_captions)
    ? v4Neg.caption.char_captions
    : [];

  const characters = charCaps.map((ch, idx) => {
    const center = Array.isArray(ch?.centers) && ch.centers[0] ? ch.centers[0] : null;
    const rawX = center && center.x !== undefined && center.x !== null ? Number(center.x) : 0.5;
    const rawY = center && center.y !== undefined && center.y !== null ? Number(center.y) : 0.5;
    const x = Number.isFinite(rawX) ? Math.max(0, Math.min(1, Math.round(rawX * 100) / 100)) : 0.5;
    const y = Number.isFinite(rawY) ? Math.max(0, Math.min(1, Math.round(rawY * 100) / 100)) : 0.5;
    const negEntry = negCharCaps[idx];
    return {
      prompt: typeof ch?.char_caption === "string" ? ch.char_caption.trim() : "",
      uc: typeof negEntry?.char_caption === "string" ? negEntry.char_caption.trim() : "",
      x,
      y,
    };
  }).filter((c) => c.prompt.length > 0 || c.uc.length > 0);

  const useCoords =
    typeof v4Prompt?.use_coords === "boolean"
      ? v4Prompt.use_coords
      : characters.length > 0;

  const width = Number(commentObj?.width) || dims.width || null;
  const height = Number(commentObj?.height) || dims.height || null;
  const dimMap = mapDimensionsToNovelAiPreset(width, height);
  if (width && height && !dimMap.exact) {
    warnings.push(
      `Image dimensions ${width}×${height} mapped to closest preset ${dimMap.aspectRatio} ${dimMap.resolution} (${dimMap.mappedWidth}×${dimMap.mappedHeight}).`
    );
  }

  const rawSteps = Number(commentObj?.steps);
  const steps = Number.isFinite(rawSteps) ? Math.max(1, Math.min(50, Math.round(rawSteps))) : 28;
  const rawScale = Number(commentObj?.scale);
  const scale = Number.isFinite(rawScale)
    ? Math.max(0, Math.min(15, Math.round(rawScale * 10) / 10))
    : 5.0;
  const rawRescale = Number(commentObj?.cfg_rescale ?? commentObj?.cfgRescale);
  const cfgRescale = Number.isFinite(rawRescale)
    ? Math.max(0, Math.min(1, Math.round(rawRescale * 100) / 100))
    : 0;
  const rawSeed = commentObj?.seed;
  const seed =
    rawSeed !== undefined && rawSeed !== null && rawSeed !== "" && Number.isFinite(Number(rawSeed))
      ? Math.trunc(Number(rawSeed))
      : null;

  const sampler = normalizeSampler(commentObj?.sampler);
  const noiseSchedule = normalizeNoiseSchedule(
    commentObj?.noise_schedule ?? commentObj?.noiseSchedule
  );
  const varietyPlus = Boolean(
    commentObj?.skip_cfg_above_sigma && Number(commentObj.skip_cfg_above_sigma) > 0
  );

  if (modelInfo.format === "novelai-v4.5" || modelInfo.format === "novelai-v4" || modelInfo.format === "novelai-v3") {
    warnings.push(
      `${modelInfo.formatLabel} prompt detected — enable "Clean Emphasis Weights" if porting weights to V5.`
    );
  }
  if (sourceChannel === "stealth-alpha" || sourceChannel === "stealth-rgb") {
    warnings.push("Recovered via NovelAI stealth alpha-channel signature (standard text chunks were absent).");
  }

  return {
    detected: true,
    format: modelInfo.format,
    formatLabel: modelInfo.formatLabel,
    sourceChannel,
    dimensions: { width, height },
    provider: "novelai",
    model: modelInfo.modelId,
    rawSource: sourceStr || fields.Software || "NovelAI",
    positivePrompt: cleanedBasePrompt,
    negativePrompt: cleanedUc,
    characters,
    useCoords,
    seed,
    suggestCleanWeights: modelInfo.format !== "novelai-v5",
    settings: {
      provider: "novelai",
      model: modelInfo.modelId,
      aspectRatio: dimMap.aspectRatio,
      resolution: dimMap.resolution,
      width,
      height,
      steps,
      scale,
      cfgRescale,
      sampler,
      noiseSchedule,
      ucPreset,
      qualityToggle,
      varietyPlus,
      transparentBg,
      autoTextBlock,
    },
    warnings,
    rawFields: {
      Software: fields.Software || null,
      Source: fields.Source || null,
      Title: fields.Title || null,
      Comment: commentObj,
    },
  };
}

function parseA1111Parameters(paramText, dims, sourceChannel) {
  const text = String(paramText || "").trim();
  if (!text) return null;

  const lines = text.split(/\r?\n/);
  let negIdx = -1;
  let kvIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    if (negIdx === -1 && /^Negative prompt:\s*/i.test(lines[i])) {
      negIdx = i;
    }
    if (/^Steps:\s*\d+/i.test(lines[i])) {
      kvIdx = i;
    }
  }

  // Must look like an A1111 parameters block (has Steps: or Negative prompt:)
  if (kvIdx === -1 && negIdx === -1) return null;

  const posEnd = negIdx !== -1 ? negIdx : kvIdx !== -1 ? kvIdx : lines.length;
  const positivePrompt = lines.slice(0, posEnd).join("\n").trim();

  let negativePrompt = "";
  if (negIdx !== -1) {
    const negEnd = kvIdx !== -1 && kvIdx > negIdx ? kvIdx : lines.length;
    const negLines = lines.slice(negIdx, negEnd);
    negLines[0] = negLines[0].replace(/^Negative prompt:\s*/i, "");
    negativePrompt = negLines.join("\n").trim();
  }

  const kvLine = kvIdx !== -1 ? lines.slice(kvIdx).join(", ") : "";
  const kv = {};
  // Parse comma-separated `Key: Value` pairs respecting double-quoted values
  const pairRe = /([^:,]+):\s*("(?:[^"\\]|\\.)*"|[^,]*)(?:,\s*|$)/g;
  let m;
  while ((m = pairRe.exec(kvLine)) !== null) {
    const k = m[1].trim().toLowerCase();
    const v = m[2].trim().replace(/^"(.*)"$/, "$1");
    kv[k] = v;
  }

  const sizeMatch = (kv.size || "").match(/(\d+)\s*x\s*(\d+)/i);
  const width = sizeMatch ? Number(sizeMatch[1]) : dims.width || null;
  const height = sizeMatch ? Number(sizeMatch[2]) : dims.height || null;
  const dimMap = mapDimensionsToNovelAiPreset(width, height);

  const steps = Number.isFinite(Number(kv.steps))
    ? Math.max(1, Math.min(50, Math.round(Number(kv.steps))))
    : null;
  const scale = Number.isFinite(Number(kv["cfg scale"]))
    ? Math.max(0, Math.min(15, Math.round(Number(kv["cfg scale"]) * 10) / 10))
    : null;
  const seed =
    kv.seed !== undefined && Number.isFinite(Number(kv.seed)) ? Math.trunc(Number(kv.seed)) : null;

  const warnings = [
    "Automatic1111 / Forge prompt detected — A1111 (tag:1.3) syntax does not apply natively in NovelAI; enable Clean Emphasis Weights if importing into NovelAI V5.",
  ];

  return {
    detected: true,
    format: "a1111",
    formatLabel: kv.model ? `A1111 / Forge (${kv.model})` : "Automatic1111 / Forge",
    sourceChannel,
    dimensions: { width, height },
    provider: null,
    model: null,
    rawSource: kv.model || "Automatic1111",
    positivePrompt,
    negativePrompt,
    characters: [],
    useCoords: false,
    seed,
    suggestCleanWeights: true,
    settings: {
      provider: null,
      model: null,
      aspectRatio: dimMap.aspectRatio,
      resolution: dimMap.resolution,
      width,
      height,
      steps,
      scale,
      cfgRescale: 0,
      sampler: kv.sampler ? normalizeSampler(kv.sampler) : null,
      noiseSchedule: kv["schedule type"] ? normalizeNoiseSchedule(kv["schedule type"]) : null,
      ucPreset: null,
      qualityToggle: null,
      varietyPlus: false,
      transparentBg: false,
      autoTextBlock: false,
    },
    warnings,
    rawFields: { parameters: text, parsedKv: kv },
  };
}

function parseComfyUiGraph(promptGraphObj, dims, sourceChannel) {
  if (!promptGraphObj || typeof promptGraphObj !== "object" || Array.isArray(promptGraphObj)) {
    return null;
  }

  const nodes = Object.entries(promptGraphObj);
  if (nodes.length === 0) return null;

  // Verify this looks like a ComfyUI prompt graph (nodes have class_type & inputs)
  const validNodeCount = nodes.filter(
    ([, n]) => n && typeof n === "object" && typeof n.class_type === "string"
  ).length;
  if (validNodeCount === 0) return null;

  const resolveTextFromNode = (ref, depth = 0) => {
    if (depth > 8 || !ref) return "";
    if (typeof ref === "string") return ref.trim();
    if (Array.isArray(ref) && ref.length >= 1) {
      const target = promptGraphObj[String(ref[0])];
      if (!target || typeof target !== "object") return "";
      const inp = target.inputs || {};
      if (typeof inp.text === "string") return inp.text.trim();
      if (typeof inp.string === "string") return inp.string.trim();
      if (typeof inp.prompt === "string") return inp.prompt.trim();
      if (typeof inp.text_g === "string" || typeof inp.text_l === "string") {
        return [inp.text_g, inp.text_l].filter(Boolean).join(", ").trim();
      }
      for (const key of ["conditioning", "conditioning_1", "text", "string"]) {
        if (Array.isArray(inp[key])) {
          const nested = resolveTextFromNode(inp[key], depth + 1);
          if (nested) return nested;
        }
      }
    }
    return "";
  };

  let positivePrompt = "";
  let negativePrompt = "";
  let steps = null;
  let scale = null;
  let seed = null;
  let sampler = null;
  let noiseSchedule = null;
  let width = dims.width || null;
  let height = dims.height || null;
  let modelName = "";

  for (const [, node] of nodes) {
    if (!node || typeof node !== "object") continue;
    const cls = String(node.class_type || "");
    const inp = node.inputs || {};

    if (/KSampler|SamplerCustom/i.test(cls)) {
      if (steps === null && Number.isFinite(Number(inp.steps))) {
        steps = Math.max(1, Math.min(50, Math.round(Number(inp.steps))));
      }
      if (scale === null && Number.isFinite(Number(inp.cfg))) {
        scale = Math.max(0, Math.min(15, Math.round(Number(inp.cfg) * 10) / 10));
      }
      const rawSeed = inp.seed ?? inp.noise_seed;
      if (seed === null && rawSeed !== undefined && Number.isFinite(Number(rawSeed))) {
        seed = Math.trunc(Number(rawSeed));
      }
      if (!sampler && typeof inp.sampler_name === "string") {
        sampler = normalizeSampler(inp.sampler_name);
      }
      if (!noiseSchedule && typeof inp.scheduler === "string") {
        noiseSchedule = normalizeNoiseSchedule(inp.scheduler);
      }
      if (!positivePrompt && inp.positive) {
        positivePrompt = resolveTextFromNode(inp.positive);
      }
      if (!negativePrompt && inp.negative) {
        negativePrompt = resolveTextFromNode(inp.negative);
      }
    }

    if (/Empty.*LatentImage/i.test(cls)) {
      if (Number.isFinite(Number(inp.width))) width = Number(inp.width);
      if (Number.isFinite(Number(inp.height))) height = Number(inp.height);
    }

    if (/CheckpointLoader|UNETLoader|DiffusionModelLoader/i.test(cls)) {
      modelName = modelName || String(inp.ckpt_name || inp.unet_name || "");
    }
  }

  // Fallback: collect CLIPTextEncode nodes if no KSampler link was traced
  if (!positivePrompt) {
    const textNodes = nodes
      .map(([, n]) => n)
      .filter((n) => n && /CLIPTextEncode/i.test(n.class_type || "") && typeof n.inputs?.text === "string");
    if (textNodes[0]) positivePrompt = textNodes[0].inputs.text.trim();
    if (textNodes[1] && !negativePrompt) negativePrompt = textNodes[1].inputs.text.trim();
  }

  if (!positivePrompt && !negativePrompt && steps === null && seed === null) {
    return null;
  }

  const dimMap = mapDimensionsToNovelAiPreset(width, height);
  return {
    detected: true,
    format: "comfyui",
    formatLabel: modelName ? `ComfyUI (${modelName})` : "ComfyUI Workflow",
    sourceChannel,
    dimensions: { width, height },
    provider: null,
    model: null,
    rawSource: modelName || "ComfyUI",
    positivePrompt,
    negativePrompt,
    characters: [],
    useCoords: false,
    seed,
    suggestCleanWeights: false,
    settings: {
      provider: null,
      model: null,
      aspectRatio: dimMap.aspectRatio,
      resolution: dimMap.resolution,
      width,
      height,
      steps,
      scale,
      cfgRescale: 0,
      sampler,
      noiseSchedule,
      ucPreset: null,
      qualityToggle: null,
      varietyPlus: false,
      transparentBg: false,
      autoTextBlock: false,
    },
    warnings: [],
    rawFields: { prompt: promptGraphObj },
  };
}

/**
 * Normalizes extracted raw chunk fields into a structured ParsedImageMetadata object.
 */
export function normalizeExtractedFields(fields = {}, dims = {}, sourceChannel = "png-text") {
  if (!fields || Object.keys(fields).length === 0) {
    return {
      detected: false,
      format: null,
      formatLabel: "No generation metadata found",
      sourceChannel: null,
      dimensions: { width: dims.width || null, height: dims.height || null },
      provider: null,
      model: null,
      rawSource: null,
      positivePrompt: "",
      negativePrompt: "",
      characters: [],
      useCoords: false,
      seed: null,
      suggestCleanWeights: false,
      settings: null,
      warnings: [],
      rawFields: {},
    };
  }

  // 1. Check NovelAI (Comment JSON, UserComment JSON, or Software === "NovelAI")
  const candidateJsonStr =
    fields.Comment || fields.UserComment || fields.XPComment || fields.JPEGComment || "";
  const candidateJson = tryParseJson(candidateJsonStr);

  // Some WebP EXIF UserComment wrappers store { Comment: "{...}", Description, Software, Source }
  if (candidateJson && typeof candidateJson === "object" && !Array.isArray(candidateJson)) {
    if (
      typeof candidateJson.Comment === "string" ||
      (candidateJson.Comment && typeof candidateJson.Comment === "object")
    ) {
      const innerComment =
        typeof candidateJson.Comment === "string"
          ? tryParseJson(candidateJson.Comment)
          : candidateJson.Comment;
      if (innerComment) {
        const mergedFields = {
          ...fields,
          Description: candidateJson.Description || fields.Description,
          Software: candidateJson.Software || fields.Software,
          Source: candidateJson.Source || fields.Source,
          Title: candidateJson.Title || fields.Title,
        };
        return normalizeNovelAiMetadata(mergedFields, innerComment, dims, sourceChannel);
      }
    }

    const looksLikeNovelAi =
      /novelai/i.test(String(fields.Software || "")) ||
      /novelai/i.test(String(fields.Source || "")) ||
      candidateJson.v4_prompt !== undefined ||
      candidateJson.uc !== undefined ||
      candidateJson.ucPreset !== undefined ||
      candidateJson.noise_schedule !== undefined ||
      (candidateJson.prompt !== undefined && candidateJson.steps !== undefined && candidateJson.scale !== undefined);

    if (looksLikeNovelAi) {
      return normalizeNovelAiMetadata(fields, candidateJson, dims, sourceChannel);
    }
  }

  if (/novelai/i.test(String(fields.Software || "")) && fields.Description) {
    return normalizeNovelAiMetadata(fields, {}, dims, sourceChannel);
  }

  // 2. Check Automatic1111 / Forge `parameters` (PNG tEXt/iTXt, WebP/JPEG EXIF UserComment, or JPEG COM)
  const a1111Candidates = [
    fields.parameters,
    fields.UserComment,
    fields.XPComment,
    fields.JPEGComment,
    fields.Description,
  ].filter(Boolean);
  for (const cand of a1111Candidates) {
    const a1111 = parseA1111Parameters(cand, dims, sourceChannel);
    if (a1111) return a1111;
  }

  // 3. Check ComfyUI `prompt` JSON graph
  if (fields.prompt) {
    const comfyObj = tryParseJson(fields.prompt);
    if (comfyObj) {
      const comfy = parseComfyUiGraph(comfyObj, dims, sourceChannel);
      if (comfy) return comfy;
    }
  }
  if (candidateJson) {
    const comfy = parseComfyUiGraph(candidateJson, dims, sourceChannel);
    if (comfy) return comfy;
  }

  // 4. Generic fallback if Description or Prompt text exists
  const fallbackPrompt =
    (typeof fields.Description === "string" && fields.Description.trim()) ||
    (typeof fields.Prompt === "string" && fields.Prompt.trim()) ||
    (typeof fields.UserComment === "string" && fields.UserComment.trim()) ||
    "";

  if (fallbackPrompt) {
    return {
      detected: true,
      format: "generic",
      formatLabel: fields.Software ? `Embedded Metadata (${fields.Software})` : "Embedded Text Metadata",
      sourceChannel,
      dimensions: { width: dims.width || null, height: dims.height || null },
      provider: null,
      model: null,
      rawSource: fields.Software || "Embedded Image Text",
      positivePrompt: fallbackPrompt,
      negativePrompt: "",
      characters: [],
      useCoords: false,
      seed: null,
      suggestCleanWeights: false,
      settings: null,
      warnings: ["Only generic text description was found (no full generation settings)."],
      rawFields: fields,
    };
  }

  return normalizeExtractedFields({}, dims, null);
}

/**
 * Main entry point: parses metadata from binary image bytes (PNG, WebP, JPEG),
 * optionally falling back to an RGBA pixel buffer (or async `decodeRgba` callback)
 * for NovelAI stealth alpha-channel metadata recovery.
 */
export async function parseImageMetadata(inputBytes, { rgba = null, decodeRgba = null } = {}) {
  const bytes = toUint8Array(inputBytes);
  const info = sniffImageFormatAndDimensions(bytes);
  const dims = { width: info.width, height: info.height };

  let extracted = { fields: {}, sourceChannel: null };

  if (info.mimeType === "image/png") {
    extracted = await extractPngChunks(bytes);
  } else if (info.mimeType === "image/webp") {
    extracted = extractWebpChunks(bytes);
  } else if (info.mimeType === "image/jpeg") {
    extracted = extractJpegChunks(bytes);
  }

  const stage1 = normalizeExtractedFields(extracted.fields, dims, extracted.sourceChannel);
  if (stage1.detected) {
    return stage1;
  }

  // Stage 2: Fallback to NovelAI stealth alpha-channel LSB decode (PNG & WebP)
  if (info.mimeType === "image/png" || info.mimeType === "image/webp") {
    let pixelData = rgba;
    let w = dims.width;
    let h = dims.height;

    // For PNG, decode IDAT scanlines directly (100% bit-exact, immune to Canvas anti-fingerprinting LSB noise!)
    if (!pixelData && info.mimeType === "image/png") {
      const exactPng = await decodePngRgbaExact(bytes);
      if (exactPng) {
        pixelData = exactPng.rgba;
        w = exactPng.width;
        h = exactPng.height;
      }
    }

    if (!pixelData && typeof decodeRgba === "function") {
      try {
        const decoded = await decodeRgba(bytes, info.mimeType);
        if (decoded && decoded.rgba && decoded.width > 0 && decoded.height > 0) {
          pixelData = decoded.rgba;
          w = decoded.width;
          h = decoded.height;
        }
      } catch {
        // Ignore browser decode errors
      }
    }

    if (pixelData && w > 0 && h > 0) {
      const stealth = await extractStealthAlphaMetadata(pixelData, w, h);
      if (stealth) {
        const stage2 = normalizeExtractedFields(
          stealth.fields,
          { width: w, height: h },
          stealth.sourceChannel
        );
        if (stage2.detected) return stage2;
      }
    }
  }

  return stage1;
}
