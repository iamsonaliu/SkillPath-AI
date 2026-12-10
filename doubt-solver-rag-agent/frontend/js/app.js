(() => {
  "use strict";

  const STORAGE_API_KEY = "skillpath_rag_api_base";
  let apiBase = localStorage.getItem(STORAGE_API_KEY) || "http://127.0.0.1:8000";

  const state = {
    activeView: "chat",
    activeConversationId: null,
    conversations: [],
    messages: [],
    documents: [],
    health: null,
    isSending: false,
  };

  // DOM References
  const sidebar = document.getElementById("sidebar");
  const collapseSidebarBtn = document.getElementById("collapseSidebarBtn");
  const mobileMenuBtn = document.getElementById("mobileMenuBtn");
  const newChatBtn = document.getElementById("newChatBtn");
  const navItems = document.querySelectorAll(".nav-item");
  const viewTitle = document.getElementById("viewTitle");
  const mockModeBadge = document.getElementById("mockModeBadge");
  const topicFilterInput = document.getElementById("topicFilterInput");
  const globalBanner = document.getElementById("globalBanner");
  const globalBannerText = document.getElementById("globalBannerText");
  const dismissBannerBtn = document.getElementById("dismissBannerBtn");

  const chatView = document.getElementById("chatView");
  const knowledgeView = document.getElementById("knowledgeView");
  const settingsView = document.getElementById("settingsView");

  const welcomeScreen = document.getElementById("welcomeScreen");
  const messagesContainer = document.getElementById("messagesContainer");
  const chatScroll = document.getElementById("chatScroll");
  const chatForm = document.getElementById("chatForm");
  const questionInput = document.getElementById("questionInput");
  const charCount = document.getElementById("charCount");
  const sendBtn = document.getElementById("sendBtn");
  const sendBtnText = document.getElementById("sendBtnText");

  const conversationList = document.getElementById("conversationList");
  const docCountBadge = document.getElementById("docCountBadge");
  const sidebarStatusDot = document.getElementById("sidebarStatusDot");
  const sidebarStatusText = document.getElementById("sidebarStatusText");

  const dropZone = document.getElementById("dropZone");
  const fileInput = document.getElementById("fileInput");
  const uploadTopicInput = document.getElementById("uploadTopicInput");
  const uploadTitleInput = document.getElementById("uploadTitleInput");
  const uploadProgress = document.getElementById("uploadProgress");
  const uploadStatusText = document.getElementById("uploadStatusText");
  const documentsList = document.getElementById("documentsList");
  const documentsEmpty = document.getElementById("documentsEmpty");
  const refreshDocsBtn = document.getElementById("refreshDocsBtn");
  const maxUploadLabel = document.getElementById("maxUploadLabel");

  const settingsGrid = document.getElementById("settingsGrid");
  const refreshSettingsBtn = document.getElementById("refreshSettingsBtn");
  const apiBaseInput = document.getElementById("apiBaseInput");
  const saveApiBaseBtn = document.getElementById("saveApiBaseBtn");

  // Helpers
  function showBanner(message) {
    globalBannerText.textContent = message;
    globalBanner.classList.remove("hidden");
  }

  function hideBanner() {
    globalBanner.classList.add("hidden");
  }

  async function apiRequest(path, options = {}) {
    const url = `${apiBase.replace(/\/+$/, "")}${path}`;
    const response = await fetch(url, options);
    if (!response.ok) {
      let detail = `Request failed (${response.status})`;
      try {
        const err = await response.json();
        if (err && err.detail) {
          detail = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
        }
      } catch {
        // Ignore JSON parse error
      }
      throw new Error(detail);
    }
    return response.json();
  }

  function escapeHtml(text) {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return String(text).replace(/[&<>"']/g, (ch) => map[ch]);
  }

  function formatInlineMarkdown(escapedText) {
    return escapedText
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function renderMarkdown(rawText) {
    if (!rawText) return "";
    const codeBlocks = [];
    const textWithPlaceholders = String(rawText).replace(
      /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g,
      (_, lang, code) => {
        const idx = codeBlocks.length;
        const safeLang = escapeHtml(lang || "code");
        const safeCode = escapeHtml(code.replace(/\n$/, ""));
        codeBlocks.push(
          `<div class="code-block-wrap">
            <div class="code-block-header">
              <span>${safeLang}</span>
              <button type="button" class="action-chip copy-code-btn" data-code="${encodeURIComponent(code)}">Copy</button>
            </div>
            <pre><code>${safeCode}</code></pre>
          </div>`
        );
        return `\n@@CODEBLOCK_${idx}@@\n`;
      }
    );

    const lines = textWithPlaceholders.split("\n");
    const htmlParts = [];
    let listType = null;

    function closeList() {
      if (listType) {
        htmlParts.push(`</${listType}>`);
        listType = null;
      }
    }

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }

      const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
      if (codeMatch) {
        closeList();
        htmlParts.push(codeBlocks[Number(codeMatch[1])]);
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        closeList();
        const level = headingMatch[1].length;
        htmlParts.push(`<h${level}>${formatInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (listType !== "ol") {
          closeList();
          listType = "ol";
          htmlParts.push("<ol>");
        }
        htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
      if (ulMatch) {
        if (listType !== "ul") {
          closeList();
          listType = "ul";
          htmlParts.push("<ul>");
        }
        htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
        continue;
      }

      closeList();
      htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
    }
    closeList();
    return htmlParts.join("");
  }

  function autoResizeTextarea() {
    questionInput.style.height = "auto";
    questionInput.style.height = `${Math.min(questionInput.scrollHeight, 180)}px`;
    charCount.textContent = `${questionInput.value.length} / 4000`;
  }

  // View switching
  function switchView(viewName) {
    state.activeView = viewName;
    chatView.classList.toggle("active", viewName === "chat");
    knowledgeView.classList.toggle("active", viewName === "knowledge");
    settingsView.classList.toggle("active", viewName === "settings");

    navItems.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    const titles = {
      chat: "Doubt Solver",
      knowledge: "Knowledge Base",
      settings: "Settings & Diagnostics",
    };
    viewTitle.textContent = titles[viewName] || "Doubt Solver";
    sidebar.classList.remove("mobile-open");

    if (viewName === "knowledge") loadDocuments();
    if (viewName === "settings") loadHealth();
  }

  // Health & Settings
  async function loadHealth() {
    try {
      const data = await apiRequest("/api/health");
      state.health = data;
      const isOk = data.status === "ok";
      sidebarStatusDot.className = `status-dot ${isOk ? "ok" : ""}`;
      sidebarStatusText.textContent = isOk
        ? `${data.llm_provider.toUpperCase()} · Ready`
        : `${data.llm_provider.toUpperCase()} · Degraded`;
      mockModeBadge.classList.toggle("hidden", !data.mock_mode);
      if (data.settings && data.settings.max_upload_size_mb) {
        maxUploadLabel.textContent = data.settings.max_upload_size_mb;
      }
      renderSettings(data);
    } catch (err) {
      sidebarStatusDot.className = "status-dot error";
      sidebarStatusText.textContent = "Backend offline";
      renderSettings(null, err.message);
    }
  }

  function renderSettings(health, errorMessage = null) {
    if (!health) {
      settingsGrid.innerHTML = `
        <div class="setting-tile">
          <div class="setting-label">Backend Status</div>
          <div class="setting-value" style="color: var(--danger);">Unreachable (${escapeHtml(errorMessage || "Offline")})</div>
        </div>
      `;
      return;
    }

    const s = health.settings || {};
    const tiles = [
      ["Backend Status", health.backend],
      ["LLM Provider", `${health.llm_provider} (${s.active_model || ""})`],
      ["Provider Credentials", health.provider_ready ? "Configured / Ready" : (health.provider_error || "Missing API Key")],
      ["Mock Mode", health.mock_mode ? "Enabled (Offline)" : "Disabled (Live LLM)"],
      ["Embedding Model", health.embedding_model],
      ["Embedding Loaded", health.embedding_loaded ? "Loaded in memory" : "Lazy (loads on first query)"],
      ["Chunk Size / Overlap", `${s.chunk_size} tokens / ${s.chunk_overlap} overlap`],
      ["Top-K / Threshold", `Top ${s.top_k} · Similarity >= ${s.similarity_threshold}`],
      ["Vector DB (ChromaDB)", `${health.vector_db_status} (${health.vector_chunk_count} chunks)`],
      ["MongoDB Status", health.mongodb_status],
    ];

    settingsGrid.innerHTML = tiles
      .map(
        ([label, value]) => `
        <div class="setting-tile">
          <div class="setting-label">${escapeHtml(label)}</div>
          <div class="setting-value">${escapeHtml(String(value))}</div>
        </div>
      `
      )
      .join("");
  }

  // Conversations
  async function loadConversations() {
    try {
      const list = await apiRequest("/api/conversations");
      state.conversations = list;
      renderConversations();
    } catch {
      // Handled by health indicator
    }
  }

  function renderConversations() {
    if (!state.conversations.length) {
      conversationList.innerHTML = `<li style="color: var(--text-muted); font-size: 12px; padding: 6px 8px;">No saved sessions yet</li>`;
      return;
    }

    conversationList.innerHTML = state.conversations
      .map(
        (conv) => `
        <li class="conversation-item ${conv.conversation_id === state.activeConversationId ? "active" : ""}">
          <button type="button" class="conversation-open-btn" data-id="${escapeHtml(conv.conversation_id)}" title="${escapeHtml(conv.title)}">
            ${escapeHtml(conv.title)}
          </button>
          <button type="button" class="conversation-delete-btn" data-delete-id="${escapeHtml(conv.conversation_id)}" title="Delete conversation" aria-label="Delete conversation">&times;</button>
        </li>
      `
      )
      .join("");
  }

  async function openConversation(conversationId) {
    try {
      const detail = await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}`);
      state.activeConversationId = detail.conversation_id;
      state.messages = detail.messages || [];
      if (detail.topic_id) topicFilterInput.value = detail.topic_id;
      switchView("chat");
      renderConversations();
      renderMessages();
    } catch (err) {
      showBanner(err.message);
    }
  }

  function startNewChat() {
    state.activeConversationId = null;
    state.messages = [];
    switchView("chat");
    renderConversations();
    renderMessages();
    questionInput.focus();
  }

  async function deleteConversation(conversationId) {
    try {
      await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "DELETE",
      });
      if (state.activeConversationId === conversationId) {
        state.activeConversationId = null;
        state.messages = [];
      }
      await loadConversations();
      renderMessages();
    } catch (err) {
      showBanner(err.message);
    }
  }

  // Messages rendering
  function renderMessages(isLoading = false) {
    const hasMessages = state.messages.length > 0 || isLoading;
    welcomeScreen.classList.toggle("hidden", hasMessages);
    messagesContainer.classList.toggle("hidden", !hasMessages);

    if (!hasMessages) {
      messagesContainer.innerHTML = "";
      return;
    }

    const html = state.messages
      .map((msg, idx) => {
        if (msg.role === "user") {
          return `
            <div class="msg-row user">
              <div class="msg-bubble">
                <div class="msg-body"><p>${escapeHtml(msg.content).replace(/\n/g, "<br/>")}</p></div>
              </div>
            </div>
          `;
        }

        const statusTag = msg.is_general_knowledge
          ? `<span class="tag general">General Knowledge</span>`
          : `<span class="tag grounded">Grounded in Materials</span>`;
        const mockTag = msg.is_mock ? `<span class="tag">Mock Mode</span>` : "";
        const providerTag = msg.provider ? `<span class="tag">${escapeHtml(msg.provider)}</span>` : "";

        const citationsHtml =
          msg.citations && msg.citations.length
            ? `<div class="citations-box">
                <div class="citations-title">Citations (${msg.citations.length})</div>
                <div class="citation-list">
                  ${msg.citations
                    .map(
                      (c) => `
                      <div class="citation-item">
                        <div class="citation-header">
                          <span>${escapeHtml(c.display)}</span>
                          <span>${Math.round((c.similarity || 0) * 100)}% match</span>
                        </div>
                        <div class="citation-sub">Chunk ID: ${escapeHtml(c.chunk_id)}</div>
                        ${c.excerpt ? `<div class="citation-excerpt">${escapeHtml(c.excerpt)}</div>` : ""}
                      </div>
                    `
                    )
                    .join("")}
                </div>
              </div>`
            : "";

        const upClass = msg.feedback === "helpful" ? "active-up" : "";
        const downClass = msg.feedback === "not_helpful" ? "active-down" : "";

        return `
          <div class="msg-row assistant" data-msg-index="${idx}">
            <div class="msg-bubble">
              <div class="msg-meta">
                ${statusTag}
                ${providerTag}
                ${mockTag}
              </div>
              <div class="msg-body">${renderMarkdown(msg.content)}</div>
              ${citationsHtml}
              <div class="msg-actions">
                <button type="button" class="action-chip copy-msg-btn" data-index="${idx}">Copy</button>
                <button type="button" class="action-chip retry-msg-btn" data-index="${idx}">Retry</button>
                <button type="button" class="action-chip fb-btn ${upClass}" data-id="${escapeHtml(msg.message_id || "")}" data-fb="helpful">Helpful</button>
                <button type="button" class="action-chip fb-btn ${downClass}" data-id="${escapeHtml(msg.message_id || "")}" data-fb="not_helpful">Not helpful</button>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    const loadingHtml = isLoading
      ? `
        <div class="msg-row assistant">
          <div class="msg-bubble">
            <div class="msg-meta"><span class="spinner"></span><span>Retrieving chunks &amp; generating grounded explanation...</span></div>
          </div>
        </div>
      `
      : "";

    messagesContainer.innerHTML = html + loadingHtml;
    chatScroll.scrollTop = chatScroll.scrollHeight;
  }

  async function submitQuestion(rawQuestion) {
    const question = rawQuestion.trim();
    if (!question || state.isSending) return;

    hideBanner();
    state.isSending = true;
    sendBtn.disabled = true;
    sendBtnText.textContent = "Thinking...";

    state.messages.push({
      message_id: `temp_user_${Date.now()}`,
      role: "user",
      content: question,
    });
    renderMessages(true);

    try {
      const payload = {
        question,
        conversation_id: state.activeConversationId,
        topic_id: topicFilterInput.value.trim() || "general",
      };
      const res = await apiRequest("/api/doubts/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      state.activeConversationId = res.conversation_id;
      const convDetail = await apiRequest(`/api/conversations/${encodeURIComponent(res.conversation_id)}`);
      state.messages = convDetail.messages || [];
      await loadConversations();
      renderMessages(false);
    } catch (err) {
      state.messages.pop();
      renderMessages(false);
      showBanner(`Unable to answer doubt: ${err.message}`);
    } finally {
      state.isSending = false;
      sendBtn.disabled = false;
      sendBtnText.textContent = "Send";
    }
  }

  // Knowledge Base
  async function loadDocuments() {
    try {
      const docs = await apiRequest("/api/rag/documents");
      state.documents = docs;
      docCountBadge.textContent = String(docs.length);
      renderDocuments();
    } catch (err) {
      showBanner(`Failed to load documents: ${err.message}`);
    }
  }

  function renderDocuments() {
    const hasDocs = state.documents.length > 0;
    documentsEmpty.classList.toggle("hidden", hasDocs);
    documentsList.classList.toggle("hidden", !hasDocs);

    if (!hasDocs) {
      documentsList.innerHTML = "";
      return;
    }

    documentsList.innerHTML = state.documents
      .map((doc) => {
        const uploadedAt = doc.upload_timestamp
          ? new Date(doc.upload_timestamp).toLocaleString()
          : "";
        const statusColor =
          doc.processing_status === "completed"
            ? "var(--success)"
            : doc.processing_status === "failed"
            ? "var(--danger)"
            : "var(--warning)";

        return `
          <div class="doc-item">
            <div>
              <div class="doc-title">${escapeHtml(doc.title)}</div>
              <div class="doc-meta">
                Type: ${escapeHtml(doc.file_type.toUpperCase())} &middot;
                Topic: ${escapeHtml(doc.topic_id)} &middot;
                Chunks: ${doc.chunk_count} &middot;
                Status: <strong style="color: ${statusColor}">${escapeHtml(doc.processing_status)}</strong> &middot;
                ${escapeHtml(uploadedAt)}
              </div>
              ${doc.error_info ? `<div class="doc-error">${escapeHtml(doc.error_info)}</div>` : ""}
            </div>
            <button type="button" class="secondary-btn delete-doc-btn" data-id="${escapeHtml(doc.document_id)}">Delete</button>
          </div>
        `;
      })
      .join("");
  }

  async function uploadFile(file) {
    if (!file) return;
    hideBanner();
    uploadProgress.classList.remove("hidden");
    uploadStatusText.textContent = `Uploading & indexing '${file.name}'...`;

    const formData = new FormData();
    formData.append("file", file);
    formData.append("topic_id", uploadTopicInput.value.trim() || "general");
    if (uploadTitleInput.value.trim()) {
      formData.append("title", uploadTitleInput.value.trim());
    }

    try {
      const res = await apiRequest("/api/rag/ingest", {
        method: "POST",
        body: formData,
      });
      uploadStatusText.textContent = res.message || "Document indexed.";
      uploadTitleInput.value = "";
      await Promise.all([loadDocuments(), loadHealth()]);
      setTimeout(() => uploadProgress.classList.add("hidden"), 2500);
    } catch (err) {
      uploadProgress.classList.add("hidden");
      showBanner(`Upload failed: ${err.message}`);
      await loadDocuments();
    } finally {
      fileInput.value = "";
    }
  }

  async function deleteDocument(docId) {
    try {
      await apiRequest(`/api/rag/documents/${encodeURIComponent(docId)}`, {
        method: "DELETE",
      });
      await Promise.all([loadDocuments(), loadHealth()]);
    } catch (err) {
      showBanner(`Failed to delete document: ${err.message}`);
    }
  }

  // Event Listeners
  collapseSidebarBtn.addEventListener("click", () => {
    sidebar.classList.toggle("collapsed");
  });

  mobileMenuBtn.addEventListener("click", () => {
    sidebar.classList.toggle("mobile-open");
  });

  navItems.forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  newChatBtn.addEventListener("click", startNewChat);
  dismissBannerBtn.addEventListener("click", hideBanner);

  document.getElementById("suggestedPrompts").addEventListener("click", (e) => {
    const card = e.target.closest(".prompt-card");
    if (!card) return;
    const prompt = card.dataset.prompt || "";
    questionInput.value = prompt;
    autoResizeTextarea();
    submitQuestion(prompt);
  });

  questionInput.addEventListener("input", autoResizeTextarea);

  questionInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      chatForm.requestSubmit();
    }
  });

  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = questionInput.value;
    if (!text.trim() || state.isSending) return;
    questionInput.value = "";
    autoResizeTextarea();
    submitQuestion(text);
  });

  conversationList.addEventListener("click", (e) => {
    const delBtn = e.target.closest(".conversation-delete-btn");
    if (delBtn) {
      deleteConversation(delBtn.dataset.deleteId);
      return;
    }
    const openBtn = e.target.closest(".conversation-open-btn");
    if (openBtn) {
      openConversation(openBtn.dataset.id);
    }
  });

  messagesContainer.addEventListener("click", async (e) => {
    const copyCodeBtn = e.target.closest(".copy-code-btn");
    if (copyCodeBtn) {
      await navigator.clipboard.writeText(decodeURIComponent(copyCodeBtn.dataset.code || ""));
      copyCodeBtn.textContent = "Copied";
      setTimeout(() => (copyCodeBtn.textContent = "Copy"), 1500);
      return;
    }

    const copyBtn = e.target.closest(".copy-msg-btn");
    if (copyBtn) {
      const msg = state.messages[Number(copyBtn.dataset.index)];
      if (msg) {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.textContent = "Copied";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
      }
      return;
    }

    const retryBtn = e.target.closest(".retry-msg-btn");
    if (retryBtn) {
      const idx = Number(retryBtn.dataset.index);
      for (let i = idx - 1; i >= 0; i--) {
        if (state.messages[i].role === "user") {
          submitQuestion(state.messages[i].content);
          break;
        }
      }
      return;
    }

    const fbBtn = e.target.closest(".fb-btn");
    if (fbBtn && state.activeConversationId && fbBtn.dataset.id) {
      const msgId = fbBtn.dataset.id;
      const desired = fbBtn.dataset.fb;
      const targetMsg = state.messages.find((m) => m.message_id === msgId);
      const nextFeedback = targetMsg && targetMsg.feedback === desired ? null : desired;
      try {
        await apiRequest(
          `/api/conversations/${encodeURIComponent(state.activeConversationId)}/messages/${encodeURIComponent(msgId)}/feedback`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ feedback: nextFeedback }),
          }
        );
        if (targetMsg) targetMsg.feedback = nextFeedback;
        renderMessages(false);
      } catch (err) {
        showBanner(err.message);
      }
    }
  });

  // Upload events
  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });

  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("dragover");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) uploadFile(file);
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) uploadFile(file);
  });

  refreshDocsBtn.addEventListener("click", loadDocuments);
  documentsList.addEventListener("click", (e) => {
    const delBtn = e.target.closest(".delete-doc-btn");
    if (delBtn) deleteDocument(delBtn.dataset.id);
  });

  refreshSettingsBtn.addEventListener("click", loadHealth);
  apiBaseInput.value = apiBase;
  saveApiBaseBtn.addEventListener("click", () => {
    const next = apiBaseInput.value.trim();
    if (!next) return;
    apiBase = next.replace(/\/+$/, "");
    localStorage.setItem(STORAGE_API_KEY, apiBase);
    loadHealth();
    loadConversations();
    loadDocuments();
  });

  // Initial load
  loadHealth();
  loadConversations();
  loadDocuments();
})();
