import { describe, test, expect } from "bun:test";
import { getModelCapabilities } from "../shared/models.js";
import { generateWithNovelAi } from "../server/providers/novelai.js";

function createMinimalPngZipBuffer() {
  // Minimal valid uncompressed ZIP containing a single 1x1 PNG file (`image_0.png`)
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
  const nameBytes = Buffer.from("image_0.png", "utf8");

  // Local file header (30 bytes + filename)
  const local = Buffer.alloc(30 + nameBytes.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8); // store
  local.writeUInt32LE(pngBytes.length, 18);
  local.writeUInt32LE(pngBytes.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(local, 30);

  // Central directory header (46 bytes + filename)
  const central = Buffer.alloc(46 + nameBytes.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt32LE(pngBytes.length, 20);
  central.writeUInt32LE(pngBytes.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  nameBytes.copy(central, 46);

  const cdOffset = local.length + pngBytes.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([local, pngBytes, central, eocd]);
}

describe("Step 3 — NovelAI CFG 0.1 precision, Rescale, Seed & Medium Effort locking", () => {
  test("forwards exact 0.1 CFG, cfg_rescale, explicit seed, and multi-char coordinates for V5 Full", async () => {
    let capturedBody = null;
    const mockServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        capturedBody = await req.json();
        return new Response(createMinimalPngZipBuffer(), {
          status: 200,
          headers: { "Content-Type": "application/zip" },
        });
      },
    });

    try {
      const modelCap = getModelCapabilities("nai-diffusion-5-full", "novelai");
      const out = await generateWithNovelAi({
        modelCap,
        prompt: "1girl, 1boy, sunset beach",
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: "16:9",
          resolutionEnabled: true,
          resolution: "Normal",
          tools: [],
          count: 1,
        },
        naiOptions: {
          steps: 24,
          scale: 4.7,
          cfgRescale: 0.35,
          seed: 123456789,
          sampler: "k_euler",
          noiseSchedule: "exponential",
          useCoords: true,
          characters: [
            { prompt: "girl, red hair", uc: "hat", x: 0.25, y: 0.45 },
            { prompt: "boy, blue jacket", uc: "", x: 0.72, y: 0.68 },
          ],
        },
        routing: {
          mode: "custom",
          customEndpoint: `http://127.0.0.1:${mockServer.port}`,
          customAuthScheme: "bearer",
        },
        token: "pst-test-token",
      });

      expect(out.images.length).toBe(1);
      expect(capturedBody.parameters.scale).toBe(4.7);
      expect(capturedBody.parameters.cfg_rescale).toBe(0.35);
      expect(capturedBody.parameters.seed).toBe(123456789);
      expect(capturedBody.parameters.steps).toBe(24);
      expect(capturedBody.parameters.sampler).toBe("k_euler");
      expect(capturedBody.parameters.noise_schedule).toBe("karras"); // V5 enforces Karras
      expect(capturedBody.parameters.v4_prompt.use_coords).toBe(true);
      expect(capturedBody.parameters.v4_prompt.caption.char_captions).toEqual([
        { char_caption: "girl, red hair", centers: [{ x: 0.25, y: 0.45 }] },
        { char_caption: "boy, blue jacket", centers: [{ x: 0.72, y: 0.68 }] },
      ]);
    } finally {
      mockServer.stop();
    }
  });

  test("locks steps=14, sampler=k_euler_ancestral, and cfg_rescale=0 on V5 Medium Effort", async () => {
    let capturedBody = null;
    const mockServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        capturedBody = await req.json();
        return new Response(createMinimalPngZipBuffer(), {
          status: 200,
          headers: { "Content-Type": "application/zip" },
        });
      },
    });

    try {
      const modelCap = getModelCapabilities("nai-diffusion-5-full-medium", "novelai");
      await generateWithNovelAi({
        modelCap,
        prompt: "1girl, solo",
        settings: { aspectRatioEnabled: true, aspectRatio: "2:3", resolutionEnabled: true, resolution: "Normal", tools: [], count: 1 },
        naiOptions: {
          steps: 28,
          scale: 5.3,
          cfgRescale: 0.4,
          sampler: "k_dpmpp_2m",
        },
        routing: {
          mode: "custom",
          customEndpoint: `http://127.0.0.1:${mockServer.port}`,
        },
        token: "pst-test-token",
      });

      expect(capturedBody.parameters.steps).toBe(14);
      expect(capturedBody.parameters.scale).toBe(5.3);
      expect(capturedBody.parameters.cfg_rescale).toBe(0);
      expect(capturedBody.parameters.sampler).toBe("k_euler_ancestral");
      expect(capturedBody.parameters.noise_schedule).toBe("karras");
    } finally {
      mockServer.stop();
    }
  });
});
