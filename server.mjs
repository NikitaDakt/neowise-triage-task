import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";
import { DEFAULT_TIMEOUT_MS, parseTriageInput, triageRequest } from "./triage.mjs";

const MAX_BODY_BYTES = 64 * 1024;
const html = await readFile(new URL("./index.html", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of request) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      return null;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
}

export function createTriageServer({
  classifyFn = classify,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  return createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");

    if (request.method === "GET" && pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }

    if (request.method !== "POST" || pathname !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }

    try {
      let rawBody;
      try {
        rawBody = await readBody(request);
      } catch {
        return json(response, 400, { status: "invalid_input" });
      }

      const input = parseTriageInput(rawBody);
      if (!input.ok) {
        return json(response, 400, { status: "invalid_input" });
      }

      const result = await triageRequest(input.text, { classifyFn, timeoutMs });
      return json(response, 200, result);
    } catch {
      return json(response, 500, { status: "server_error" });
    }
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const port = Number(process.env.PORT || 3000);
  createTriageServer().listen(port, "127.0.0.1");
}
