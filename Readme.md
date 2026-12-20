# RAG Assistant

A local document Q&A application built around the existing LlamaIndex and Ollama setup. The browser UI is served by a small Node.js API; conversations are saved in browser storage, while uploaded documents stay in `data/uploads/` and are indexed alongside files in `data/`.

## Requirements

- Node.js 18 or newer
- Ollama running locally with the configured chat and embedding models available

The defaults reuse the models from the original example: `llama3.2` and `nomic-embed-text`. Set `OLLAMA_HOST`, `OLLAMA_MODEL`, or `OLLAMA_EMBED_MODEL` before starting to use different Ollama settings. These settings are read only by the server.

## Run

```sh
npm install
ollama pull llama3.2
ollama pull nomic-embed-text
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000). `PORT` can be set to change the server port. `npm run dev` builds and starts the server.

Upload PDF, TXT, DOCX, and Markdown files (up to 20 MB each). The app re-indexes the source documents after uploads and removals. Chat history and the light/dark theme are stored in the browser; documents are stored locally under `data/uploads/`.

The original command-line example remains available with `npx tsc` followed by `node dist/example.js`.