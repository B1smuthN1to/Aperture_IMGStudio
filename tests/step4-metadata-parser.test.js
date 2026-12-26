import { describe, test, expect } from "bun:test";
import { deflateSync, gzipSync } from "node:zlib";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  sniffImageFormatAndDimensions,
  parseImageMetadata,
  extractStealthAlphaMetadata,
  cleanEmphasisWeights,
  convertA1111WeightsToNovelAi,
} from "../shared/image-metadata.js";
import { createHistoryStore } from "../server/db.js";

// ─── Binary Fixture Builders ──────────────────────────────────────────────

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const payload = Buffer.from(data);
  const out = Buffer.alloc(12 + payload.length);
  out.writeUInt32BE(payload.length, 0);
  typeBytes.copy(out, 4);
  payload.copy(out, 8);
  const crcBuf = Buffer.concat([typeBytes, payload]);
  out.writeUInt32BE(crc32(crcBuf), 8 + payload.length);
  return out;
}

function makeSyntheticPng({ width = 832, height = 1216, chunks = [] } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idatPayload = deflateSync(Buffer.from([0, 255, 0, 0, 255]));
  return Buffer.concat([
    sig,
    makePngChunk("IHDR", ihdr),
    ...chunks,
    makePngChunk("IDAT", idatPayload),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeTextChunk(keyword, text) {
  return makePngChunk(
    "tEXt",
    Buffer.concat([Buffer.from(keyword, "latin1"), Buffer.from([0]), Buffer.from(text, "utf8")])
  );
}

function makeZtxtChunk(keyword, text) {
  const compressed = deflateSync(Buffer.from(text, "utf8"));
  return makePngChunk(
    "zTXt",
    Buffer.concat([Buffer.from(keyword, "latin1"), Buffer.from([0, 0]), compressed])
  );
}

function makeItxtChunk(keyword, text, { compressed = false } = {}) {
  const body = compressed ? deflateSync(Buffer.from(text, "utf8")) : Buffer.from(text, "utf8");
  return makePngChunk(
    "iTXt",
    Buffer.concat([
      Buffer.from(keyword, "latin1"),
      Buffer.from([0, compressed ? 1 : 0, 0, 0, 0]), // flags, method, empty lang, empty translated
      body,
    ])
  );
}

function makeStealthRgba(width, height, payloadStr, { compressed = true } = {}) {
  const rgba = new Uint8Array(width * height * 4);
  // Start with opaque white pixels (alpha = 254 -> LSB 0)
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4 + 0] = 200;
    rgba[i * 4 + 1] = 180;
    rgba[i * 4 + 2] = 160;
    rgba[i * 4 + 3] = 254;
  }

  const sig = Buffer.from(compressed ? "stealth_pngcomp" : "stealth_pnginfo", "ascii");
  const rawPayload = compressed
    ? gzipSync(Buffer.from(payloadStr, "utf8"))
    : Buffer.from(payloadStr, "utf8");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(rawPayload.length * 8, 0);
  const fullStream = Buffer.concat([sig, lenBuf, rawPayload]);

  // Write bits MSB-first into alpha LSBs in column-major order (x outer, y inner)
  let x = 0;
  let y = 0;
  for (let byteIdx = 0; byteIdx < fullStream.length; byteIdx++) {
    const byte = fullStream[byteIdx];
    for (let bitIdx = 7; bitIdx >= 0; bitIdx--) {
      const bit = (byte >> bitIdx) & 1;
      const pIdx = (y * width + x) * 4;
      rgba[pIdx + 3] = (rgba[pIdx + 3] & 0xfe) | bit;
      y++;
      if (y >= height) {
        y = 0;
        x++;
      }
    }
  }
  return rgba;
}

function makeMinimalExifTiff({ software = "NovelAI", userComment = "" } = {}) {
  // Little-endian TIFF with IFD0 (Software, ExifIFDPtr) + ExifIFD (UserComment)
  const swBuf = Buffer.from(`${software}\0`, "utf8");
  const ucBuf = Buffer.concat([Buffer.from("ASCII\0\0\0", "ascii"), Buffer.from(userComment, "utf8")]);

  const ifd0Offset = 8;
  const ifd0Size = 2 + 2 * 12 + 4; // 30 bytes
  const exifIfdOffset = ifd0Offset + ifd0Size; // 38
  const exifIfdSize = 2 + 1 * 12 + 4; // 18 bytes
  const swOffset = exifIfdOffset + exifIfdSize; // 56
  const ucOffset = swOffset + swBuf.length;
  const totalLen = ucOffset + ucBuf.length;

  const buf = Buffer.alloc(totalLen);
  buf.write("II", 0, "ascii");
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifd0Offset, 4);

  // IFD0: 2 entries
  let p = ifd0Offset;
  buf.writeUInt16LE(2, p);
  p += 2;
  // Tag 0x0131 Software (ASCII)
  buf.writeUInt16LE(0x0131, p);
  buf.writeUInt16LE(2, p + 2);
  buf.writeUInt32LE(swBuf.length, p + 4);
  if (swBuf.length <= 4) swBuf.copy(buf, p + 8);
  else buf.writeUInt32LE(swOffset, p + 8);
  p += 12;
  // Tag 0x8769 ExifIFDPointer (LONG)
  buf.writeUInt16LE(0x8769, p);
  buf.writeUInt16LE(4, p + 2);
  buf.writeUInt32LE(1, p + 4);
  buf.writeUInt32LE(exifIfdOffset, p + 8);
  p += 12;
  buf.writeUInt32LE(0, p);

  // ExifIFD: 1 entry (UserComment 0x9286 UNDEFINED)
  p = exifIfdOffset;
  buf.writeUInt16LE(1, p);
  p += 2;
  buf.writeUInt16LE(0x9286, p);
  buf.writeUInt16LE(7, p + 2);
  buf.writeUInt32LE(ucBuf.length, p + 4);
  buf.writeUInt32LE(ucOffset, p + 8);
  p += 12;
  buf.writeUInt32LE(0, p);

  swBuf.copy(buf, swOffset);
  ucBuf.copy(buf, ucOffset);
  return buf;
}

function makeWebpChunk(fourcc, data) {
  const payload = Buffer.from(data);
  const pad = payload.length & 1;
  const out = Buffer.alloc(8 + payload.length + pad);
  out.write(fourcc, 0, "ascii");
  out.writeUInt32LE(payload.length, 4);
  payload.copy(out, 8);
  return out;
}

function makeSyntheticWebp({ width = 1216, height = 832, extraChunks = [] } = {}) {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x08; // EXIF flag
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8x[4] = wMinus1 & 0xff;
  vp8x[5] = (wMinus1 >> 8) & 0xff;
  vp8x[6] = (wMinus1 >> 16) & 0xff;
  vp8x[7] = hMinus1 & 0xff;
  vp8x[8] = (hMinus1 >> 8) & 0xff;
  vp8x[9] = (hMinus1 >> 16) & 0xff;

  const body = Buffer.concat([makeWebpChunk("VP8X", vp8x), ...extraChunks]);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WEBP", 8, "ascii");
  return Buffer.concat([riff, body]);
}

// ─── Tests ────────────────────────────────────────────────────────────────

describe("Step 4: Image Metadata Parser & Normalizer", () => {
  test("parses NovelAI V5 Full PNG tEXt with multi-character coordinates (including x=0), UC preset dedup, teXt: cleanup, and seed", async () => {
    const commentObj = {
      prompt:
        '1girl, 1boy, manga cover. Blonde witch says "Hello!" to armored boy., very aesthetic, masterpiece, no text\nteXt:Hello!',
      steps: 24,
      height: 1216,
      width: 832,
      scale: 4.5,
      cfg_rescale: 0.25,
      seed: 1931080219,
      sampler: "k_euler_ancestral",
      noise_schedule: "karras",
      ucPreset: 3,
      qualityToggle: true,
      skip_cfg_above_sigma: 58,
      params_version: 4,
      uc: "nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy, extra fingers",
      v4_prompt: {
        use_coords: true,
        caption: {
          base_caption:
            '1girl, 1boy, manga cover. Blonde witch says "Hello!" to armored boy., very aesthetic, masterpiece, no text\nteXt:Hello!',
          char_captions: [
            { char_caption: "girl, witch, blonde hair", centers: [{ x: 0, y: 0.4 }] },
            { char_caption: "boy, armor, kneeling", centers: [{ x: 0.72, y: 0.68 }] },
          ],
        },
      },
      v4_negative_prompt: {
        caption: {
          base_caption:
            "nsfw, lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy, extra fingers",
          char_captions: [
            { char_caption: "helmet", centers: [{ x: 0, y: 0.4 }] },
            { char_caption: "witch hat", centers: [{ x: 0.72, y: 0.68 }] },
          ],
        },
      },
    };

    const png = makeSyntheticPng({
      width: 832,
      height: 1216,
      chunks: [
        makeTextChunk("Software", "NovelAI"),
        makeTextChunk("Source", "NovelAI Diffusion V5 Full 4B9C12"),
        makeTextChunk("Comment", JSON.stringify(commentObj)),
      ],
    });

    const parsed = await parseImageMetadata(png);
    expect(parsed.detected).toBe(true);
    expect(parsed.format).toBe("novelai-v5");
    expect(parsed.provider).toBe("novelai");
    expect(parsed.model).toBe("nai-diffusion-5-full");
    expect(parsed.sourceChannel).toBe("png-text");
    expect(parsed.positivePrompt).toBe(
      '1girl, 1boy, manga cover. Blonde witch says "Hello!" to armored boy.'
    );
    expect(parsed.negativePrompt).toBe("nsfw, extra fingers");
    expect(parsed.seed).toBe(1931080219);
    expect(parsed.useCoords).toBe(true);
    expect(parsed.characters).toHaveLength(2);
    // Crucial edge case: x=0 must NOT be coerced to 0.5!
    expect(parsed.characters[0]).toEqual({
      prompt: "girl, witch, blonde hair",
      uc: "helmet",
      x: 0,
      y: 0.4,
    });
    expect(parsed.characters[1]).toEqual({
      prompt: "boy, armor, kneeling",
      uc: "witch hat",
      x: 0.72,
      y: 0.68,
    });
    expect(parsed.settings.aspectRatio).toBe("2:3");
    expect(parsed.settings.resolution).toBe("Normal");
    expect(parsed.settings.steps).toBe(24);
    expect(parsed.settings.scale).toBe(4.5);
    expect(parsed.settings.cfgRescale).toBe(0.25);
    expect(parsed.settings.ucPreset).toBe(3);
    expect(parsed.settings.varietyPlus).toBe(true);
    expect(parsed.settings.autoTextBlock).toBe(true);
    expect(parsed.suggestCleanWeights).toBe(false);
  });

  test("parses compressed PNG iTXt & zTXt chunks for NovelAI V4.5 Curated with Unicode prompt", async () => {
    const commentObj = {
      prompt: "1girl, 1.5::artist:wlop::, {{silver hair}}, -1::hat::, 桜並木",
      uc: "lowres, bad hands",
      steps: 28,
      scale: 5.8,
      width: 1024,
      height: 1024,
      seed: 424242,
      sampler: "k_dpmpp_2m",
      noise_schedule: "exponential",
      ucPreset: 1,
      qualityToggle: false,
    };

    const png = makeSyntheticPng({
      width: 1024,
      height: 1024,
      chunks: [
        makeZtxtChunk("Software", "NovelAI"),
        makeTextChunk("Source", "NovelAI Diffusion V4.5 Curated"),
        makeItxtChunk("Comment", JSON.stringify(commentObj), { compressed: true }),
      ],
    });

    const parsed = await parseImageMetadata(png);
    expect(parsed.detected).toBe(true);
    expect(parsed.format).toBe("novelai-v4.5");
    expect(parsed.model).toBe("nai-diffusion-4-5-curated");
    expect(parsed.sourceChannel).toBe("png-itxt");
    expect(parsed.positivePrompt).toContain("桜並木");
    expect(parsed.suggestCleanWeights).toBe(true);
    expect(parsed.settings.aspectRatio).toBe("1:1");
    expect(parsed.settings.resolution).toBe("Normal");
    expect(parsed.settings.sampler).toBe("k_dpmpp_2m");
    expect(parsed.settings.noiseSchedule).toBe("exponential");

    // Clean Emphasis Weights unwraps positive numeric & brackets while keeping negative weights & randomizers
    const cleaned = cleanEmphasisWeights(
      "1girl, 1.5::artist:wlop::, {{silver hair}}, [soft light], -1::hat::, ||red|blue|| eyes, hatsune miku (vocaloid)"
    );
    expect(cleaned).toBe(
      "1girl, artist:wlop, silver hair, soft light, -1::hat::, ||red|blue|| eyes, hatsune miku (vocaloid)"
    );
  });

  test("recovers NovelAI stealth alpha-channel metadata (stealth_pngcomp & stealth_pnginfo) when PNG text chunks are stripped", async () => {
    const stealthWrapper = JSON.stringify({
      Software: "NovelAI",
      Source: "NovelAI Diffusion V5 Full",
      Comment: JSON.stringify({
        steps: 23,
        scale: 4.8,
        seed: 77712345,
        width: 1408,
        height: 704,
        sampler: "k_euler",
        ucPreset: 1,
        v4_prompt: {
          use_coords: true,
          caption: {
            base_caption: "2girls, cyberpunk alley, neon rain",
            char_captions: [
              { char_caption: "girl, red jacket", centers: [{ x: 0.25, y: 0.55 }] },
            ],
          },
        },
        v4_negative_prompt: {
          caption: { base_caption: "blurry", char_captions: [{ char_caption: "" }] },
        },
      }),
    });

    const width = 128;
    const height = 128;
    const rgbaComp = makeStealthRgba(width, height, stealthWrapper, { compressed: true });

    // Bare PNG with NO tEXt/iTXt/zTXt chunks!
    const strippedPng = makeSyntheticPng({ width, height, chunks: [] });
    const parsed = await parseImageMetadata(strippedPng, {
      decodeRgba: async () => ({ rgba: rgbaComp, width, height }),
    });

    expect(parsed.detected).toBe(true);
    expect(parsed.sourceChannel).toBe("stealth-alpha");
    expect(parsed.format).toBe("novelai-v5");
    expect(parsed.positivePrompt).toBe("2girls, cyberpunk alley, neon rain");
    expect(parsed.negativePrompt).toBe("blurry");
    expect(parsed.seed).toBe(77712345);
    expect(parsed.settings.aspectRatio).toBe("16:9");
    expect(parsed.settings.resolution).toBe("Normal");
    expect(parsed.characters).toHaveLength(1);
    expect(parsed.characters[0].x).toBe(0.25);

    // Also test uncompressed stealth_pnginfo
    const rgbaRaw = makeStealthRgba(width, height, stealthWrapper, { compressed: false });
    const stealthRaw = await extractStealthAlphaMetadata(rgbaRaw, width, height);
    expect(stealthRaw).not.toBeNull();
    expect(stealthRaw.sourceChannel).toBe("stealth-alpha");

    // Test direct bit-exact PNG IDAT decode (NO decodeRgba callback needed — immune to Canvas LSB noise!)
    const rawScanlines = Buffer.alloc(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
      rawScanlines[y * (1 + width * 4)] = 0;
      Buffer.from(rgbaComp.buffer, rgbaComp.byteOffset + y * width * 4, width * 4).copy(
        rawScanlines,
        y * (1 + width * 4) + 1
      );
    }
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const directStealthPng = Buffer.concat([
      sig,
      makePngChunk("IHDR", ihdr),
      makePngChunk("IDAT", deflateSync(rawScanlines)),
      makePngChunk("IEND", Buffer.alloc(0)),
    ]);
    const parsedDirect = await parseImageMetadata(directStealthPng);
    expect(parsedDirect.detected).toBe(true);
    expect(parsedDirect.sourceChannel).toBe("stealth-alpha");
    expect(parsedDirect.positivePrompt).toBe("2girls, cyberpunk alley, neon rain");
    expect(parsedDirect.seed).toBe(77712345);
  });

  test("parses WebP VP8X dimensions + EXIF TIFF UserComment NovelAI metadata & XMP metadata", async () => {
    const commentObj = {
      prompt: "1girl, twilight rooftop, wind",
      uc: "watermark",
      steps: 26,
      scale: 5.2,
      seed: 987654321,
      width: 1216,
      height: 832,
      sampler: "k_euler_ancestral",
      ucPreset: 4,
      params_version: 4,
    };
    const exifBytes = makeMinimalExifTiff({
      software: "NovelAI",
      userComment: JSON.stringify({
        Software: "NovelAI",
        Source: "NovelAI Diffusion V5 Full",
        Comment: JSON.stringify(commentObj),
      }),
    });
    const webp = makeSyntheticWebp({
      width: 1216,
      height: 832,
      extraChunks: [makeWebpChunk("EXIF", exifBytes)],
    });

    const dims = sniffImageFormatAndDimensions(webp);
    expect(dims).toEqual({ mimeType: "image/webp", width: 1216, height: 832 });

    const parsed = await parseImageMetadata(webp);
    expect(parsed.detected).toBe(true);
    expect(parsed.sourceChannel).toBe("webp-exif");
    expect(parsed.format).toBe("novelai-v5");
    expect(parsed.positivePrompt).toBe("1girl, twilight rooftop, wind");
    expect(parsed.settings.aspectRatio).toBe("3:2");
    expect(parsed.settings.resolution).toBe("Normal");
    expect(parsed.seed).toBe(987654321);

    // WebP XMP fallback
    const xmpXml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Software="NovelAI"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">1boy, autumn library, golden hour</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta>`;
    const webpXmp = makeSyntheticWebp({
      width: 1024,
      height: 1024,
      extraChunks: [makeWebpChunk("XMP ", Buffer.from(xmpXml, "utf8"))],
    });
    const parsedXmp = await parseImageMetadata(webpXmp);
    expect(parsedXmp.detected).toBe(true);
    expect(parsedXmp.sourceChannel).toBe("webp-xmp");
    expect(parsedXmp.positivePrompt).toBe("1boy, autumn library, golden hour");
  });

  test("parses Automatic1111 parameters & ComfyUI workflow graph from PNG chunks", async () => {
    const a1111Str = [
      "1girl, (cinematic lighting:1.3), dramatic cliffside, sunset",
      "Negative prompt: lowres, bad anatomy, watermark",
      "Steps: 30, Sampler: DPM++ 2M, Schedule type: Karras, CFG scale: 6.5, Seed: 11223344, Size: 832x1216, Model: illustriousXL_v1",
    ].join("\n");

    const a1111Png = makeSyntheticPng({
      width: 832,
      height: 1216,
      chunks: [makeTextChunk("parameters", a1111Str)],
    });
    const parsedA1111 = await parseImageMetadata(a1111Png);
    expect(parsedA1111.detected).toBe(true);
    expect(parsedA1111.format).toBe("a1111");
    expect(parsedA1111.positivePrompt).toBe("1girl, (cinematic lighting:1.3), dramatic cliffside, sunset");
    expect(parsedA1111.negativePrompt).toBe("lowres, bad anatomy, watermark");
    expect(parsedA1111.seed).toBe(11223344);
    expect(parsedA1111.settings.steps).toBe(30);
    expect(parsedA1111.settings.scale).toBe(6.5);
    expect(parsedA1111.settings.sampler).toBe("k_dpmpp_2m");
    expect(convertA1111WeightsToNovelAi("1girl, (cinematic lighting:1.3)")).toBe(
      "1girl, 1.3::cinematic lighting::"
    );

    const comfyGraph = {
      "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "noobaiXL_v1.safetensors" } },
      "2": { class_type: "CLIPTextEncode", inputs: { text: "1girl, starry sky, lantern" } },
      "3": { class_type: "CLIPTextEncode", inputs: { text: "worst quality, blurry" } },
      "4": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
      "5": {
        class_type: "KSampler",
        inputs: {
          seed: 55667788,
          steps: 25,
          cfg: 5.5,
          sampler_name: "euler_ancestral",
          scheduler: "karras",
          positive: ["2", 0],
          negative: ["3", 0],
        },
      },
    };
    const comfyPng = makeSyntheticPng({
      width: 1024,
      height: 1024,
      chunks: [makeTextChunk("prompt", JSON.stringify(comfyGraph))],
    });
    const parsedComfy = await parseImageMetadata(comfyPng);
    expect(parsedComfy.detected).toBe(true);
    expect(parsedComfy.format).toBe("comfyui");
    expect(parsedComfy.positivePrompt).toBe("1girl, starry sky, lantern");
    expect(parsedComfy.negativePrompt).toBe("worst quality, blurry");
    expect(parsedComfy.seed).toBe(55667788);
    expect(parsedComfy.settings.steps).toBe(25);
    expect(parsedComfy.settings.scale).toBe(5.5);
    expect(parsedComfy.settings.sampler).toBe("k_euler_ancestral");
  });

  test("returns detected=false on plain untagged PNG and server/db.js sniffs WebP dimensions & persists naiOptions", async () => {
    const plainPng = makeSyntheticPng({ width: 512, height: 512, chunks: [] });
    const parsed = await parseImageMetadata(plainPng);
    expect(parsed.detected).toBe(false);
    expect(parsed.dimensions).toEqual({ width: 512, height: 512 });

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "aperture-step4-db-"));
    try {
      const store = createHistoryStore(tmpDir);
      const webpBuf = makeSyntheticWebp({ width: 1408, height: 704 });
      const saved = store.saveGeneratedImage({
        batchId: "b1",
        sessionId: "s1",
        provider: "novelai",
        model: "nai-diffusion-5-full",
        prompt: "1girl, neon rooftop",
        mimeType: "image/webp",
        base64Data: webpBuf.toString("base64"),
        endpointMode: "direct",
        transport: "novelai-generate",
        naiOptions: { steps: 24, scale: 4.5, seed: 12345 },
      });
      expect(saved.dimensions).toBe("1408x704");
      expect(saved.naiOptions).toEqual({ steps: 24, scale: 4.5, seed: 12345 });
      store.close();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
