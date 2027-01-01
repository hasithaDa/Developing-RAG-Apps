const conversationStorageKey = "rag-assistant-conversations";
const themeStorageKey = "rag-assistant-theme";
const allowedExtensions = [".pdf", ".txt", ".docx", ".md", ".markdown"];

const elements = {
  body: document.body,
  chatScroll: document.querySelector("#chatScroll"),
  composer: document.querySelector("#composer"),
  composerError: document.querySelector("#composerError"),
  conversationList: document.querySelector("#conversationList"),
  documentList: document.querySelector("#documentList"),
  fileInput: document.querySelector("#fileInput"),
  historyEmpty: document.querySelector("#historyEmpty"),
  messageInput: document.querySelector("#messageInput"),
  messages: document.querySelector("#messages"),
  sendButton: document.querySelector("#sendButton"),
  sidebarScrim: document.querySelector("#sidebarScrim"),
  toastRegion: document.querySelector("#toastRegion"),
  welcome: document.querySelector("#welcomeScreen"),
};

let conversations = loadConversations();
let activeConversationId = null;
let documents = [];
let isResponding = false;
let isUploading = false;

function loadConversations() {
  try {
    const stored = JSON.parse(localStorage.getItem(conversationStorageKey) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function saveConversations() {
  localStorage.setItem(conversationStorageKey, JSON.stringify(conversations));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function formatTime(timestamp) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(timestamp));
}

function formatBytes(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function icon(name) {
  const paths = {
    chat: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8m-8 4h8"/>',
    bot: '<path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M2 14h2m16 0h2m-11-2v.01M15 12v.01M9 17h6"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    trash: '<path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
    source: '<path d="M12 3 2 8l10 5 10-5-10-5Z"/><path d="m2 12 10 5 10-5m-20 4 10 5 10-5"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.file}</svg>`;
}

function renderConversations() {
  elements.conversationList.innerHTML = conversations
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((conversation) => `
      <div class="conversation-item ${conversation.id === activeConversationId ? "active" : ""}" data-id="${escapeHtml(conversation.id)}" role="button" tabindex="0">
        ${icon("chat")}
        <span class="conversation-title" title="${escapeHtml(conversation.title)}">${escapeHtml(conversation.title)}</span>
        <button class="conversation-delete" data-delete="${escapeHtml(conversation.id)}" aria-label="Delete ${escapeHtml(conversation.title)}">${icon("trash")}</button>
      </div>`).join("");
  elements.historyEmpty.hidden = conversations.length > 0;
}

function highlightCode(code) {
  const keywords = new Set(["const", "let", "var", "function", "return", "if", "else", "for", "while", "class", "new", "import", "from", "export", "async", "await", "try", "catch", "true", "false", "null", "undefined", "def", "print", "public", "private", "static", "void", "int", "string"]);
  const tokenPattern = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|async|await|try|catch|true|false|null|undefined|def|print|public|private|static|void|int|string)\b|\b\d+(?:\.\d+)?\b)/g;
  return escapeHtml(code).replace(tokenPattern, (token) => {
    let style = "";
    if (token.startsWith("//")) style = "comment";
    else if (/^["'`]/.test(token)) style = "string";
    else if (/^\d/.test(token)) style = "number";
    else if (keywords.has(token)) style = "keyword";
    return style ? `<span class="syntax-${style}">${token}</span>` : token;
  });
}

function renderMarkdown(markdown) {
  const codeBlocks = [];
  const withoutCode = markdown.replace(/```([\w-]*)[ \t]*\n([\s\S]*?)```/g, (_, language, code) => {
    const label = escapeHtml(language || "code");
    const block = `<div class="code-block"><div class="code-header"><span>${label}</span></div><pre><code>${highlightCode(code.replace(/\n$/, ""))}</code></pre></div>`;
    codeBlocks.push(block);
    return `\u0000CODE${codeBlocks.length - 1}\u0000`;
  });
  let html = escapeHtml(withoutCode);
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  const lines = html.split("\n");
  const output = [];
  let paragraph = [];
  let listType = "";
  const closeParagraph = () => {
    if (paragraph.length) output.push(`<p>${paragraph.join("<br>")}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (listType) output.push(`</${listType}>`);
    listType = "";
  };
  for (const line of lines) {
    const codeToken = line.match(/^\u0000CODE(\d+)\u0000$/);
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (!line.trim()) {
      closeParagraph();
      closeList();
    } else if (codeToken) {
      closeParagraph();
      closeList();
      output.push(codeBlocks[Number(codeToken[1])]);
    } else if (heading) {
      closeParagraph();
      closeList();
      const level = heading[1].length;
      output.push(`<h${level}>${heading[2]}</h${level}>`);
    } else if (bullet || numbered) {
      closeParagraph();
      const nextType = bullet ? "ul" : "ol";
      if (listType && listType !== nextType) closeList();
      if (!listType) {
        listType = nextType;
        output.push(`<${listType}>`);
      }
      output.push(`<li>${(bullet || numbered)[1]}</li>`);
    } else if (line.startsWith("&gt; ")) {
      closeParagraph();
      closeList();
      output.push(`<blockquote>${line.slice(5)}</blockquote>`);
    } else {
      closeList();
      paragraph.push(line);
    }
  }
  closeParagraph();
  closeList();
  return output.join("");
}

function renderSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return "";
  return `<section class="sources"><div class="sources-title">${icon("source")} Sources</div>${sources.map((source, index) => `
    <div class="source-item"><span class="source-index">${index + 1}</span><div class="source-copy"><strong>${escapeHtml(source.name || "Document")}</strong><span>${escapeHtml(source.excerpt || "")}</span></div></div>`).join("")}</section>`;
}

function renderMessages() {
  const conversation = conversations.find((item) => item.id === activeConversationId);
  const hasMessages = conversation && conversation.messages.length > 0;
  elements.welcome.hidden = Boolean(hasMessages);
  elements.messages.classList.toggle("visible", Boolean(hasMessages));
  if (!hasMessages) {
    elements.messages.innerHTML = "";
    return;
  }

  elements.messages.innerHTML = conversation.messages.map((message, index) => {
    const isUser = message.role === "user";
    const answerActions = !isUser && !message.pending && !message.error
      ? `<div class="response-actions"><button class="response-action copy-response" data-copy-index="${index}" aria-label="Copy response">${icon("copy")}<span>Copy</span></button></div>`
      : "";
    const content = message.pending
      ? '<div class="thinking" aria-label="Generating response"><i></i><i></i><i></i><span>Searching your documents...</span></div>'
      : message.error
        ? `<p>${escapeHtml(message.content)}</p>`
        : isUser
          ? `<p>${escapeHtml(message.content).replace(/\n/g, "<br>")}</p>`
          : renderMarkdown(message.content);
    return `<article class="message ${isUser ? "user" : "assistant"}">
      <div class="message-avatar">${isUser ? "H" : icon("bot")}</div>
      <div class="message-body">
        <div class="message-meta">${isUser ? "You" : "RAG Assistant"}<time>${formatTime(message.timestamp)}</time></div>
        <div class="message-content">${content}</div>
        ${!isUser && !message.pending && !message.error ? renderSources(message.sources) : ""}
        ${answerActions}
      </div>
    </article>`;
  }).join("");
}

function refreshView() {
  renderConversations();
  renderMessages();
  if (elements.messages.classList.contains("visible")) {
    elements.chatScroll.scrollTop = elements.chatScroll.scrollHeight;
  }
}

function createConversation() {
  const conversation = { id: crypto.randomUUID(), title: "New conversation", messages: [], updatedAt: Date.now() };
  conversations.push(conversation);
  activeConversationId = conversation.id;
  saveConversations();
  refreshView();
  elements.messageInput.focus();
  closeSidebar();
}

function getActiveConversation() {
  return conversations.find((conversation) => conversation.id === activeConversationId);
}

function updateSendButton() {
  elements.sendButton.disabled = !elements.messageInput.value.trim() || isResponding;
}

function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  elements.toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), 3900);
}

function setComposerError(message = "") {
  elements.composerError.textContent = message;
  elements.composerError.classList.toggle("visible", Boolean(message));
}

async function sendMessage(text) {
  const question = text.trim();
  if (!question || isResponding) return;
  if (!activeConversationId) createConversation();
  const conversation = getActiveConversation();
  if (!conversation) return;

  const now = Date.now();
  conversation.messages.push({ role: "user", content: question, timestamp: now });
  if (conversation.title === "New conversation") {
    conversation.title = question.length > 43 ? `${question.slice(0, 40).trimEnd()}...` : question;
  }
  conversation.updatedAt = now;
  const answer = { role: "assistant", content: "", sources: [], timestamp: Date.now(), pending: true };
  conversation.messages.push(answer);
  isResponding = true;
  elements.messageInput.value = "";
  elements.messageInput.style.height = "auto";
  updateSendButton();
  setComposerError();
  saveConversations();
  refreshView();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to get an answer.");
    answer.content = result.answer;
    answer.sources = result.sources || [];
  } catch (error) {
    answer.error = true;
    answer.content = error instanceof Error ? error.message : "Something went wrong. Please try again.";
  } finally {
    answer.pending = false;
    answer.timestamp = Date.now();
    conversation.updatedAt = Date.now();
    isResponding = false;
    saveConversations();
    updateSendButton();
    refreshView();
  }
}

function setTheme(theme) {
  elements.body.dataset.theme = theme;
  localStorage.setItem(themeStorageKey, theme);
  document.querySelector("#themeLabel").textContent = theme === "dark" ? "Light appearance" : "Dark appearance";
}

function toggleTheme() {
  setTheme(elements.body.dataset.theme === "dark" ? "light" : "dark");
}

function openSidebar() {
  elements.body.classList.add("sidebar-open");
}

function closeSidebar() {
  elements.body.classList.remove("sidebar-open");
}

async function loadDocuments() {
  try {
    const response = await fetch("/api/documents");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load documents.");
    documents = result.documents;
    renderDocuments();
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not load documents.", "error");
  }
}

async function loadOllamaStatus() {
  const label = document.querySelector("#modelLabel");
  const dot = document.querySelector("#ollamaStatusDot");
  try {
    const response = await fetch("/api/status");
    const status = await response.json();
    label.textContent = status.available ? "Ollama ready" : "Ollama unavailable";
    dot.classList.toggle("offline", !status.available);
    dot.classList.remove("checking");
  } catch {
    label.textContent = "Ollama unavailable";
    dot.classList.add("offline");
    dot.classList.remove("checking");
  }
}

function renderDocuments(pending = []) {
  elements.documentList.innerHTML = [
    ...pending.map((file) => `<div class="document-item"><span class="file-icon">${icon("file")}</span><span class="document-copy"><strong title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</strong><small>Uploading ${Math.round(file.progress)}% · processing</small></span></div>`),
    ...documents.map((document) => `<div class="document-item"><span class="file-icon">${icon("file")}</span><span class="document-copy"><strong title="${escapeHtml(document.name)}">${escapeHtml(document.name)}</strong><small>${formatBytes(document.size)} · ready to search</small></span><button class="document-remove" data-remove-document="${escapeHtml(document.id)}" aria-label="Remove ${escapeHtml(document.name)}">${icon("trash")}</button></div>`),
  ].join("");
}

function uploadFile(file) {
  return new Promise((resolve, reject) => {
    const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (!allowedExtensions.includes(extension)) {
      reject(new Error(`${file.name}: file type is not supported.`));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      reject(new Error(`${file.name}: files must be 20 MB or smaller.`));
      return;
    }
    const pending = { name: file.name, progress: 0 };
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);
    isUploading = true;
    renderDocuments([pending]);
    xhr.open("POST", "/api/documents");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        pending.progress = event.total ? Math.round((event.loaded / event.total) * 100) : 0;
        renderDocuments([pending]);
      }
    };
    xhr.onload = () => {
      isUploading = false;
      let result;
      try { result = JSON.parse(xhr.responseText); } catch { result = {}; }
      if (xhr.status < 200 || xhr.status >= 300) {
        loadDocuments();
        reject(new Error(result.error || `Could not upload ${file.name}.`));
        return;
      }
      documents.push(result.document);
      renderDocuments();
      resolve(result.document);
    };
    xhr.onerror = () => {
      isUploading = false;
      loadDocuments();
      reject(new Error(`Network error while uploading ${file.name}.`));
    };
    xhr.send(formData);
  });
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  for (const file of files) {
    try {
      await uploadFile(file);
      showToast(`${file.name} is ready to search.`, "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Upload failed.", "error");
    }
  }
}

async function removeDocument(id) {
  try {
    const response = await fetch(`/api/documents/${encodeURIComponent(id)}`, { method: "DELETE" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not remove document.");
    documents = documents.filter((document) => document.id !== id);
    renderDocuments();
    showToast("Document removed from your knowledge base.");
  } catch (error) {
    void loadDocuments();
    showToast(error instanceof Error ? error.message : "Could not remove document.", "error");
  }
}

elements.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  void sendMessage(elements.messageInput.value);
});

elements.messageInput.addEventListener("input", () => {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 155)}px`;
  updateSendButton();
});

elements.messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void sendMessage(elements.messageInput.value);
  }
});

document.querySelector("#newChat").addEventListener("click", createConversation);
document.querySelector("#themeToggle").addEventListener("click", toggleTheme);
document.querySelector("#topThemeToggle").addEventListener("click", toggleTheme);
document.querySelector("#openSidebar").addEventListener("click", openSidebar);
document.querySelector("#closeSidebar").addEventListener("click", closeSidebar);
elements.sidebarScrim.addEventListener("click", closeSidebar);
document.querySelector("#addDocument").addEventListener("click", () => elements.fileInput.click());
document.querySelector("#uploadMini").addEventListener("click", () => elements.fileInput.click());
document.querySelector("#composerUpload").addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", (event) => {
  void uploadFiles(event.target.files);
  event.target.value = "";
});

document.querySelectorAll(".suggestion-card").forEach((button) => {
  button.addEventListener("click", () => void sendMessage(button.dataset.prompt || ""));
});

elements.conversationList.addEventListener("click", (event) => {
  const deleteButton = event.target.closest("[data-delete]");
  if (deleteButton) {
    event.stopPropagation();
    conversations = conversations.filter((conversation) => conversation.id !== deleteButton.dataset.delete);
    if (activeConversationId === deleteButton.dataset.delete) activeConversationId = null;
    saveConversations();
    refreshView();
    return;
  }
  const item = event.target.closest("[data-id]");
  if (item) {
    activeConversationId = item.dataset.id;
    refreshView();
    closeSidebar();
  }
});

elements.conversationList.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches("[data-id]")) {
    activeConversationId = event.target.dataset.id;
    refreshView();
    closeSidebar();
  }
});

elements.messages.addEventListener("click", async (event) => {
  const button = event.target.closest(".copy-response");
  if (!button) return;
  const message = getActiveConversation()?.messages[Number(button.dataset.copyIndex)];
  if (!message) return;
  try {
    await navigator.clipboard.writeText(message.content);
    button.innerHTML = `${icon("check")}<span>Copied</span>`;
    window.setTimeout(() => {
      if (button.isConnected) button.innerHTML = `${icon("copy")}<span>Copy</span>`;
    }, 1400);
  } catch {
    showToast("Clipboard access is unavailable in this browser.", "error");
  }
});

elements.documentList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-document]");
  if (button) void removeDocument(button.dataset.removeDocument);
});

document.querySelector("#clearHistory").addEventListener("click", () => {
  if (!conversations.length) return;
  conversations = [];
  activeConversationId = null;
  saveConversations();
  refreshView();
  showToast("Conversation history cleared.");
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    createConversation();
  }
  if (event.key === "Escape") closeSidebar();
});

document.addEventListener("dragover", (event) => event.preventDefault());
document.addEventListener("drop", (event) => {
  event.preventDefault();
  void uploadFiles(event.dataTransfer?.files);
});

const storedTheme = localStorage.getItem(themeStorageKey);
setTheme(storedTheme === "dark" ? "dark" : "light");
renderConversations();
renderMessages();
void loadDocuments();
void loadOllamaStatus();
