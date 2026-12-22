import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatClient, endpoint, validateBaseUrl } from "./chat-client";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chat-client", () => {
  it("normalizes endpoints across root, versioned, and full URLs", () => {
    expect(endpoint("https://api.example.com")).toBe("https://api.example.com/v1/chat/completions");
    expect(endpoint("https://api.example.com/")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
    expect(endpoint("https://api.example.com/v1")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
    expect(endpoint("https://api.example.com/v2/")).toBe(
      "https://api.example.com/v2/chat/completions",
    );
    expect(endpoint("https://api.example.com/custom/chat/completions")).toBe(
      "https://api.example.com/custom/chat/completions",
    );
  });

  it("rejects non-http protocols, malformed URLs, and embedded credentials in baseUrl", () => {
    expect(() => validateBaseUrl("not-a-url")).toThrow("models.error.baseUrl");
    expect(() => validateBaseUrl("file:///etc/passwd")).toThrow("models.error.baseUrl");
    expect(() => validateBaseUrl("https://user:pass@api.example.com/v1")).toThrow(
      "models.error.baseUrl",
    );
    expect(() => validateBaseUrl("https://api.example.com/v1")).not.toThrow();
  });

  it("redacts upstream error response bodies", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 403,
      text: async () => "secret-upstream-token",
    }));
    const client = createChatClient({
      baseUrl: "https://api.example.com/v1",
      model: "gpt-test",
      apiKey: "sk-test",
    });
    await expect(client.complete([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "http",
      status: 403,
      detail: "Model service request failed",
    });
  });

  it("detects truncated output, empty response, and malformed JSON", async () => {
    const client = createChatClient({
      baseUrl: "https://api.example.com/v1",
      model: "gpt-test",
      apiKey: "",
    });
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({ choices: [{ finish_reason: "length", message: { content: "cut" } }] }),
    }));
    await expect(client.complete([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "truncatedOutput",
    });
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "   " } }] }),
    }));
    await expect(client.complete([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "emptyResponse",
    });
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => {
        throw new SyntaxError("bad json");
      },
    }));
    await expect(client.complete([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "invalidResponse",
    });
  });

  it("deduplicates and sorts models from listModels", async () => {
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requested.push(url);
      return {
        ok: true,
        json: async () => ({ data: [{ id: "z-model" }, { id: "a-model" }, { id: "z-model" }] }),
      };
    });
    const client = createChatClient({
      baseUrl: "https://api.example.com/v1",
      model: "a-model",
      apiKey: "sk-test",
    });
    expect(await client.listModels()).toEqual(["a-model", "z-model"]);
    expect(requested[0]).toBe("https://api.example.com/v1/models");
  });

  it("distinguishes caller abort from request timeout", async () => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      if (init?.signal?.aborted) return Promise.reject(new Error("aborted"));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    const client = createChatClient({
      baseUrl: "https://api.example.com/v1",
      model: "m",
      apiKey: "",
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      client.complete([{ role: "user", content: "hi" }], { signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "aborted" });
    await expect(
      client.complete([{ role: "user", content: "hi" }], { timeoutMs: 10 }),
    ).rejects.toMatchObject({ kind: "timeout" });
  });

  it("sets redirect error and only sends content-type when a request body exists", async () => {
    const calls: Array<RequestInit | undefined> = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      calls.push(init);
      if (init?.method === "GET") return { ok: true, json: async () => ({ data: [] }) };
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: '```json\n{"ok":true}\n```' } }] }),
      };
    });
    const client = createChatClient({
      baseUrl: "https://api.example.com/v1",
      model: "m",
      apiKey: "sk-key",
    });
    await client.listModels();
    const parsed = await client.completeJson<{ ok: boolean }>([{ role: "user", content: "hi" }]);
    expect(parsed).toEqual({ ok: true });
    expect(calls[0]?.redirect).toBe("error");
    expect(calls[0]?.headers).not.toHaveProperty("content-type");
    expect(calls[0]?.headers).toMatchObject({ authorization: "Bearer sk-key" });
    expect(calls[1]?.redirect).toBe("error");
    expect(calls[1]?.headers).toMatchObject({
      "content-type": "application/json",
      authorization: "Bearer sk-key",
    });
  });

  it("reports contentJson ProviderFailure when completeJson receives invalid JSON", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "not json" } }] }),
    }));
    const client = createChatClient({
      baseUrl: "https://api.example.com/v1",
      model: "m",
      apiKey: "",
    });
    await expect(client.completeJson([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "invalidResponse",
      detail: "contentJson",
    });
  });
});
