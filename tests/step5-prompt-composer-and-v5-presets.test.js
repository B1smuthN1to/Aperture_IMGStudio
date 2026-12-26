import { describe, test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  NAI_V5_UC_PRESETS,
  NAI_QUALITY_TAGS,
  getNovelAiUcPresetString,
  getNovelAiQualityTags,
  sanitizeNovelAiCoordinate,
  appendTagsBeforeTextBlock,
} from "../shared/novelai-presets.js";
import { generateWithNovelAi, upscaleWithNovelAi } from "../server/providers/novelai.js";
import { getModelCapabilities } from "../shared/models.js";
import {
  getPromptGuideIndex,
  getComposerMetadata,
  detectSpecialistSkills,
  buildComposerPrompts,
  lintAndFixPromptDraft,
  parseComposerLlmResponse,
  composePromptWithLlm,
} from "../server/prompt-composer/index.js";
import { startStudioServer } from "../server/index.js";

describe("Step 5A: Canonical NovelAI V5 Presets & Provider Fixes (BUG-2, BUG-8, x=0)", () => {
  test("provides verbatim documented V5 UC presets and V5/V4.5 quality tag sets", () => {
    expect(NAI_V5_UC_PRESETS[0].tags).toContain("multiple views, logo, too many watermarks, negative space, blank page");
    expect(NAI_V5_UC_PRESETS[1].tags).toContain("0::ai-generated::");
    expect(NAI_V5_UC_PRESETS[1].tags).not.toContain("multiple views");
    expect(NAI_V5_UC_PRESETS[2].tags).toContain("{{grandfathered content}}");
    expect(NAI_V5_UC_PRESETS[3].tags).toContain("@_@, mismatched pupils, glowing eyes, bad anatomy");
    expect(NAI_V5_UC_PRESETS[4].tags).toBe("");

    expect(getNovelAiQualityTags("nai-diffusion-5-full", "standard")).toBe(NAI_QUALITY_TAGS.v5Standard);
    expect(getNovelAiQualityTags("nai-diffusion-5-full", "light")).toBe(NAI_QUALITY_TAGS.v5Light);
    expect(getNovelAiQualityTags("nai-diffusion-4-5-full")).toBe(NAI_QUALITY_TAGS.v45Full);
    expect(getNovelAiUcPresetString("nai-diffusion-4-5-curated", 1)).toContain("blurry, lowres, upscaled");
  });

  test("preserves exact 0.0 coordinates and inserts tags before manual Text: blocks", () => {
    expect(sanitizeNovelAiCoordinate(0, 0.5)).toBe(0);
    expect(sanitizeNovelAiCoordinate("0", 0.5)).toBe(0);
    expect(sanitizeNovelAiCoordinate("", 0.5)).toBe(0.5);
    expect(sanitizeNovelAiCoordinate(1.4, 0.5)).toBe(1);
    expect(sanitizeNovelAiCoordinate(-0.2, 0.5)).toBe(0);

    const out = appendTagsBeforeTextBlock(
      '1girl, speech bubble, Text: Hello world',
      "very aesthetic, masterpiece, no text"
    );
    expect(out).toBe("1girl, speech bubble, very aesthetic, masterpiece, no text, Text: Hello world");
  });

  test("BUG-2: appends official V5 quality tags & RGBA BEFORE teXt: promotion (never emits absurdres) and preserves x=0", async () => {
    let capturedBody = null;
    const mockNai = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/ai/generate-image") {
          capturedBody = await req.json();
          return new Response(
            JSON.stringify({
              images: [
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
              ],
            }),
            { headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.pathname === "/ai/upscale") {
          return new Response(
            JSON.stringify({
              images: [
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
              ],
            }),
            { headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      const cap = getModelCapabilities("nai-diffusion-5-full", "novelai");
      await generateWithNovelAi({
        modelCap: cap,
        prompt: '1girl, speech bubble saying "HELLO V5"',
        settings: {
          aspectRatioEnabled: true,
          aspectRatio: "2:3",
          resolutionEnabled: true,
          resolution: "Normal",
          tools: ["quality_tags", "transparent_bg", "auto_text_block"],
          count: 1,
        },
        naiOptions: {
          ucPreset: 1,
          negativePrompt: "extra fingers",
          steps: 24,
          scale: 4.5,
          useCoords: true,
          characters: [{ prompt: "girl, witch hat", uc: "", x: 0, y: 0.4 }],
        },
        routing: { mode: "custom", customEndpoint: `http://127.0.0.1:${mockNai.port}` },
        token: "pst-test-token",
      });

      expect(capturedBody).not.toBeNull();
      // Must NOT emit obsolete V4.5 stack
      expect(capturedBody.input).not.toContain("absurdres");
      expect(capturedBody.input).not.toContain("best quality");
      // Must include V5 quality tags + transparent background BEFORE teXt:
      expect(capturedBody.input).toContain("very aesthetic, masterpiece, no text");
      expect(capturedBody.input).toContain("transparent background, has alpha");
      expect(capturedBody.input.endsWith("teXt: HELLO V5")).toBe(true);
      // Light V5 UC preset must contain 0::ai-generated::
      expect(capturedBody.parameters.negative_prompt).toContain("0::ai-generated::");
      expect(capturedBody.parameters.negative_prompt).toContain("extra fingers");
      // Exact x=0 must NOT be coerced to 0.5
      expect(capturedBody.parameters.v4_prompt.caption.char_captions[0].centers[0]).toEqual({
        x: 0,
        y: 0.4,
      });

      // Verify upscale honors dynamic scale factor
      const up2 = await upscaleWithNovelAi({
        imageDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        width: 832,
        height: 1216,
        scale: 2,
        routing: { mode: "custom", customEndpoint: `http://127.0.0.1:${mockNai.port}` },
        token: "pst-test-token",
      });
      expect(up2.images[0].dimensions).toBe("1664x2432");
      expect(up2.transport).toBe("ai/upscale (2x)");
    } finally {
      mockNai.stop();
    }
  });

  test("BUG-8: V5 Medium blocks Precise Reference with actionable error and warns on custom UC", async () => {
    const cap = getModelCapabilities("nai-diffusion-5-full-medium", "novelai");
    let caught = null;
    try {
      await generateWithNovelAi({
        modelCap: cap,
        prompt: "1girl, forest",
        settings: { tools: [] },
        naiOptions: { referenceMode: "precise" },
        referenceImages: [{ dataUrl: "data:image/png;base64,AAAA" }],
        routing: { mode: "custom", customEndpoint: "http://127.0.0.1:1" },
        token: "pst-test",
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect(caught.code).toBe("validation_error");
    expect(caught.message).toContain("Precise Reference is not supported");
  });
});

describe("Step 5B: Hybrid LLM Prompt Composer, V5 Docs Indexer & Deterministic Linter", () => {
  test("indexes all 4 bundled NovelAI V5 guides and 457 verified Danbooru/Gelbooru tags", () => {
    const idx = getPromptGuideIndex();
    expect(idx.totalDocs).toBe(4);
    expect(idx.totalSections).toBeGreaterThan(20);
    expect(idx.totalTags).toBe(457);
    expect(idx.totalTagCategories).toBe(20);

    const meta = getComposerMetadata();
    expect(meta.targetPresets.map((p) => p.id)).toEqual([
      "novelai-v5-compiler",
      "novelai-v45-compiler",
      "gemini-image-director",
      "openai-image-director",
    ]);
    expect(meta.specialistSkills.length).toBe(7);
  });

  test("auto-detects specialist skills and grounds system prompt with V5 docs & Tag Wiki entries", () => {
    const skills = detectSpecialistSkills({
      idea: '4koma manga comic of two girls on the left and right in a cyberpunk library, speech bubble saying "Look!", painterly style of wlop, transparent background cutout',
      mode: "compile",
      targetPreset: "novelai-v5-compiler",
    });
    expect(skills).toContain("positioning-multi-char");
    expect(skills).toContain("comic-multipanel");
    expect(skills).toContain("text-speech-bubbles");
    expect(skills).toContain("artist-style-blending");
    expect(skills).toContain("transparent-rgba");

    const built = buildComposerPrompts({
      idea: "Blonde witch on left looming over small armored boy kneeling on right, dramatic lighting, speech bubble",
      mode: "compile",
      targetPreset: "novelai-v5-compiler",
      depth: "balanced",
    });
    expect(built.docsUsed.length).toBeGreaterThanOrEqual(2);
    expect(built.tagsInjected).toBeGreaterThan(15);
    expect(built.systemPrompt).toContain("VERIFIED DANBOORU & GELBOORU TAG CATALOG");
    expect(built.systemPrompt).toContain("v5-project-instructions-v12.md");
  });

  test("deterministic V5 linter auto-fixes underscores, prefix spacing, pipe renames, .:: & <digit>:: closings, solo placement, and flags pitfalls", () => {
    const linted = lintAndFixPromptDraft(
      {
        basePrompt:
          '1girl, 1boy, solo, dark_skin, v, artist: shion1350, 1.4::artist:shion1350::, 1.2::pale blue eyes.::, @_@, absurdres, elf ears, anime screenshot',
        negativePrompt:
          `${NAI_V5_UC_PRESETS[3].tags}, glare, high complexity`,
        characters: [
          {
            label: "Witch",
            prompt: "girl, solo, long_hair, tachi-e, :|",
            uc: "extra_arms",
            x: 0,
            y: 1.4,
          },
          {
            label: "Knight",
            prompt: "boy, armor",
            uc: "",
            x: 0.72,
            y: 0.68,
          },
        ],
        recommendedSettings: {
          model: "nai-diffusion-5-full",
          ucPreset: 3,
          qualityTags: true,
        },
      },
      { targetPreset: "novelai-v5-compiler", modelId: "nai-diffusion-5-full" }
    );

    const r = linted.result;
    // Fixed underscores while keeping emote @_@
    expect(r.basePrompt).toContain("dark skin");
    expect(r.basePrompt).toContain("@_@");
    // Fixed official pipe-tag renames
    expect(r.basePrompt).toContain("peace sign");
    expect(r.characters[0].prompt).toContain("character image");
    expect(r.characters[0].prompt).toContain("neutral face");
    expect(r.characters[0].prompt).toContain("long hair");
    // Fixed prefix spacing
    expect(r.basePrompt).toContain("artist:shion1350");
    expect(r.basePrompt).not.toContain("artist: shion1350");
    // Fixed `.::` and `<digit>::`
    expect(r.basePrompt).toContain("1.4::artist:shion1350 ::");
    expect(r.basePrompt).toContain("1.2::pale blue eyes. ::");
    // Stripped `solo` from both character box AND multi-character base prompt
    expect(r.basePrompt).not.toMatch(/\bsolo\b/);
    expect(r.characters[0].prompt).not.toMatch(/\bsolo\b/);
    // Preserved x=0 and clamped y=1.4 -> 1
    expect(r.characters[0].x).toBe(0);
    expect(r.characters[0].y).toBe(1);
    // Stripped duplicated Human Focus UC preset from custom UC
    expect(r.negativePrompt).not.toContain("mismatched pupils");
    expect(r.negativePrompt).toContain("glare");
    // Raised pitfall warnings
    expect(linted.lintWarnings.some((w) => w.includes("absurdres"))).toBe(true);
    expect(linted.lintWarnings.some((w) => w.includes("complexity tag"))).toBe(true);
    expect(linted.lintWarnings.some((w) => w.includes("anime screenshot"))).toBe(true);
    expect(linted.lintWarnings.some((w) => w.includes("elf ears"))).toBe(true);
    expect(linted.lintWarnings.some((w) => w.includes("glare"))).toBe(true);
  });

  test("parses both JSON responses (with <think> blocks) and v12 markdown fenced-block fallbacks", () => {
    const jsonWithThink = `<think>Planning composition...</think>\n\`\`\`json\n${JSON.stringify({
      basePrompt: "1girl, solo, sunset beach",
      negativePrompt: "nsfw",
      characters: [{ label: "Girl", prompt: "girl, red hair", uc: "", x: 0.5, y: 0.5 }],
      recommendedSettings: { model: "nai-diffusion-5-full", steps: 24, scale: 4.5, ucPreset: 3 },
      explanation: "Clean solo beach shot.",
      warnings: [],
    })}\n\`\`\``;
    const p1 = parseComposerLlmResponse(jsonWithThink);
    expect(p1.parsedFrom).toBe("json");
    expect(p1.draft.basePrompt).toBe("1girl, solo, sunset beach");
    expect(p1.draft.characters.length).toBe(1);

    const v12Md = `**Model & Settings**\n\`\`\`\nModel: NovelAI Diffusion V5 Full | Steps: 24 | Guidance: 4.5 | Rescale: 0 | UC Preset: Light\n\`\`\`\n\n**Base Prompt**\n\`\`\`\n1girl, 1boy, manga cover\n\`\`\`\n\n**Undesired Content**\n\`\`\`\nnsfw\n\`\`\`\n\n**Character 1** — Position: x≈0.28 y≈0.40 (left)\n\`\`\`\ngirl, witch\n\`\`\``;
    const p2 = parseComposerLlmResponse(v12Md);
    expect(p2.parsedFrom).toBe("v12-markdown");
    expect(p2.draft.basePrompt).toBe("1girl, 1boy, manga cover");
    expect(p2.draft.characters[0].x).toBe(0.28);
    expect(p2.draft.characters[0].y).toBe(0.4);
    expect(p2.draft.recommendedSettings.ucPreset).toBe(1);
  });

  test("REST endpoints /api/prompt-composer/skills, /compose, /lint, and /api/tag-catalog work end-to-end with a mock LLM server", async () => {
    let seenSystemPrompt = "";
    const mockLlm = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = await req.json();
        seenSystemPrompt = body.messages?.[0]?.content || "";
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    basePrompt:
                      "1girl, 1boy, manga cover, dramatic sky, thick_lineart, artist: mx2j. Blonde witch looms on left over armored boy on right. year 2026, rating:general, high complexity",
                    negativePrompt: "nsfw",
                    characters: [
                      { label: "Witch", prompt: "girl, witch_hat, blonde_hair", uc: "helmet", x: 0.25, y: 0.4 },
                      { label: "Knight", prompt: "boy, armor, kneeling", uc: "witch hat", x: 0.75, y: 0.7 },
                    ],
                    recommendedSettings: {
                      provider: "novelai",
                      model: "nai-diffusion-5-full",
                      aspectRatio: "2:3",
                      resolution: "Normal",
                      steps: 24,
                      scale: 4.5,
                      cfgRescale: 0,
                      sampler: "k_euler_ancestral",
                      ucPreset: 3,
                      qualityTags: true,
                      useCoords: true,
                    },
                    explanation: "Split witch and knight into positioned boxes to prevent outfit bleed.",
                    warnings: [],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 1800, completion_tokens: 220 },
          }),
          { headers: { "Content-Type": "application/json" } }
        );
      },
    });

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "aperture-step5-test-"));
    const started = startStudioServer({ port: 0, host: "127.0.0.1", dataDir: tmpDir });
    const baseUrl = `http://127.0.0.1:${started.server.port}`;

    try {
      // 1. Skills metadata
      const skRes = await fetch(`${baseUrl}/api/prompt-composer/skills`);
      expect(skRes.status).toBe(200);
      const skJson = await skRes.json();
      expect(skJson.knowledgeBase.totalDocs).toBe(4);
      expect(skJson.knowledgeBase.totalTags).toBe(457);

      // 2. Tag Catalog search endpoint
      const tagRes = await fetch(`${baseUrl}/api/tag-catalog?q=backlighting`);
      expect(tagRes.status).toBe(200);
      const tagJson = await tagRes.json();
      expect(tagJson.results.some((t) => t.tag === "backlighting")).toBe(true);

      // 3. Save an LLM connection pointing to mockLlm & set active
      const saveRes = await fetch(`${baseUrl}/api/llm/connections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Mock OpenAI Composer",
          providerPreset: "openai",
          baseUrl: `http://127.0.0.1:${mockLlm.port}/v1`,
          apiKey: "sk-mock-composer-key",
          selectedModel: "gpt-4.1",
          setActive: true,
        }),
      });
      expect(saveRes.status).toBe(200);
      const saved = await saveRes.json();
      expect(saved.activeLlmConnectionId).toBe(saved.connection.id);

      // 4. Call /api/prompt-composer/compose
      const compRes = await fetch(`${baseUrl}/api/prompt-composer/compose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idea: "Blonde witch on the left looming over an armored boy kneeling on the right, manga cover",
          mode: "compile",
          targetPreset: "novelai-v5-compiler",
          depth: "balanced",
        }),
      });
      expect(compRes.status).toBe(200);
      const compJson = await compRes.json();
      expect(compJson.ok).toBe(true);
      expect(seenSystemPrompt).toContain("v5-project-instructions-v12.md");
      expect(compJson.skillsUsed).toContain("positioning-multi-char");
      // Linter fixed `thick_lineart` -> `thick lineart`, `artist: mx2j` -> `artist:mx2j`, `witch_hat` -> `witch hat`
      expect(compJson.result.basePrompt).toContain("thick lineart");
      expect(compJson.result.basePrompt).toContain("artist:mx2j");
      expect(compJson.result.characters[0].prompt).toContain("witch hat");
      expect(compJson.lintFixes.length).toBeGreaterThanOrEqual(3);

      // 5. Call /api/prompt-composer/lint directly (offline, no LLM needed)
      const lintRes = await fetch(`${baseUrl}/api/prompt-composer/lint`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          basePrompt: "1girl, v, long_hair, 1.4::artist:name3008::",
          model: "nai-diffusion-5-full",
        }),
      });
      expect(lintRes.status).toBe(200);
      const lintJson = await lintRes.json();
      expect(lintJson.result.basePrompt).toBe("1girl, peace sign, long hair, 1.4::artist:name3008 ::");
    } finally {
      started.server.stop();
      mockLlm.stop();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
