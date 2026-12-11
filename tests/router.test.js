import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveOpenAiSizeAndQuality, getModelCapabilities } from "../shared/models.js";

// Valid 1x1 RGBA PNG base64 fixture
const SAMPLE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("AI Image Studio Backend Router & Persistence", () => {
  let tempDataDir;
  let studioServer;
  let studioStore;
  let studioUrl;

  let mockUpstream;
  let mockUrl;
  const capturedRequests = [];

  beforeAll(async () => {
    tempDataDir = mkdtempSync(path.join(tmpdir(), "studio-test-"));
    process.env.STUDIO_DATA_DIR = tempDataDir;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;

    // Mock upstream server speaking OpenAI Images/Edits/Responses AND Gemini generateContent/Interactions
    mockUpstream = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const contentType = req.headers.get("content-type") || "";
        let parsedBody = null;
        if (contentType.includes("application/json")) {
          parsedBody = await req.json();
        } else {
          parsedBody = await req.text();
        }
        capturedRequests.push({
          method: req.method,
          pathname: url.pathname,
          headers: Object.fromEntries(req.headers.entries()),
          body: parsedBody,
        });

        // Simulate moderation error trigger
        const promptStr = JSON.stringify(parsedBody || "");
        if (promptStr.includes("TRIGGER_MODERATION")) {
          return new Response(
            JSON.stringify({
              error: {
                type: "image_generation_user_error",
                code: "moderation_blocked",
                message: "Request blocked by safety system.",
                moderation_details: {
                  moderation_stage: "input",
                  categories: ["harassment"],
                },
              },
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }

        // OpenAI /images/generations & /images/edits
        if (url.pathname.endsWith("/images/generations") || url.pathname.endsWith("/images/edits")) {
          const count = Number(parsedBody?.n) || 1;
          const isSvg = parsedBody?.output_format === "svg";
          const b64 = isSvg
            ? Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12"/></svg>').toString("base64")
            : SAMPLE_PNG_B64;
          return new Response(
            JSON.stringify({
              created: Math.floor(Date.now() / 1000),
              data: Array.from({ length: count }, (_, idx) => ({
                b64_json: b64,
                ...(parsedBody?.model === "dall-e-3"
                  ? { revised_prompt: `Revised prompt #${idx + 1}` }
                  : {}),
              })),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // OpenAI /responses
        if (url.pathname.endsWith("/responses")) {
          return new Response(
            JSON.stringify({
              id: "resp_mock_1",
              output: [
                {
                  id: "ig_mock_1",
                  type: "image_generation_call",
                  status: "completed",
                  revised_prompt: "Orchestrated search-grounded prompt",
                  result: SAMPLE_PNG_B64,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // Gemini :generateContent
        if (url.pathname.includes(":generateContent")) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  finishReason: "STOP",
                  content: {
                    role: "model",
                    parts: [
                      // Include a thought part to verify thought-filtering!
                      { thought: true, text: "Internal composition planning..." },
                      { thought: true, inlineData: { mimeType: "image/png", data: "AAAA" } },
                      { text: "Rendered scene with grounded visual context." },
                      { inlineData: { mimeType: "image/png", data: SAMPLE_PNG_B64 } },
                    ],
                  },
                  groundingMetadata: {
                    searchEntryPoint: {
                      renderedContent: "<div class='grounding-chip'>Google Search: architecture</div>",
                    },
                    groundingChunks: [
                      { web: { title: "Arch Reference", uri: "https://example.com/arch" } },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // Gemini /interactions
        if (url.pathname.endsWith("/interactions")) {
          return new Response(
            JSON.stringify({
              id: "int_mock_1",
              status: "completed",
              steps: [
                {
                  type: "google_search_result",
                  search_suggestions: "<div>Search Suggestion Chip</div>",
                },
                {
                  type: "model_output",
                  status: "done",
                  content: [
                    { type: "text", text: "Interactions output note" },
                    { type: "image", mime_type: "image/png", data: SAMPLE_PNG_B64 },
                  ],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        return new Response("Unknown mock route", { status: 404 });
      },
    });
    mockUrl = `http://127.0.0.1:${mockUpstream.port}/v1`;

    const { startStudioServer } = await import("../server/index.js");
    const started = startStudioServer({ port: 0 });
    studioServer = started.server;
    studioStore = started.store;
    studioUrl = `http://127.0.0.1:${studioServer.port}`;
  });

  afterAll(() => {
    studioServer?.stop(true);
    studioStore?.close();
    mockUpstream?.stop(true);
    if (tempDataDir && existsSync(tempDataDir)) {
      rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  test("OpenAI 16px-aligned dimension solver obeys pixel & aspect constraints", () => {
    const sunburst = getModelCapabilities("gpt-image-2.6-sunburst");
    for (const ratio of sunburst.aspectRatios) {
      for (const res of ["1K", "2K", "4K"]) {
        const { size } = resolveOpenAiSizeAndQuality(sunburst, ratio, res);
        const [w, h] = size.split("x").map(Number);
        expect(w % 16).toBe(0);
        expect(h % 16).toBe(0);
        expect(Math.max(w, h)).toBeLessThanOrEqual(3840);
        expect(w * h).toBeGreaterThanOrEqual(655_360);
        expect(w * h).toBeLessThanOrEqual(8_294_400);
        expect(Math.max(w / h, h / w)).toBeLessThanOrEqual(3.001);
      }
    }
  });

  test("Rejects missing token truthfully with 401 missing_token", async () => {
    const res = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_alpha",
        model: "gemini-nano-banana-3",
        prompt: "Test without token",
        settings: {},
        routing: { mode: "direct-gemini", token: "" },
      }),
    });
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error.code).toBe("missing_token");
  });

  test("Routes Gemini generateContent with thinking, search tools, alpha, ref images & filters thought parts", async () => {
    capturedRequests.length = 0;
    const res = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_alpha",
        model: "gemini-nano-banana-3",
        prompt: "Glass conservatory at dusk",
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: "16:9",
          resolutionEnabled: true,
          resolution: "2K",
          thinkingEnabled: true,
          thinkingLevel: "high",
          tools: ["web_search", "image_search", "transparent_bg"],
          count: 2,
        },
        referenceImages: [
          {
            name: "ref.png",
            mimeType: "image/png",
            dataUrl: `data:image/png;base64,${SAMPLE_PNG_B64}`,
          },
        ],
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          customAuthScheme: "x-goog-api-key",
          geminiTransport: "generateContent",
          token: "test-gemini-token",
        },
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    // Parallel fan-out count=2 produced 2 saved items and ignored thought=true inlineData!
    expect(data.items.length).toBe(2);
    expect(data.items[0].dimensions).toBe("1x1");
    expect(data.items[0].groundingLinks.length).toBe(1);

    expect(capturedRequests.length).toBe(2);
    const req0 = capturedRequests[0];
    expect(req0.headers["x-goog-api-key"]).toBe("test-gemini-token");
    expect(req0.body.generationConfig.imageConfig).toEqual({
      aspectRatio: "16:9",
      imageSize: "2K",
      background: "TRANSPARENT",
    });
    expect(req0.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "HIGH" });
    expect(req0.body.tools[0].google_search.searchTypes).toEqual({
      webSearch: {},
      imageSearch: {},
    });
    expect(req0.body.contents[0].parts.length).toBe(2);
  });

  test("Routes Gemini Interactions transport (/interactions) cleanly", async () => {
    capturedRequests.length = 0;
    const res = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_alpha",
        model: "gemini-nano-banana-2.1",
        prompt: "Minimalist ceramic vase",
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: "4:1",
          resolutionEnabled: true,
          resolution: "1K",
          thinkingEnabled: true,
          thinkingLevel: "minimal",
          tools: ["web_search"],
          count: 1,
        },
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          geminiTransport: "interactions",
          token: "test-gemini-token",
        },
      }),
    });
    expect(res.status).toBe(200);
    expect(capturedRequests[0].pathname).toEndWith("/interactions");
    expect(capturedRequests[0].headers["api-revision"]).toBe("2026-05-20");
    expect(capturedRequests[0].body.generation_config).toEqual({ thinking_level: "minimal" });
  });

  test("Routes OpenAI /images/generations, /images/edits (with refs), and /responses (with web_search)", async () => {
    // 1. /images/generations with n=3, complexity=medium, transparent_bg
    capturedRequests.length = 0;
    const genRes = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_beta",
        model: "gpt-image-2.6-sunburst",
        prompt: "Isometric brass clockwork",
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: "16:9",
          resolutionEnabled: true,
          resolution: "2K",
          thinkingEnabled: true,
          thinkingLevel: "medium",
          tools: ["transparent_bg"],
          count: 3,
        },
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          openaiTransport: "images",
          token: "sk-test-openai",
        },
      }),
    });
    expect(genRes.status).toBe(200);
    const genJson = await genRes.json();
    expect(genJson.items.length).toBe(3);
    expect(capturedRequests[0].pathname).toEndWith("/images/generations");
    expect(capturedRequests[0].headers["authorization"]).toBe("Bearer sk-test-openai");
    expect(capturedRequests[0].body.complexity).toBe("medium");
    expect(capturedRequests[0].body.background).toBe("transparent");
    expect(capturedRequests[0].body.n).toBe(3);

    // 2. /images/edits automatically selected when reference image attached
    capturedRequests.length = 0;
    const editRes = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_beta",
        model: "gpt-image-2.6-flare",
        prompt: "Add warm rim light",
        settings: { count: 1 },
        referenceImages: [
          {
            name: "input.png",
            mimeType: "image/png",
            dataUrl: `data:image/png;base64,${SAMPLE_PNG_B64}`,
          },
        ],
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          openaiTransport: "images",
          token: "sk-test-openai",
        },
      }),
    });
    expect(editRes.status).toBe(200);
    expect(capturedRequests[0].pathname).toEndWith("/images/edits");
    expect(capturedRequests[0].body.images.length).toBe(1);

    // 3. /responses automatically selected when web_search tool enabled
    capturedRequests.length = 0;
    const respRes = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_beta",
        model: "gpt-image-2.6-sunburst",
        prompt: "Current Tokyo skyline weather poster",
        settings: {
          tools: ["web_search"],
          count: 1,
        },
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          token: "sk-test-openai",
        },
      }),
    });
    expect(respRes.status).toBe(200);
    expect(capturedRequests[0].pathname).toEndWith("/responses");
    expect(capturedRequests[0].body.tools.some((t) => t.type === "web_search")).toBe(true);
  });

  test("Surfaces structured moderation_blocked errors with remediation hint", async () => {
    const res = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_beta",
        model: "gpt-image-2.6-sunburst",
        prompt: "TRIGGER_MODERATION test",
        settings: {},
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          token: "sk-test-openai",
        },
      }),
    });
    expect(res.status).toBe(400);
    const errJson = await res.json();
    expect(errJson.error.code).toBe("moderation_blocked");
    expect(errJson.error.hint).toContain("neutral visual");
  });

  test("Persists history across sessions, downloads valid session ZIP archive, and clears all history", async () => {
    // Verify total persisted items across sess_alpha (3) + sess_beta (5) = 8
    const allHistRes = await fetch(`${studioUrl}/api/history`);
    const allHist = await allHistRes.json();
    expect(allHist.items.length).toBe(8);

    // Verify session-scoped ZIP download for sess_beta contains only sess_beta's 5 images + manifest.json
    const zipRes = await fetch(`${studioUrl}/api/history/download?sessionId=sess_beta`);
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toBe("application/zip");
    const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
    // PK\x03\x04 local header magic
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);
    const zipAscii = new TextDecoder().decode(zipBytes);
    expect(zipAscii).toContain("manifest.json");
    expect(zipAscii).toContain('"totalImages": 5');

    // Verify Delete All History clears DB and disk images
    const delRes = await fetch(`${studioUrl}/api/history`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.deletedCount).toBe(8);

    const afterHist = await (await fetch(`${studioUrl}/api/history`)).json();
    expect(afterHist.items.length).toBe(0);
  });
});
