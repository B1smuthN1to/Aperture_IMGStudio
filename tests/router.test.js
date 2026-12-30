import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveOpenAiSizeAndQuality, getModelCapabilities } from "../shared/models.js";
import { formatDownloadFilename, dedupeFilenames } from "../shared/naming.js";
import { estimateNovelAiAnlas, computeNovelAiQuotaCapacity } from "../shared/anlas.js";
import { buildZipArchive } from "../server/zip.js";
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

        // Simulate HTTP 415 JSON rejection on /images/edits to verify multipart retry
        if (
          url.pathname.endsWith("/images/edits") &&
          contentType.includes("application/json") &&
          promptStr.includes("TRIGGER_415_MULTIPART")
        ) {
          return new Response(
            JSON.stringify({
              error: {
                type: "invalid_request_error",
                code: "unsupported_media_type",
                message: "This gateway only accepts multipart/form-data for /images/edits.",
              },
            }),
            { status: 415, headers: { "Content-Type": "application/json" } }
          );
        }

        // Simulate HTTP 429 quota exhaustion trigger
        if (promptStr.includes("TRIGGER_429_QUOTA")) {
          return new Response(
            JSON.stringify({
              error: {
                type: "insufficient_quota",
                code: "credit_balance_exhausted",
                message: "Your credit_balance_exhausted limit has been reached.",
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } }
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

        // OpenAI / Gemini /models probe
        if (url.pathname.endsWith("/models") && req.method === "GET") {
          return new Response(
            JSON.stringify({
              models: [{ name: "models/gemini-nano-banana-3" }],
              data: [{ id: "gpt-image-2.6-sunburst" }],
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "x-ratelimit-limit-requests": "500",
                "x-ratelimit-remaining-requests": "487",
              },
            }
          );
        }

        // OpenAI Organization Usage Images API (/organization/usage/images)
        if (url.pathname.endsWith("/organization/usage/images") && req.method === "GET") {
          return new Response(
            JSON.stringify({
              object: "page",
              data: [
                {
                  object: "bucket",
                  results: [{ images: 14, num_model_requests: 9 }],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // OpenAI Organization Costs API (/organization/costs)
        if (url.pathname.endsWith("/organization/costs") && req.method === "GET") {
          return new Response(
            JSON.stringify({
              object: "page",
              data: [
                {
                  object: "bucket",
                  results: [{ amount: { value: 18.75, currency: "usd" } }],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // NovelAI /user/subscription
        if (url.pathname.endsWith("/user/subscription") && req.method === "GET") {
          return Response.json({
            tier: 3,
            active: true,
            trainingStepsLeft: {
              fixedTrainingStepsLeft: 9240,
              purchasedTrainingSteps: 320,
            },
            usage: {
              percent: 96,
              purchasedPercent: 0,
              isNegative: false,
              timeUntilNextPercent: 7888,
            },
          });
        }

        // NovelAI /ai/generate-image, /ai/augment-image, /ai/upscale (returns binary/octet-stream ZIP)
        if (
          (url.pathname.endsWith("/ai/generate-image") ||
            url.pathname.endsWith("/ai/augment-image") ||
            url.pathname.endsWith("/ai/upscale")) &&
          req.method === "POST"
        ) {
          const pngBytes = new Uint8Array(Buffer.from(SAMPLE_PNG_B64, "base64"));
          const nSamples = Number(parsedBody?.parameters?.n_samples) || 1;
          const entries = Array.from({ length: nSamples }, (_, i) => ({
            name: `image_${i}.png`,
            data: pngBytes,
          }));
          const zipPayload = buildZipArchive(entries);
          return new Response(zipPayload, {
            status: 200,
            headers: {
              "Content-Type": "binary/octet-stream",
              "Content-Disposition": "attachment; filename=images.zip",
            },
          });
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

  test("Expands custom download naming macros safely and applies deduplicated macro names inside session ZIP", async () => {
    const sampleItem = {
      id: "img_1797182400_abc12",
      createdAt: "2026-12-13T14:05:09.000Z",
      provider: "gemini",
      model: "gemini-nano-banana-3",
      category: "Character Concepts/../../evil",
      aspectRatio: "16:9",
      resolution: "2K",
      prompt: 'Studio portrait: "neon" <cyber>?',
      mimeType: "image/png",
      filename: "img_1797182400_abc12.png",
    };

    const formatted = formatDownloadFilename(sampleItem, {
      enabled: true,
      template: "{YYYY}-{MM}-{DD}_{category}_{provider}_{ratio}_{index}",
      index: 3,
      useUtc: true,
    });
    expect(formatted).toBe("2026-12-13_Character-Concepts-evil_gemini_16x9_03.png");
    expect(formatted).not.toContain("..");
    expect(formatted).not.toContain("/");

    const deduped = dedupeFilenames(["2026-12-13_frame.png", "2026-12-13_frame.png", "2026-12-13_frame.png"]);
    expect(deduped).toEqual([
      "2026-12-13_frame.png",
      "2026-12-13_frame_2.png",
      "2026-12-13_frame_3.png",
    ]);

    // Generate 2 batch images with an initial category, reassign one via PATCH, and export macro-named ZIP
    const genRes = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_gamma",
        model: "gpt-image-2.6-sunburst",
        prompt: "Editorial watch study",
        category: "Product Shots",
        settings: { count: 2 },
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          token: "sk-test-openai",
        },
      }),
    });
    expect(genRes.status).toBe(200);
    const genData = await genRes.json();
    expect(genData.items[0].category).toBe("Product Shots");
    expect(genData.serverStats.generationsSinceStart).toBeGreaterThanOrEqual(6);

    // Reassign second image's category via PATCH /api/history/:id
    const secondId = genData.items[1].id;
    const patchRes = await fetch(`${studioUrl}/api/history/${encodeURIComponent(secondId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "Hero Finals" }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.item.category).toBe("Hero Finals");
    expect(patchJson.categories).toContain("Hero Finals");
    expect(patchJson.categories).toContain("Product Shots");

    // Download ZIP with custom macro template that collides if not deduplicated or reflects categories
    const zipRes = await fetch(
      `${studioUrl}/api/history/download?sessionId=sess_gamma&namingEnabled=1&namingTemplate=${encodeURIComponent(
        "{YYYY}_{category}_{provider}"
      )}`
    );
    expect(zipRes.status).toBe(200);
    const zipText = new TextDecoder().decode(new Uint8Array(await zipRes.arrayBuffer()));
    expect(zipText).toContain("2026_Hero-Finals_openai.png");
    expect(zipText).toContain("2026_Product-Shots_openai.png");
  });

  test("Supports Google OAuth Bearer + project ID headers, server stats endpoint, and OpenAI org quota sync", async () => {
    const beforeStats = await (await fetch(`${studioUrl}/api/stats`)).json();
    capturedRequests.length = 0;
    const oauthGenRes = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_gamma",
        model: "gemini-nano-banana-3",
        prompt: "OAuth authenticated studio render",
        settings: { count: 1 },
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          geminiAuthType: "oauth",
          geminiProjectId: "studio-gcp-proj-42",
          token: "ya29.a0MockGoogleOAuthAccessToken",
        },
      }),
    });
    expect(oauthGenRes.status).toBe(200);
    expect(capturedRequests[0].headers["authorization"]).toBe(
      "Bearer ya29.a0MockGoogleOAuthAccessToken"
    );
    expect(capturedRequests[0].headers["x-goog-user-project"]).toBe("studio-gcp-proj-42");

    // Verify GET /api/stats increments generationsSinceStart & imagesGeneratedSinceStart accurately
    const statsRes = await fetch(`${studioUrl}/api/stats`);
    expect(statsRes.status).toBe(200);
    const statsJson = await statsRes.json();
    expect(statsJson.generationsSinceStart).toBe(beforeStats.generationsSinceStart + 1);
    expect(statsJson.imagesGeneratedSinceStart).toBe(beforeStats.imagesGeneratedSinceStart + 1);

    // Verify POST /api/quota queries OpenAI /organization/usage/images & /organization/costs + Gemini OAuth /models
    const quotaRes = await fetch(`${studioUrl}/api/quota`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        probeUpstream: true,
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          geminiAuthType: "oauth",
          geminiProjectId: "studio-gcp-proj-42",
        },
        tokens: {
          openaiToken: "sk-proj-test",
          openaiAdminToken: "sk-admin-test",
          geminiToken: "ya29.a0MockGoogleOAuthAccessToken",
        },
      }),
    });
    expect(quotaRes.status).toBe(200);
    const quotaJson = await quotaRes.json();
    expect(quotaJson.upstream.openai.orgUsageVerified).toBe(true);
    expect(quotaJson.upstream.openai.monthImagesUsed).toBe(14);
    expect(quotaJson.upstream.openai.monthSpendUsd).toBe(18.75);
    expect(quotaJson.upstream.openai.rateLimits.remainingRequests).toBe(487);
    expect(quotaJson.upstream.gemini.authVerified).toBe(true);
    expect(quotaJson.upstream.gemini.authMethod).toBe("oauth-bearer");
  });

  test("Calculates exact NovelAI V5 & V4.5 Anlas costs across Opus/Tablet tiers, Precise Ref, Vibes, Director Tools, and Upscale", () => {
    // 1. Opus free normal-size (832x1216, 28 steps, n=1) -> 0 Anlas on both V5 & V4.5
    const opusV5Normal = estimateNovelAiAnlas({
      model: "nai-diffusion-5-full",
      width: 832,
      height: 1216,
      steps: 28,
      count: 1,
      tier: 3,
    });
    expect(opusV5Normal.perImageAnlas).toBe(30);
    expect(opusV5Normal.opusFreeFirstSample).toBe(true);
    expect(opusV5Normal.totalAnlas).toBe(0);

    // 2. V5 Large (1024x1536, 28 steps) -> 45 Anlas vs V4.5 Large -> 30 Anlas (exceeds 1,048,576 px Opus free window)
    const opusV5Large = estimateNovelAiAnlas({
      model: "nai-diffusion-5-full",
      width: 1024,
      height: 1536,
      steps: 28,
      count: 1,
      tier: 3,
    });
    expect(opusV5Large.totalAnlas).toBe(45);

    const opusV45Large = estimateNovelAiAnlas({
      model: "nai-diffusion-4-5-full",
      width: 1024,
      height: 1536,
      steps: 28,
      count: 1,
      tier: 3,
    });
    expect(opusV45Large.totalAnlas).toBe(30);

    // 3. Precise Reference (+5 Anlas/ref/sample) is charged even on Opus free first sample
    const opusV5With2Refs = estimateNovelAiAnlas({
      model: "nai-diffusion-5-full",
      width: 832,
      height: 1216,
      steps: 28,
      count: 1,
      tier: 3,
      preciseRefCount: 2,
    });
    expect(opusV5With2Refs.totalAnlas).toBe(10);

    // 4. V5 Medium (14-step) on non-Opus Tablet tier at 832x1216 = 15 Anlas
    const tabletV5Med = estimateNovelAiAnlas({
      model: "nai-diffusion-5-full-medium",
      width: 832,
      height: 1216,
      steps: 14,
      count: 1,
      tier: 1,
    });
    expect(tabletV5Med.totalAnlas).toBe(15);

    // 5. Director Remove BG = 65 Anlas even on Opus; 4x Upscale at 832x1216 = 1 Anlas
    expect(opusV5Normal.directorBgRemovalAnlas).toBe(65);
    expect(opusV5Normal.directorStdAnlas).toBe(0);
    expect(opusV5Normal.upscale4xAnlas).toBe(1);

    // 6. Quota Capacity Summary
    const cap = computeNovelAiQuotaCapacity({
      tier: 3,
      subscriptionActive: true,
      fixedAnlas: 9240,
      purchasedAnlas: 320,
      v5Usage: { percent: 96, isNegative: false, timeUntilNextPercent: 7888 },
      currentEstimate: opusV5Large,
    });
    expect(cap.quotaPercentLeft).toBe(92.4);
    expect(cap.totalAnlas).toBe(9560);
    expect(cap.estimatedGenerationsAtCurrent).toBe("212 gens");
    expect(cap.v5BatterySummary.percent).toBe(96);
  });

  test("Seals saved custom endpoint keys in AES-256-GCM server vault and routes NovelAI generate, Director Tools, Upscale, and Subscription sync without exposing raw keys", async () => {
    const rawSecretKey = "pst-UltraSecretNovelAiVaultKey9988";

    // 1. Save a NovelAI Custom Endpoint profile into the Option 1 Server Vault
    const saveEpRes = await fetch(`${studioUrl}/api/endpoints`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Local NovelAI Bridge",
        protocolFamily: "novelai",
        baseUrl: mockUrl,
        authScheme: "bearer",
        apiKey: rawSecretKey,
      }),
    });
    expect(saveEpRes.status).toBe(200);
    const saveEpJson = await saveEpRes.json();
    const ep = saveEpJson.endpoint;
    expect(ep.id).toStartWith("ep_");
    expect(ep.hasKey).toBe(true);
    expect(ep.maskedKey).toBe("pst-••••9988");
    // Raw key and ciphertext MUST NEVER appear in HTTP response JSON
    expect(JSON.stringify(saveEpJson)).not.toContain(rawSecretKey);
    expect(ep.sealedKey).toBeUndefined();

    // Verify on-disk vault file is genuinely encrypted (no plaintext key on disk!)
    const vaultDiskRaw = readFileSync(path.join(tempDataDir, "endpoints.vault.json"), "utf8");
    expect(vaultDiskRaw).not.toContain(rawSecretKey);
    expect(vaultDiskRaw).toContain("aes-256-gcm");

    // 2. Generate with NovelAI V5 using ONLY savedEndpointId (zero token sent from browser!)
    capturedRequests.length = 0;
    const naiGenRes = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_nai",
        model: "nai-diffusion-5-full",
        prompt: '1girl, clocktower atelier, "APERTURE V5"',
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: "2:3",
          resolutionEnabled: true,
          resolution: "Normal",
          tools: ["transparent_bg", "auto_text_block", "quality_tags", "variety_plus"],
          count: 1,
        },
        naiOptions: {
          negativePrompt: "extra fingers",
          ucPreset: 1,
          steps: 28,
          scale: 5.5,
          useCoords: true,
          characters: [{ prompt: "1girl, silver hair", uc: "hat", x: 0.35, y: 0.5 }],
        },
        routing: {
          savedEndpointId: ep.id,
          token: "",
        },
      }),
    });
    expect(naiGenRes.status).toBe(200);
    const naiGenJson = await naiGenRes.json();
    expect(naiGenJson.items.length).toBe(1);
    expect(naiGenJson.items[0].provider).toBe("novelai");

    const upReq = capturedRequests[0];
    expect(upReq.pathname).toEndWith("/ai/generate-image");
    expect(upReq.headers["authorization"]).toBe(`Bearer ${rawSecretKey}`);
    expect(upReq.body.parameters.params_version).toBe(4);
    expect(upReq.body.parameters.straight_alpha).toBe(true);
    expect(upReq.body.parameters.tag_hint_transparent_background).toBe(true);
    expect(upReq.body.parameters.skip_cfg_above_sigma).toBe(58);
    expect(upReq.body.input).toContain("teXt: APERTURE V5");
    expect(upReq.body.parameters.v4_prompt.caption.char_captions.length).toBe(1);
    expect(upReq.body.parameters.v4_prompt.use_coords).toBe(true);

    // 3. Run NovelAI Director Tool (/api/novelai/augment) & 4x Upscale (/api/novelai/upscale) using savedEndpointId
    const sourceId = naiGenJson.items[0].id;
    const augRes = await fetch(`${studioUrl}/api/novelai/augment`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_nai",
        sourceItemId: sourceId,
        tool: "emotion",
        emotion: "smug",
        defry: 2,
        routing: { savedEndpointId: ep.id },
      }),
    });
    expect(augRes.status).toBe(200);
    const augJson = await augRes.json();
    expect(augJson.items[0].prompt).toContain("[Director: emotion]");

    const upRes = await fetch(`${studioUrl}/api/novelai/upscale`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_nai",
        sourceItemId: sourceId,
        routing: { savedEndpointId: ep.id },
      }),
    });
    expect(upRes.status).toBe(200);
    const upJson = await upRes.json();
    expect(upJson.items[0].prompt).toContain("[4x Upscale]");

    // 4. Probe NovelAI /user/subscription quota via savedEndpointId
    const quotaRes = await fetch(`${studioUrl}/api/quota`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        probeUpstream: true,
        routing: { savedEndpointId: ep.id },
        tokens: {},
      }),
    });
    expect(quotaRes.status).toBe(200);
    const quotaJson = await quotaRes.json();
    expect(quotaJson.upstream.novelai.authVerified).toBe(true);
    expect(quotaJson.upstream.novelai.tier).toBe(3);
    expect(quotaJson.upstream.novelai.tierName).toBe("Opus");
    expect(quotaJson.upstream.novelai.fixedAnlas).toBe(9240);
    expect(quotaJson.upstream.novelai.purchasedAnlas).toBe(320);
    expect(quotaJson.upstream.novelai.quotaPercentLeft).toBe(92.4);
    expect(quotaJson.upstream.novelai.v5Usage.percent).toBe(96);
  });

  test("Retries OpenAI /images/edits as multipart/form-data when a gateway returns HTTP 415", async () => {
    capturedRequests.length = 0;
    const res = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_retry_415",
        model: "gpt-image-2.6-sunburst",
        prompt: "TRIGGER_415_MULTIPART color-grade evening street",
        settings: { count: 1 },
        referenceImages: [
          {
            name: "frame.png",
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
    expect(res.status).toBe(200);
    expect(capturedRequests.length).toBe(2);
    expect(capturedRequests[0].pathname).toEndWith("/images/edits");
    expect(capturedRequests[0].headers["content-type"]).toContain("application/json");
    expect(capturedRequests[1].pathname).toEndWith("/images/edits");
    expect(capturedRequests[1].headers["content-type"]).toContain("multipart/form-data");
    expect(String(capturedRequests[1].body)).toContain("TRIGGER_415_MULTIPART");
  });

  test("Surfaces structured HTTP 429 rate_limited errors with quota remediation hint", async () => {
    const res = await fetch(`${studioUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_quota_429",
        model: "gpt-image-2.6-sunburst",
        prompt: "TRIGGER_429_QUOTA skyline render",
        settings: { count: 1 },
        routing: {
          mode: "custom",
          customEndpoint: mockUrl,
          token: "sk-test-openai",
        },
      }),
    });
    expect(res.status).toBe(429);
    const errJson = await res.json();
    expect(errJson.error.code).toBe("rate_limited");
    expect(errJson.error.hint).toContain("exhausted");
  });
});
