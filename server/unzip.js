/**
 * Zero-dependency ZIP Archive Reader for NovelAI `binary/octet-stream` Responses
 * Parses Central Directory (`0x06054b50` -> `0x02014b50`) so streaming ZIPs with
 * bit-3 data descriptors and both Stored (method 0) and Deflate (method 8) entries
 * extract reliably using built-in `node:zlib` `inflateRawSync`.
 */

import { inflateRawSync } from "node:zlib";

function readU16LE(buf, offset) {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readU32LE(buf, offset) {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function findEocdOffset(bytes) {
  // EOCD record is at least 22 bytes; comment max 65535
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function inferMimeFromExtension(name = "") {
  const lower = name.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/png";
}

/**
 * Extracts image buffers from a NovelAI ZIP response (or direct PNG/WebP binary response).
 * Returns `Array<{ name: string, data: Buffer, mimeType: string }>`.
 */
export function extractImagesFromNovelAiBinary(rawBuffer) {
  const bytes =
    rawBuffer instanceof Uint8Array
      ? Buffer.from(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength)
      : Buffer.from(rawBuffer);

  if (bytes.length < 4) {
    throw new Error("Empty binary response from NovelAI endpoint.");
  }

  // 1. Direct PNG magic bytes (\x89PNG)
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return [{ name: "image_0.png", data: bytes, mimeType: "image/png" }];
  }

  // 2. Direct WebP magic bytes (RIFF....WEBP)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return [{ name: "image_0.webp", data: bytes, mimeType: "image/webp" }];
  }

  // 3. Standard ZIP Archive (PK\x03\x04)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("Unexpected binary payload from NovelAI (neither ZIP nor PNG/WebP).");
  }

  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new Error("Malformed ZIP response from NovelAI (missing EOCD signature).");
  }

  const totalEntries = readU16LE(bytes, eocdOffset + 10);
  const cdOffset = readU32LE(bytes, eocdOffset + 16);

  const extracted = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries && cursor + 46 <= bytes.length; i++) {
    const sig = readU32LE(bytes, cursor);
    if (sig !== 0x02014b50) break;

    const method = readU16LE(bytes, cursor + 10);
    const compressedSize = readU32LE(bytes, cursor + 20);
    const nameLen = readU16LE(bytes, cursor + 28);
    const extraLen = readU16LE(bytes, cursor + 30);
    const commentLen = readU16LE(bytes, cursor + 32);
    const localHeaderOffset = readU32LE(bytes, cursor + 42);

    const name = bytes
      .subarray(cursor + 46, cursor + 46 + nameLen)
      .toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue;
    if (localHeaderOffset + 30 > bytes.length) continue;
    if (readU32LE(bytes, localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = readU16LE(bytes, localHeaderOffset + 26);
    const localExtraLen = readU16LE(bytes, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) continue;

    const slice = bytes.subarray(dataStart, dataEnd);
    let fileBytes;
    if (method === 0) {
      fileBytes = Buffer.from(slice);
    } else if (method === 8) {
      fileBytes = inflateRawSync(slice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} in NovelAI response.`);
    }

    if (/\.(png|webp|jpe?g|svg)$/i.test(name) || fileBytes[0] === 0x89) {
      extracted.push({
        name,
        data: fileBytes,
        mimeType: inferMimeFromExtension(name),
      });
    }
  }

  if (extracted.length === 0) {
    throw new Error("NovelAI ZIP archive contained no extractable image files.");
  }

  return extracted;
}
