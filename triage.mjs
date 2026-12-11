import { classify } from "./mock-ai.mjs";

export const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);
export const DEFAULT_TIMEOUT_MS = 300;
export const MANUAL_REVIEW = Object.freeze({
  status: "manual_review",
  topic: null,
  draft: null,
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseTriageInput(rawBody) {
  if (typeof rawBody !== "string") {
    return { ok: false };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false };
  }

  if (!isPlainObject(parsed) || typeof parsed.text !== "string") {
    return { ok: false };
  }

  const text = parsed.text.trim();
  if (text.length === 0) {
    return { ok: false };
  }

  return { ok: true, text };
}

export function parseModelOutput(rawOutput) {
  if (typeof rawOutput !== "string") {
    return { ...MANUAL_REVIEW };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    return { ...MANUAL_REVIEW };
  }

  if (!isPlainObject(parsed)) {
    return { ...MANUAL_REVIEW };
  }

  if (typeof parsed.topic !== "string" || !ALLOWED_TOPICS.has(parsed.topic)) {
    return { ...MANUAL_REVIEW };
  }

  if (typeof parsed.draft !== "string") {
    return { ...MANUAL_REVIEW };
  }

  const draft = parsed.draft.trim();
  if (draft.length === 0) {
    return { ...MANUAL_REVIEW };
  }

  return { status: "ready", topic: parsed.topic, draft };
}

export async function triageRequest(
  text,
  { classifyFn = classify, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const controller = new AbortController();
  let timerId;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      reject(new Error("Model timeout"));
    }, timeoutMs);
  });

  try {
    const rawOutput = await Promise.race([
      Promise.resolve().then(() => classifyFn(text, { signal: controller.signal })),
      timeoutPromise,
    ]);
    return parseModelOutput(rawOutput);
  } catch {
    return { ...MANUAL_REVIEW };
  } finally {
    clearTimeout(timerId);
  }
}
