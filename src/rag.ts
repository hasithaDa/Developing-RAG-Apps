import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Ollama, OllamaEmbedding } from "@llamaindex/ollama";
import { DocxReader } from "@llamaindex/readers/docx";
import { MarkdownReader } from "@llamaindex/readers/markdown";
import { PDFReader } from "@llamaindex/readers/pdf";
import { TextFileReader } from "@llamaindex/readers/text";
import { MetadataMode } from "@llamaindex/core/schema";
import { Settings, VectorStoreIndex } from "llamaindex";

const dataDirectory = path.resolve("data");
const uploadsDirectory = path.join(dataDirectory, "uploads");
const supportedExtensions = new Set([".pdf", ".txt", ".docx", ".md", ".markdown"]);

export interface DocumentInfo {
  id: string;
  name: string;
  size: number;
}

export interface DocumentSource {
  name: string;
  excerpt: string;
}

let index: VectorStoreIndex | undefined;
let rebuildQueue: Promise<void> = Promise.resolve();

interface IndexFile {
  path: string;
  name: string;
}

async function findSourceFiles(directory: string): Promise<IndexFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: IndexFile[] = [];
  for (const entry of entries) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (path.resolve(filePath) !== uploadsDirectory) {
        files.push(...await findSourceFiles(filePath));
      }
    } else if (entry.isFile() && supportedExtensions.has(path.extname(entry.name).toLowerCase())) {
      files.push({
        path: filePath,
        name: path.relative(dataDirectory, filePath).split(path.sep).join("/"),
      });
    }
  }
  return files;
}

function configureModels(): void {
  const host = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
  Settings.embedModel = new OllamaEmbedding({
    model: process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text",
    config: { host },
  });
  Settings.llm = new Ollama({
    model: process.env.OLLAMA_MODEL || "llama3.2",
    config: { host },
  });
}

async function loadFile(filePath: string, name: string) {
  const extension = path.extname(name).toLowerCase();
  const content = await readFile(filePath);
  let documents;

  switch (extension) {
    case ".pdf":
      documents = await new PDFReader().loadDataAsContent(content);
      break;
    case ".docx":
      documents = await new DocxReader().loadDataAsContent(content);
      break;
    case ".md":
    case ".markdown":
      documents = await new MarkdownReader().loadDataAsContent(content);
      break;
    case ".txt":
      documents = await new TextFileReader().loadDataAsContent(content);
      break;
    default:
      throw new Error(`Unsupported document format: ${extension}`);
  }

  for (const document of documents) {
    document.metadata.file_name = name;
  }
  return documents;
}

async function buildIndex(): Promise<void> {
  index = undefined;
  await mkdir(uploadsDirectory, { recursive: true });
  const sourceFiles = await findSourceFiles(dataDirectory);
  const uploadFiles = await readdir(uploadsDirectory, { withFileTypes: true });
  const files: IndexFile[] = [
    ...sourceFiles,
    ...uploadFiles
      .filter((entry) => entry.isFile() && supportedExtensions.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => {
        const separator = entry.name.indexOf("---");
        return {
          path: path.join(uploadsDirectory, entry.name),
          name: separator >= 0 ? entry.name.slice(separator + 3) : entry.name,
        };
      }),
  ];

  const documents = (await Promise.all(files.map(({ path: filePath, name }) => loadFile(filePath, name)))).flat();
  configureModels();
  index = documents.length > 0 ? await VectorStoreIndex.fromDocuments(documents) : undefined;
}

function rebuildIndex(): Promise<void> {
  const next = rebuildQueue.then(buildIndex);
  rebuildQueue = next.catch(() => undefined);
  return next;
}

async function getIndex(): Promise<VectorStoreIndex> {
  await rebuildQueue;
  if (!index) {
    await rebuildIndex();
  }
  if (!index) {
    throw new Error("No documents are available yet. Upload a document to get started.");
  }
  return index;
}

export async function listDocuments(): Promise<DocumentInfo[]> {
  await mkdir(uploadsDirectory, { recursive: true });
  const entries = await readdir(uploadsDirectory, { withFileTypes: true });
  const documents = await Promise.all(
    entries.filter((entry) => entry.isFile()).map(async (entry) => {
      const separator = entry.name.indexOf("---");
      const details = await stat(path.join(uploadsDirectory, entry.name));
      return {
        id: separator >= 0 ? entry.name.slice(0, separator) : entry.name,
        name: separator >= 0 ? entry.name.slice(separator + 3) : entry.name,
        size: details.size,
      };
    }),
  );
  return documents;
}

export async function addDocument(name: string, content: Buffer): Promise<DocumentInfo> {
  const extension = path.extname(name).toLowerCase();
  if (!supportedExtensions.has(extension)) {
    throw new Error("Supported file types are PDF, TXT, DOCX, and Markdown.");
  }

  await mkdir(uploadsDirectory, { recursive: true });
  const safeName = path.basename(name).replace(/[^\w.-]/g, "_").slice(0, 100) || `document${extension}`;
  const id = randomUUID();
  const filePath = path.join(uploadsDirectory, `${id}---${safeName}`);
  await writeFile(filePath, content, { flag: "wx" });

  try {
    await rebuildIndex();
  } catch (error) {
    await unlink(filePath);
    await rebuildIndex();
    throw error;
  }

  return { id, name, size: content.length };
}

export async function removeDocument(id: string): Promise<void> {
  const files = await readdir(uploadsDirectory, { withFileTypes: true });
  const file = files.find((entry) => entry.isFile() && entry.name.startsWith(`${id}---`));
  if (!file) {
    throw new Error("Document not found.");
  }
  await unlink(path.join(uploadsDirectory, file.name));
  await rebuildIndex();
}

export async function askDocuments(question: string): Promise<{ answer: string; sources: DocumentSource[] }> {
  const activeIndex = await getIndex();
  const response = await activeIndex.asQueryEngine().query({ query: question });
  const sources = (response.sourceNodes || []).map(({ node }) => ({
    name: String(node.metadata.file_name || node.metadata.file_path || "Document"),
    excerpt: node.getContent(MetadataMode.NONE).slice(0, 280),
  }));
  return { answer: response.response, sources };
}

export async function initializeRag(): Promise<void> {
  configureModels();
}

export async function checkOllama(): Promise<{ available: boolean }> {
  const host = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
  try {
    const response = await fetch(`${host.replace(/\/$/, "")}/api/tags`, {
      signal: AbortSignal.timeout(2500),
    });
    return { available: response.ok };
  } catch {
    return { available: false };
  }
}
