/**
 * Askly Frontend Logic
 *
 * Manages conversation state, localStorage persistence, markdown rendering,
 * serverless API calls with timeouts, and friendly error recovery.
 */

const STORAGE_KEY = "askly_chat_history_v1";
const API_URL = "/.netlify/functions/chat";
const MAX_HISTORY_TO_SEND = 20;
const SLOW_WARNING_MS = 12_000; // Show "Still working..." after 12 seconds
const REQUEST_TIMEOUT_MS = 60_000; // Abort request after 60 seconds

// DOM elements
const chatArea = document.getElementById("chat-area");
const welcomeScreen = document.getElementById("welcome-screen");
const messagesEl = document.getElementById("messages");
const chatForm = document.getElementById("chat-form");
const messageInput = document.getElementById("message-input");
const sendBtn = document.getElementById("send-btn");
const newChatBtn = document.getElementById("new-chat-btn");
const exampleBtns = document.querySelectorAll(".example-btn");

// App state
let messages = []; // Array of { role: "user" | "assistant", content: string }
let isLoading = false;
let activeController = null;

/* ==========================================================================
   Persistence (localStorage wrapped in try/catch)
   ========================================================================== */

function saveHistory() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
  } catch (err) {
    // Ignore storage quota or private-browsing errors so the chat keeps working.
    console.warn("Could not save chat history:", err);
  }
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== ""
    );
  } catch (err) {
    console.warn("Could not load chat history:", err);
    return [];
  }
}

function clearHistory() {
  // Abort any in-flight request when starting a new chat.
  if (activeController) {
    activeController.abort();
    activeController = null;
  }
  messages = [];
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    console.warn("Could not clear chat history:", err);
  }
  setLoading(false);
  renderAllMessages();
  messageInput.focus();
}

/* ==========================================================================
   Safe Markdown Renderer (Escapes HTML first to prevent XSS)
   ========================================================================== */

function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdown(escapedText) {
  // Inline code (`code`)
  let html = escapedText.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold (**text**)
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return html;
}

function renderMarkdown(rawText) {
  // 1. Escape all HTML characters first so user/AI text cannot inject scripts.
  const escaped = escapeHtml(rawText);

  // 2. Pull out fenced code blocks (```...```) so their inner lines aren't parsed as lists.
  const codeBlocks = [];
  const withPlaceholders = escaped.replace(
    /```(?:\w+)?\n?([\s\S]*?)```/g,
    (_, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
      return `\n@@CODE_BLOCK_${idx}@@\n`;
    }
  );

  // 3. Process line-by-line for bullet lists, numbered lists, and paragraphs.
  const lines = withPlaceholders.split("\n");
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      out.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      out.push("</ol>");
      inOl = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    // Restore code block placeholder
    const codeMatch = trimmed.match(/^@@CODE_BLOCK_(\d+)@@$/);
    if (codeMatch) {
      closeLists();
      out.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }

    // Bullet list item (- item or * item)
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) {
        out.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        out.push("<ul>");
        inUl = true;
      }
      out.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    // Numbered list item (1. item)
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) {
        out.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        out.push("<ol>");
        inOl = true;
      }
      out.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    closeLists();

    if (trimmed !== "") {
      out.push(`<p>${formatInlineMarkdown(trimmed)}</p>`);
    }
  }

  closeLists();
  return out.join("");
}

/* ==========================================================================
   UI Rendering Helpers
   ========================================================================== */

function scrollToBottom() {
  chatArea.scrollTop = chatArea.scrollHeight;
}

function updateWelcomeVisibility() {
  const hasMessages = messages.length > 0;
  welcomeScreen.classList.toggle("hidden", hasMessages);
}

function createMessageElement(msg) {
  const row = document.createElement("div");
  row.className = `message-row ${msg.role}`;

  const bubble = document.createElement("div");
  bubble.className = "bubble";

  if (msg.role === "user") {
    bubble.textContent = msg.content;
  } else {
    bubble.innerHTML = renderMarkdown(msg.content);
  }

  row.appendChild(bubble);
  return row;
}

function renderAllMessages() {
  messagesEl.innerHTML = "";
  for (const msg of messages) {
    messagesEl.appendChild(createMessageElement(msg));
  }
  updateWelcomeVisibility();
  scrollToBottom();
}

function removeTransientElements() {
  document.getElementById("typing-row")?.remove();
  document.getElementById("error-row")?.remove();
}

function showTypingIndicator() {
  removeTransientElements();

  const row = document.createElement("div");
  row.className = "message-row assistant";
  row.id = "typing-row";

  const bubble = document.createElement("div");
  bubble.className = "bubble typing-bubble";
  bubble.setAttribute("aria-label", "Askly is typing");

  const dots = document.createElement("div");
  dots.className = "typing-dots";
  dots.innerHTML = "<span></span><span></span><span></span>";

  bubble.appendChild(dots);
  row.appendChild(bubble);
  messagesEl.appendChild(row);
  scrollToBottom();

  return bubble;
}

function showErrorBox(errorMessage) {
  removeTransientElements();

  const row = document.createElement("div");
  row.className = "message-row assistant";
  row.id = "error-row";

  const box = document.createElement("div");
  box.className = "error-box";
  box.setAttribute("role", "alert");

  const text = document.createElement("span");
  text.textContent = errorMessage;

  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "retry-btn";
  retryBtn.textContent = "Retry";
  retryBtn.addEventListener("click", () => {
    // Resend the existing history (the last user message is already saved)
    // without adding a duplicate message.
    requestAssistantReply();
  });

  box.appendChild(text);
  box.appendChild(retryBtn);
  row.appendChild(box);
  messagesEl.appendChild(row);
  scrollToBottom();
}

function setLoading(loading) {
  isLoading = loading;
  sendBtn.disabled = loading;
}

/* ==========================================================================
   Sending Messages & Error Handling
   ========================================================================== */

async function requestAssistantReply() {
  if (isLoading || messages.length === 0) return;

  // Immediate check if the browser knows it is offline.
  if (!navigator.onLine) {
    showErrorBox(
      "You appear to be offline. Check your internet connection and tap Retry."
    );
    return;
  }

  setLoading(true);
  const typingBubble = showTypingIndicator();

  const controller = new AbortController();
  activeController = controller;
  let didTimeout = false;

  // After 12 seconds, let the user know we're still waiting.
  const slowTimer = setTimeout(() => {
    const notice = document.createElement("span");
    notice.className = "slow-notice";
    notice.textContent = "Still working… this is taking longer than usual.";
    typingBubble.appendChild(notice);
    scrollToBottom();
  }, SLOW_WARNING_MS);

  // After 60 seconds, abort the request and show a timeout error.
  const timeoutTimer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const recentMessages = messages.slice(-MAX_HISTORY_TO_SEND);
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: recentMessages }),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error(
          data.error ||
            "Rate limit reached (HTTP 429). Please wait a moment and try again."
        );
      }
      throw new Error(
        data.error ||
          `Server error (HTTP ${response.status}). Please try again.`
      );
    }

    if (typeof data.reply !== "string" || data.reply.trim() === "") {
      throw new Error("The AI sent an empty reply. Please try again.");
    }

    removeTransientElements();

    const assistantMsg = { role: "assistant", content: data.reply };
    messages.push(assistantMsg);
    saveHistory();
    messagesEl.appendChild(createMessageElement(assistantMsg));
    scrollToBottom();
  } catch (err) {
    // If the user clicked "New chat" while waiting, don't show an error.
    if (err.name === "AbortError" && !didTimeout) {
      return;
    }

    if (didTimeout) {
      showErrorBox(
        "The request timed out after 60 seconds. Please try again."
      );
    } else if (!navigator.onLine || err.name === "TypeError") {
      showErrorBox(
        "Network error: could not reach the server. Check your connection and try again."
      );
    } else {
      showErrorBox(
        err.message || "Something went wrong on the server. Please try again."
      );
    }
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(timeoutTimer);
    if (activeController === controller) {
      activeController = null;
    }
    setLoading(false);
  }
}

function sendUserMessage(text) {
  const trimmed = text.trim();
  if (!trimmed || isLoading) return;

  removeTransientElements();

  const userMsg = { role: "user", content: trimmed };
  messages.push(userMsg);
  saveHistory();

  updateWelcomeVisibility();
  messagesEl.appendChild(createMessageElement(userMsg));
  scrollToBottom();

  messageInput.value = "";
  autoResizeTextarea();

  requestAssistantReply();
}

/* ==========================================================================
   Textarea Auto-Resize & Event Listeners
   ========================================================================== */

function autoResizeTextarea() {
  messageInput.style.height = "auto";
  messageInput.style.height = `${Math.min(messageInput.scrollHeight, 140)}px`;
}

messageInput.addEventListener("input", autoResizeTextarea);

// Enter sends; Shift+Enter inserts a new line.
messageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendUserMessage(messageInput.value);
  }
});

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  sendUserMessage(messageInput.value);
});

newChatBtn.addEventListener("click", clearHistory);

exampleBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const prompt = btn.dataset.prompt || btn.textContent;
    sendUserMessage(prompt);
  });
});

// Load saved conversation on page open.
messages = loadHistory();
renderAllMessages();

// Register the service worker so Askly can be installed as a mobile PWA.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.warn("Service worker registration failed:", err);
    });
  });
}
