import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createTriageServer } from "./server.mjs";

async function startServer(options) {
  const server = createTriageServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function postTriage(baseUrl, rawBody) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawBody,
  });
  const body = await response.json();
  return { status: response.status, body };
}

describe("POST /api/triage", () => {
  let instance;

  before(async () => {
    instance = await startServer();
  });

  after(async () => {
    await instance.close();
  });

  it("returns ready response for valid delivery, pricing, and other requests", async () => {
    const cases = [
      { text: "Когда будет доставка заказа?", expectedTopic: "delivery" },
      { text: "Подскажите стоимость подписки", expectedTopic: "pricing" },
      { text: "Нужна помощь с аккаунтом", expectedTopic: "other" },
    ];

    for (const { text, expectedTopic } of cases) {
      const { status, body } = await postTriage(instance.baseUrl, JSON.stringify({ text }));
      assert.equal(status, 200);
      assert.equal(body.status, "ready");
      assert.equal(body.topic, expectedTopic);
      assert.equal(typeof body.draft, "string");
      assert.ok(body.draft.length > 0);
    }
  });

  it("returns 400 invalid_input for empty, non-string, missing, or malformed payloads", async () => {
    const invalidPayloads = [
      JSON.stringify({ text: "" }),
      JSON.stringify({ text: "   " }),
      JSON.stringify({}),
      JSON.stringify({ text: 42 }),
      "",
      "null",
      "[]",
      "\"строка\"",
      "{broken",
    ];

    for (const payload of invalidPayloads) {
      const { status, body } = await postTriage(instance.baseUrl, payload);
      assert.equal(status, 400);
      assert.deepEqual(body, { status: "invalid_input" });
    }
  });

  it("returns 200 manual_review on model timeout within 300ms cap", async () => {
    const startedAt = performance.now();
    const { status, body } = await postTriage(
      instance.baseUrl,
      JSON.stringify({ text: "Запрос [timeout]" }),
    );
    const elapsedMs = performance.now() - startedAt;

    assert.equal(status, 200);
    assert.deepEqual(body, { status: "manual_review", topic: null, draft: null });
    assert.ok(elapsedMs < 700, `expected timeout response under 700ms, got ${elapsedMs}ms`);
  });

  it("returns 200 manual_review for error, bad-json, bad-topic, and empty-draft", async () => {
    const markers = ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"];

    for (const marker of markers) {
      const { status, body } = await postTriage(
        instance.baseUrl,
        JSON.stringify({ text: `Заявка ${marker}` }),
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { status: "manual_review", topic: null, draft: null });
    }
  });

  it("enforces timeout even when classifier ignores AbortSignal", async () => {
    const hangingServer = await startServer({
      classifyFn: () => new Promise(() => {}),
      timeoutMs: 50,
    });

    try {
      const startedAt = performance.now();
      const { status, body } = await postTriage(
        hangingServer.baseUrl,
        JSON.stringify({ text: "Обычный запрос" }),
      );
      const elapsedMs = performance.now() - startedAt;

      assert.equal(status, 200);
      assert.deepEqual(body, { status: "manual_review", topic: null, draft: null });
      assert.ok(elapsedMs < 200, `expected hanging classifier timeout under 200ms, got ${elapsedMs}ms`);
    } finally {
      await hangingServer.close();
    }
  });

  it("strips extra fields from model output and trims draft whitespace", async () => {
    const customServer = await startServer({
      classifyFn: async () => JSON.stringify({ topic: "pricing", draft: "  Уточним тариф.  ", extra: "ignored" }),
    });

    try {
      const { status, body } = await postTriage(
        customServer.baseUrl,
        JSON.stringify({ text: "Сколько стоит?" }),
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { status: "ready", topic: "pricing", draft: "Уточним тариф." });
    } finally {
      await customServer.close();
    }
  });

  it("returns 404 not_found for unknown routes", async () => {
    const response = await fetch(`${instance.baseUrl}/api/unknown`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { status: "not_found" });
  });

  it("serves index.html on GET /", async () => {
    const response = await fetch(`${instance.baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    const html = await response.text();
    assert.match(html, /<form/);
    assert.match(html, /\/api\/triage/);
  });
});
