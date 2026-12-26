import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEndpointVault, maskApiKey } from "../server/vault.js";
import { pollImageEndpointModels, pollLlmConnectionModels } from "../server/model-poller.js";
import { callLlmCompletion, stripThinkBlocks } from "../server/providers/llm.js";
import { resolveModelCapabilities, LLM_PROVIDER_PRESETS } from "../shared/models.js";

describe("Step 2: Vault v2, Branch Auto-Binding, Model Polling & LLM Connections", () => {
  let mockServer;
  let mockBaseUrl;
  let lastRequests = [];
  let tmpDir;
  let studioServer;
  let studioBaseUrl;

  beforeAll(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "aperture-step2-test-"));

    // Spin up local mock upstream simulating OpenAI, Gemini, Anthropic, Ollama, DeepSeek, Custom
    mockServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const url = new URL(req.url);
        const bodyText = req.method === "POST" ? await req.text() : "";
        let bodyJson = null;
        try {
          bodyJson = bodyText ? JSON.parse(bodyText) : null;
        } catch {}

        lastRequests.push({
          method: req.method,
          pathname: url.pathname,
          search: url.search,
          headers: Object.fromEntries(req.headers.entries()),
          body: bodyJson,
        });

        // OpenAI / OpenRouter / DeepSeek / Groq / Mistral / Gemini-compat /models
        if (url.pathname === "/v1/models" || url.pathname === "/openai/models" || url.pathname === "/v1beta/openai/models") {
          return Response.json({
            data: [
              { id: "gpt-4.1-mini", owned_by: "openai" },
              { id: "custom-flux-image-v2", owned_by: "gateway" },
              { id: "claude-sonnet-4-5", owned_by: "anthropic" },
            ],
          });
        }

        // Anthropic /anthropic/v1/models
        if (url.pathname === "/anthropic/v1/models") {
          return Response.json({
            data: [
              { id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5" },
              { id: "claude-haiku-4-5", display_name: "Claude Haiku 4.5" },
            ],
          });
        }

        // Gemini native /v1beta/models with pagination
        if (url.pathname === "/gemini/v1beta/models") {
          const pageToken = url.searchParams.get("pageToken");
          if (!pageToken) {
            return Response.json({
              models: [
                {
                  name: "models/gemini-2.5-flash",
                  displayName: "Gemini 2.5 Flash",
                  supportedGenerationMethods: ["generateContent"],
                  inputTokenLimit: 1000000,
                },
                {
                  name: "models/imagen-4.0-custom",
                  displayName: "Imagen 4 Custom",
                  supportedGenerationMethods: ["predict"],
                },
              ],
              nextPageToken: "page2",
            });
          }
          return Response.json({
            models: [
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          });
        }

        // Ollama /api/tags
        if (url.pathname === "/ollama/api/tags") {
          return Response.json({
            models: [
              { name: "qwen3:8b", details: { parameter_size: "8B" } },
              { name: "llama3.3:70b", details: { parameter_size: "70B" } },
            ],
          });
        }

        // OpenAI / Custom Chat Completions
        if (url.pathname.endsWith("/chat/completions")) {
          return Response.json({
            choices: [
              {
                message: {
                  content:
                    url.pathname.includes("/beta/")
                      ? "\x3cthink\x3einternal reasoning\x3c/think\x3eOK_BETA"
                      : "OK_CHAT",
                },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 4 },
          });
        }

        // OpenAI / xAI Responses API
        if (url.pathname.endsWith("/responses")) {
          return Response.json({
            output_text: "OK_RESPONSES",
            usage: { input_tokens: 10, output_tokens: 4 },
          });
        }

        // Anthropic Messages API
        if (url.pathname.endsWith("/messages")) {
          return Response.json({
            content: [{ type: "text", text: "OK_ANTHROPIC" }],
            usage: { input_tokens: 12, output_tokens: 3 },
          });
        }

        // Gemini Native :generateContent
        if (url.pathname.includes(":generateContent")) {
          return Response.json({
            candidates: [{ content: { parts: [{ text: "OK_GEMINI_NATIVE" }] } }],
            usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 2 },
          });
        }

        // Ollama Native /api/chat
        if (url.pathname.endsWith("/api/chat")) {
          return Response.json({
            message: { content: "\x3cthink\x3eplan\x3c/think\x3eOK_OLLAMA" },
            prompt_eval_count: 8,
            eval_count: 3,
          });
        }

        // OpenAI Images Generations for custom/polled model generation pass-through test
        if (url.pathname.endsWith("/images/generations")) {
          const tinyPng = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            "base64"
          ).toString("base64");
          return Response.json({
            data: [{ b64_json: tinyPng, revised_prompt: `Mocked ${bodyJson?.model}` }],
          });
        }

        return new Response("Not Found", { status: 404 });
      },
    });
    mockBaseUrl = `http://127.0.0.1:${mockServer.port}`;

    const { startStudioServer } = await import("../server/index.js");
    const started = startStudioServer({
      port: 0,
      hostname: "127.0.0.1",
      dataDir: path.join(tmpDir, "studio-data"),
    });
    studioServer = started.server;
    studioBaseUrl = `http://127.0.0.1:${studioServer.port}`;
  });

  afterAll(() => {
    try {
      studioServer?.stop();
    } catch {}
    try {
      mockServer?.stop();
    } catch {}
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  test("resolveModelCapabilities synthesizes safe provider profiles for polled/manual model IDs", () => {
    const customOpenAi = resolveModelCapabilities("custom-flux-image-v2", "openai");
    expect(customOpenAi).not.toBeNull();
    expect(customOpenAi.provider).toBe("openai");
    expect(customOpenAi.id).toBe("custom-flux-image-v2");
    expect(customOpenAi.isCustomModel).toBe(true);

    expect(resolveModelCapabilities("bad model id with spaces!", "openai")).toBeNull();
    expect(resolveModelCapabilities("unknown-model", "")).toBeNull();
  });

  test("maskApiKey preserves known prefixes and stripsThinkBlocks removes reasoning tags", () => {
    expect(maskApiKey("sk-ant-api03-1234567890abcd")).toBe("sk-ant-••••abcd");
    expect(maskApiKey("sk-or-v1-abcdef1234567890")).toBe("sk-or-v1-••••7890");
    expect(maskApiKey("gsk_abcdef123456")).toBe("gsk_••••3456");
    expect(stripThinkBlocks("\x3cthink\x3esecret\x3c/think\x3eFinal answer")).toBe("Final answer");
  });

  test("Vault v1 -> v2 migration preserves encrypted endpoints and adds branchBindings + llmConnections", () => {
    const migDir = path.join(tmpDir, "vault-mig");
    const v1Vault = createEndpointVault(migDir);
    const ep = v1Vault.saveEndpoint({
      name: "Legacy OpenAI Gateway",
      protocolFamily: "openai",
      baseUrl: `${mockBaseUrl}/v1`,
      apiKey: "sk-proj-supersecretkey9999",
    });

    // Downgrade saved file to v1 shape to simulate pre-upgrade data dir
    const vaultFile = path.join(migDir, "endpoints.vault.json");
    const raw = JSON.parse(readFileSync(vaultFile, "utf8"));
    writeFileSync(vaultFile, JSON.stringify({ version: 1, endpoints: raw.endpoints }, null, 2));

    const v2Vault = createEndpointVault(migDir);
    expect(v2Vault.listEndpoints().length).toBe(1);
    expect(v2Vault.resolveEndpointWithSecret(ep.id).apiKey).toBe("sk-proj-supersecretkey9999");
    expect(v2Vault.getBranchBindings()).toEqual({
      gemini: "direct",
      openai: "direct",
      novelai: "direct",
    });
    expect(v2Vault.listLlmConnections()).toEqual([]);

    const upgradedJson = JSON.parse(readFileSync(vaultFile, "utf8"));
    expect(upgradedJson.version).toBe(2);
  });

  test("Branch auto-binding validates protocol family, resets on delete, and routes custom model generation", async () => {
    lastRequests = [];
    // 1. Save OpenAI vault endpoint
    const saveRes = await fetch(`${studioBaseUrl}/api/endpoints`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Mock OpenAI Proxy",
        protocolFamily: "openai",
        baseUrl: `${mockBaseUrl}/v1`,
        authScheme: "bearer",
        apiKey: "sk-proj-vaultsecret4321",
      }),
    });
    const saveJson = await saveRes.json();
    expect(saveRes.status).toBe(200);
    const epId = saveJson.endpoint.id;
    expect(saveJson.endpoint.maskedKey).toBe("sk-proj-••••4321");
    expect(JSON.stringify(saveJson)).not.toContain("vaultsecret4321");

    // 2. Reject cross-family binding (OpenAI endpoint -> gemini branch)
    const badBind = await fetch(`${studioBaseUrl}/api/branch-bindings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branchBindings: { gemini: epId } }),
    });
    expect(badBind.status).toBe(400);

    // 3. Bind OpenAI branch -> epId
    const bindRes = await fetch(`${studioBaseUrl}/api/branch-bindings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ branchBindings: { openai: epId } }),
    });
    const bindJson = await bindRes.json();
    expect(bindRes.status).toBe(200);
    expect(bindJson.branchBindings.openai).toBe(epId);

    // 4. Add a manual model ID, then poll models and verify manual models survive polling
    const patchRes = await fetch(`${studioBaseUrl}/api/endpoints/${epId}/models`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manualModels: ["my-manual-model-99"] }),
    });
    expect(patchRes.status).toBe(200);

    const pollRes = await fetch(`${studioBaseUrl}/api/endpoints/models`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpointId: epId, persist: true }),
    });
    const pollJson = await pollRes.json();
    expect(pollRes.status).toBe(200);
    expect(pollJson.models.some((m) => m.id === "custom-flux-image-v2")).toBe(true);
    expect(pollJson.endpoint.manualModels).toEqual(["my-manual-model-99"]);

    // 5. Generate using the custom polled model ID with auto routing (auto-resolves bound vault endpoint!)
    const genRes = await fetch(`${studioBaseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess_step2_test",
        provider: "openai",
        model: "custom-flux-image-v2",
        prompt: "Minimalist glass observatory at twilight",
        routing: { mode: "auto", openaiTransport: "images" },
      }),
    });
    const genJson = await genRes.json();
    expect(genRes.status).toBe(200);
    expect(genJson.items.length).toBe(1);
    const imgReq = lastRequests.find((r) => r.pathname.endsWith("/images/generations"));
    expect(imgReq).toBeDefined();
    expect(imgReq.body.model).toBe("custom-flux-image-v2");
    expect(imgReq.headers.authorization).toBe("Bearer sk-proj-vaultsecret4321");

    // 6. Delete endpoint and confirm openai branch resets back to "direct"
    const delRes = await fetch(`${studioBaseUrl}/api/endpoints/${epId}`, {
      method: "DELETE",
    });
    const delJson = await delRes.json();
    expect(delRes.status).toBe(200);
    expect(delJson.branchBindings.openai).toBe("direct");
  });

  test("Model poller discovers paginated Gemini models, Anthropic models, Ollama tags, and NovelAI catalog", async () => {
    const gem = await pollImageEndpointModels({
      provider: "gemini",
      baseUrl: `${mockBaseUrl}/gemini/v1beta`,
      apiKey: "AIzaTestKey12345",
    });
    expect(gem.models.map((m) => m.id)).toContain("gemini-2.5-flash");
    expect(gem.models.map((m) => m.id)).toContain("gemini-2.5-pro");
    expect(gem.models.find((m) => m.id === "imagen-4.0-custom")?.isImageCapable).toBe(true);

    const claude = await pollLlmConnectionModels({
      providerPreset: "claude",
      baseUrl: `${mockBaseUrl}/anthropic/v1`,
      routingOptions: { useOpenAiCompat: false },
      apiKey: "sk-ant-test1234",
    });
    expect(claude.models.map((m) => m.id)).toContain("claude-sonnet-4-5");

    const ollama = await pollLlmConnectionModels({
      providerPreset: "ollama",
      baseUrl: `${mockBaseUrl}/ollama`,
      routingOptions: { useNativeOllamaChat: true },
    });
    expect(ollama.models.map((m) => m.id)).toContain("qwen3:8b");

    const nai = await pollImageEndpointModels({ provider: "novelai" });
    expect(nai.models.some((m) => m.id === "nai-diffusion-5-full")).toBe(true);
    expect(nai.warning).toBeTruthy();
  });

  test("LLM conditional routing toggles dispatch exact protocol paths & headers", async () => {
    // Verify preset schema guarantees non-custom presets have endpoint-specific toggles and custom has []
    expect(LLM_PROVIDER_PRESETS.find((p) => p.id === "custom").routingToggles).toEqual([]);
    expect(LLM_PROVIDER_PRESETS.find((p) => p.id === "claude").routingToggles.length).toBeGreaterThan(0);

    // 1. OpenAI Responses API toggle ON -> /responses
    lastRequests = [];
    const rOpenAiResp = await callLlmCompletion(
      {
        providerPreset: "openai",
        baseUrl: `${mockBaseUrl}/v1`,
        authScheme: "bearer",
        routingOptions: { useResponsesApi: true },
        selectedModel: "gpt-4.1-mini",
        apiKey: "sk-proj-test",
      },
      { userPrompt: "ping" }
    );
    expect(rOpenAiResp.text).toBe("OK_RESPONSES");
    expect(lastRequests.at(-1).pathname).toBe("/v1/responses");

    // 2. Claude native vs OpenAI-compat proxy toggle
    lastRequests = [];
    const rClaudeNative = await callLlmCompletion(
      {
        providerPreset: "claude",
        baseUrl: `${mockBaseUrl}/anthropic/v1`,
        authScheme: "x-api-key",
        routingOptions: { useOpenAiCompat: false, enablePromptCache: true },
        selectedModel: "claude-sonnet-4-5",
        apiKey: "sk-ant-secret",
      },
      { systemPrompt: "V5 Guide", userPrompt: "ping" }
    );
    expect(rClaudeNative.text).toBe("OK_ANTHROPIC");
    expect(lastRequests.at(-1).pathname).toBe("/anthropic/v1/messages");
    expect(lastRequests.at(-1).headers["x-api-key"]).toBe("sk-ant-secret");
    expect(lastRequests.at(-1).body.system[0].cache_control.type).toBe("ephemeral");

    lastRequests = [];
    const rClaudeCompat = await callLlmCompletion(
      {
        providerPreset: "claude",
        baseUrl: `${mockBaseUrl}/v1`,
        authScheme: "bearer",
        routingOptions: { useOpenAiCompat: true },
        selectedModel: "claude-sonnet-4-5",
        apiKey: "sk-proxy-token",
      },
      { userPrompt: "ping" }
    );
    expect(rClaudeCompat.text).toBe("OK_CHAT");
    expect(lastRequests.at(-1).pathname).toBe("/v1/chat/completions");

    // 3. Gemini native vs OpenAI-compat toggle
    lastRequests = [];
    const rGemNative = await callLlmCompletion(
      {
        providerPreset: "gemini",
        baseUrl: `${mockBaseUrl}/gemini/v1beta`,
        authScheme: "x-goog-api-key",
        routingOptions: { useOpenAiCompat: false, preferJsonMime: true },
        selectedModel: "gemini-2.5-flash",
        apiKey: "AIzaKey999",
      },
      { userPrompt: "ping", jsonMode: true }
    );
    expect(rGemNative.text).toBe("OK_GEMINI_NATIVE");
    expect(lastRequests.at(-1).pathname).toBe("/gemini/v1beta/models/gemini-2.5-flash:generateContent");
    expect(lastRequests.at(-1).headers["x-goog-api-key"]).toBe("AIzaKey999");

    // 4. DeepSeek /beta toggle + think stripping
    lastRequests = [];
    const rDeepSeek = await callLlmCompletion(
      {
        providerPreset: "deepseek",
        baseUrl: `${mockBaseUrl}/v1`,
        authScheme: "bearer",
        routingOptions: { useBetaPath: true, stripReasoningTags: true },
        selectedModel: "deepseek-reasoner",
        apiKey: "sk-ds-123",
      },
      { userPrompt: "ping" }
    );
    expect(rDeepSeek.text).toBe("OK_BETA");
    expect(lastRequests.at(-1).pathname).toBe("/beta/chat/completions");

    // 5. Custom endpoint with Anthropic Messages protocol via REST CRUD + live /test
    const createLlm = await fetch(`${studioBaseUrl}/api/llm/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Custom Anthropic Gateway",
        providerPreset: "custom",
        baseUrl: `${mockBaseUrl}/anthropic/v1`,
        customProtocol: "anthropic-messages",
        authScheme: "x-api-key",
        selectedModel: "claude-sonnet-4-5",
        apiKey: "sk-ant-sealedsecret7777",
      }),
    });
    const createJson = await createLlm.json();
    expect(createLlm.status).toBe(200);
    expect(createJson.connection.maskedKey).toBe("sk-ant-••••7777");
    expect(JSON.stringify(createJson)).not.toContain("sealedsecret7777");

    const testRes = await fetch(`${studioBaseUrl}/api/llm/connections/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ connectionId: createJson.connection.id }),
    });
    const testJson = await testRes.json();
    expect(testRes.status).toBe(200);
    expect(testJson.ok).toBe(true);
    expect(testJson.protocol).toBe("anthropic-messages");
    expect(testJson.replyPreview).toBe("OK_ANTHROPIC");
  });
});
