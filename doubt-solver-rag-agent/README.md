# SkillPath AI — Doubt Solver RAG Agent (Module 2)

An isolated, reproducible Retrieval-Augmented Generation (RAG) module for **SkillPath AI**. It enables students to upload study materials (PDF, TXT, Markdown), generates dense local embeddings (`sentence-transformers/all-MiniLM-L6-v2`), indexes chunks in persistent **ChromaDB**, persists document/conversation/doubt metadata in **MongoDB**, and serves grounded step-by-step explanations with deterministic page/chunk citations through a **FastAPI** backend and a pure **HTML5 / CSS3 / Vanilla JS** dark-themed frontend.

---

## Module Architecture

```text
doubt-solver-rag-agent/
├── backend/
│   ├── .venv/                   # Local Python virtual environment (gitignored)
│   ├── app/
│   │   ├── api/routes.py        # FastAPI REST endpoints (/api/*)
│   │   ├── db/mongo.py          # MongoDB repositories & indexes
│   │   ├── services/
│   │   │   ├── chunker.py       # Sentence-aware token chunking (500 / 100 overlap)
│   │   │   ├── citations.py     # Deterministic source citation builder
│   │   │   ├── document_processor.py  # Page-aware PDF, TXT, MD extraction
│   │   │   ├── embeddings.py    # Local SentenceTransformers singleton service
│   │   │   ├── rag_service.py   # End-to-end RAG orchestration
│   │   │   ├── retriever.py     # Cosine retrieval & 0.65 threshold filtering
│   │   │   ├── vector_store.py  # Persistent ChromaDB collection
│   │   │   └── llm/             # Modular Gemini, Groq, and Offline Mock adapters
│   │   ├── config.py            # Validated Pydantic Settings
│   │   ├── main.py              # FastAPI app & lifespan
│   │   └── schemas.py           # Pydantic request/response models
│   ├── tests/                   # Automated pytest suite (no API keys required)
│   ├── .env                     # Local secrets & config (gitignored)
│   ├── .env.example             # Shared environment template
│   ├── .gitignore
│   └── requirements.txt         # Pinned Python dependencies
├── frontend/
│   ├── index.html
│   ├── css/style.css
│   └── js/app.js
└── README.md
```

---

## Prerequisites

- **Python 3.11+** (tested with Python 3.13)
- **MongoDB** (optional for quick mock/dev evaluation — see MongoDB section below)
- **No Node.js required** for either backend or frontend

---

## Quick Setup Guide (Fresh Clone)

Because `.venv/` and `.env` are excluded from Git for team safety, follow the steps for your OS below.

### Windows (PowerShell)

```powershell
cd E:\Proj\SkillPath-AI\doubt-solver-rag-agent\backend

python -m venv .venv

.\.venv\Scripts\Activate.ps1

python -m pip install --upgrade pip

pip install -r requirements.txt

Copy-Item .env.example .env
```

> **Command Prompt (`cmd.exe`) activation:** `.venv\Scripts\activate.bat`

### macOS / Linux

```bash
cd doubt-solver-rag-agent/backend

python3 -m venv .venv

source .venv/bin/activate

python -m pip install --upgrade pip

pip install -r requirements.txt

cp .env.example .env
```

---

## Configuring API Keys & `.env`

Open `doubt-solver-rag-agent/backend/.env` in your editor:

### Option A: Google Gemini (Primary Provider)
1. Generate a key at [Google AI Studio](https://aistudio.google.com/).
2. Update `.env`:
   ```env
   LLM_PROVIDER=gemini
   GEMINI_API_KEY=your_actual_gemini_api_key
   GEMINI_MODEL=gemini-2.5-flash
   ```

### Option B: Groq (Alternative Provider)
1. Generate a key at [Groq Console](https://console.groq.com/).
2. Update `.env`:
   ```env
   LLM_PROVIDER=groq
   GROQ_API_KEY=your_actual_groq_api_key
   GROQ_MODEL=llama-3.3-70b-versatile
   ```

### Option C: Offline Mock Mode (No API Key Needed)
```env
LLM_PROVIDER=mock
```
Mock mode runs the complete RAG pipeline (PDF/TXT/MD extraction, chunking, `all-MiniLM-L6-v2` embeddings, ChromaDB vector search, threshold filtering, citations, and persistence) and returns clearly labeled offline responses.

> **Security Note:** Never commit `.env` or paste API keys into source files or frontend code. `.env` is ignored by `backend/.gitignore`.

---

## MongoDB Setup

- **Local MongoDB:** Start your local MongoDB server on port `27017` and keep the default in `.env`:
  ```env
  MONGODB_URI=mongodb://localhost:27017
  MONGODB_DB_NAME=skillpath_doubt_solver
  ```
- **MongoDB Atlas (Cloud):** Replace `MONGODB_URI` in `.env` with your Atlas connection string:
  ```env
  MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
  MONGODB_DB_NAME=skillpath_doubt_solver
  ```
- **Offline Fallback:** If local MongoDB is not running during evaluation, the backend logs a warning and automatically falls back to an in-memory `mongomock` store (controlled by `ALLOW_IN_MEMORY_DB_FALLBACK=true`) so the prototype stays runnable. Check `/api/health` or the UI **Settings** panel to verify live `mongodb_status`.

---

## Running the Application

### 1. Start the FastAPI Backend (inside `.venv`)

Windows (PowerShell):
```powershell
cd E:\Proj\SkillPath-AI\doubt-solver-rag-agent\backend
.\.venv\Scripts\Activate.ps1
python -m uvicorn app.main:app --reload
```

macOS / Linux:
```bash
cd doubt-solver-rag-agent/backend
source .venv/bin/activate
python -m uvicorn app.main:app --reload
```

The API will listen on `http://127.0.0.1:8000` (interactive Swagger docs at `http://127.0.0.1:8000/docs`).

> **Note:** On the first run with live embeddings, `sentence-transformers/all-MiniLM-L6-v2` (~90 MB) will be downloaded once and cached locally by Hugging Face.

### 2. Start the Frontend (No Node.js Required)

Open a second terminal and serve `frontend/` using Python's built-in HTTP server:

```powershell
cd E:\Proj\SkillPath-AI\doubt-solver-rag-agent\frontend
python -m http.server 5500
```

Then open `http://127.0.0.1:5500` in your browser.

---

## Running Automated Tests

All tests run inside the backend virtual environment and do **not** require real API keys or a running MongoDB daemon:

Windows (PowerShell):
```powershell
cd E:\Proj\SkillPath-AI\doubt-solver-rag-agent\backend
.\.venv\Scripts\Activate.ps1
pytest
```

macOS / Linux:
```bash
cd doubt-solver-rag-agent/backend
source .venv/bin/activate
pytest
```

---

## Implemented API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/doubts/ask` | Embed question, retrieve top-K chunks, apply threshold, generate grounded answer + citations |
| `POST` | `/api/rag/ingest` | Upload & ingest `.pdf`, `.txt`, or `.md` document into ChromaDB + MongoDB |
| `GET` | `/api/rag/documents` | List indexed documents and processing status |
| `DELETE` | `/api/rag/documents/{document_id}` | Remove document metadata and delete all ChromaDB chunks |
| `GET` | `/api/doubts/history/{topic_id}` | Fetch saved doubt history for a topic (or `all`) |
| `GET` | `/api/conversations` | List saved conversations |
| `POST` | `/api/conversations` | Create a new conversation |
| `GET` | `/api/conversations/{conversation_id}` | Retrieve full conversation history |
| `DELETE` | `/api/conversations/{conversation_id}` | Delete a conversation and its doubts |
| `PATCH` | `/api/conversations/{conversation_id}/messages/{message_id}/feedback` | Record helpful / not helpful feedback |
| `GET` | `/api/health` | Inspect backend, LLM provider, embedding, ChromaDB, and MongoDB status |
| `GET` | `/api/settings` | Return safe non-secret pipeline configuration |
