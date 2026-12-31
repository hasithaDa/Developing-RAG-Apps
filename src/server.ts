import { createReadStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addDocument, askDocuments, checkOllama, initializeRag, listDocuments, removeDocument } from "./rag.js";

const port = Number(process.env.PORT || 3000);
const publicDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");
const maximumUploadBytes = 20 * 1024 * 1024;
const allowedExtensions = new Set([".pdf", ".txt", ".docx", ".md", ".markdown"]);

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      throw Object.assign(new Error("Request is too large."), { status: 413 });
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const body = await readBody(request, 64 * 1024);
  try {
    const parsed: unknown = JSON.parse(body.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object.");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { status: 400 });
  }
}

async function readUpload(request: IncomingMessage): Promise<{ name: string; content: Buffer }> {
  const contentType = request.headers["content-type"] || "";
  const boundary = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!contentType.toLowerCase().startsWith("multipart/form-data") || !boundary) {
    throw Object.assign(new Error("Upload must use multipart form data."), { status: 400 });
  }

  const body = await readBody(request, maximumUploadBytes + 64 * 1024);
  const marker = `--${(boundary[1] || boundary[2]).trim()}`;
  const parts = body.toString("latin1").split(marker);
  for (const part of parts) {
    const separator = part.indexOf("\r\n\r\n");
    if (separator < 0 || !part.toLowerCase().includes('name="file"')) {
      continue;
    }
    const header = part.slice(0, separator);
    const filename = header.match(/filename="([^"]+)"/i)?.[1];
    if (!filename) {
      continue;
    }
    const name = path.basename(filename);
    const extension = path.extname(name).toLowerCase();
    if (!allowedExtensions.has(extension)) {
      throw Object.assign(new Error("Supported file types are PDF, TXT, DOCX, and Markdown."), { status: 415 });
    }
    const fileContent = part.slice(separator + 4).replace(/\r\n$/, "");
    const content = Buffer.from(fileContent, "latin1");
    if (content.length > maximumUploadBytes) {
      throw Object.assign(new Error("Files must be 20 MB or smaller."), { status: 413 });
    }
    return { name, content };
  }
  throw Object.assign(new Error("Choose a file to upload."), { status: 400 });
}

async function serveStatic(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const requestPath = new URL(request.url || "/", "http://localhost").pathname;
  const assetPath = requestPath === "/" ? "/index.html" : requestPath;
  const filePath = path.resolve(publicDirectory, `.${assetPath}`);
  if (!filePath.startsWith(`${publicDirectory}${path.sep}`)) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  try {
    const details = await stat(filePath);
    if (!details.isFile()) {
      sendJson(response, 404, { error: "Not found." });
      return;
    }
  } catch {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  const contentTypes: Record<string, string> = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
  };
  response.writeHead(200, {
    "content-type": contentTypes[path.extname(filePath)] || "application/octet-stream",
    "x-content-type-options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url || "/", "http://localhost");
  try {
    if (request.method === "GET" && url.pathname === "/api/documents") {
      sendJson(response, 200, { documents: await listDocuments() });
    } else if (request.method === "GET" && url.pathname === "/api/status") {
      sendJson(response, 200, await checkOllama());
    } else if (request.method === "POST" && url.pathname === "/api/chat") {
      const body = await readJson(request);
      if (typeof body.question !== "string" || !body.question.trim()) {
        sendJson(response, 400, { error: "Enter a question before sending." });
        return;
      }
      const result = await askDocuments(body.question.trim());
      sendJson(response, 200, result);
    } else if (request.method === "POST" && url.pathname === "/api/documents") {
      const upload = await readUpload(request);
      const document = await addDocument(upload.name, upload.content);
      sendJson(response, 201, { document });
    } else if (request.method === "DELETE" && url.pathname.startsWith("/api/documents/")) {
      const id = decodeURIComponent(url.pathname.slice("/api/documents/".length));
      await removeDocument(id);
      sendJson(response, 200, { success: true });
    } else if (request.method === "GET") {
      await serveStatic(request, response);
    } else {
      sendJson(response, 404, { error: "Not found." });
    }
  } catch (error) {
    const failure = error as Error & { status?: number };
    const message = `${failure.message} ${String(failure.cause || "")}`;
    const status = failure.status || (/fetch failed|ECONNREFUSED|ETIMEDOUT/i.test(message) ? 503 : 500);
    if (status >= 500) {
      console.error("Request failed:", error);
    }
    const publicMessage = status === 503
      ? "Ollama is unavailable. Check that it is running and try again."
      : status >= 500 ? "Unable to process your request. Please try again." : failure.message || "Something went wrong.";
    sendJson(response, status, { error: publicMessage });
  }
}

async function main(): Promise<void> {
  await mkdir(path.resolve("data"), { recursive: true });
  await initializeRag();
  createServer((request, response) => void handle(request, response)).listen(port, () => {
    console.log(`RAG Assistant is ready at http://localhost:${port}`);
  });
}

main().catch((error: unknown) => {
  console.error("Unable to start RAG Assistant:", error);
  process.exitCode = 1;
});
