# ◎ Second Brain

> **Your browser’s personal, selective, active memory — 100% local, zero cloud APIs, zero cost.**

*Version française : [README_fr.md](./README_fr.md) · Technical documentation: [docs/DOCUMENTATION.md](./docs/DOCUMENTATION.md)*

---

## Why Second Brain?

Your browser history records everything — login pages, tabs opened for 2 seconds, dashboards — and forgets the actual content. Bookmarks pile up and are never opened again.

**Second Brain** turns Chrome into a **local knowledge engine** that:
- **Filters out noise automatically**: only saves pages you actually read (30s visible, 30% scroll, ≥ 300 words), while skipping intranets, private IPs, webmails, SaaS editors, and search results.
- **Finds by meaning, not just exact words**: hybrid search combining local semantic embeddings (`all-MiniLM-L6-v2`) and PostgreSQL Full-Text Search inside an embedded WASM database (`PGlite` + `pgvector`).
- **Surfaces what you already read**: within ~2 seconds of opening a page, a subtle widget shows related pages from your memory and explains **why** they match (similarity score, shared keywords, closest passage, and local summary).
- **Turns reading into lasting knowledge (*Remember*)**: highlight any sentence → right-click **"Retenir ceci"** (or convert a page summary) to create spaced-repetition cards (SM-2) surfaced via **Chrome notifications** (with one-click *"I knew it" / "I forgot"* buttons) and a **dedicated New Tab page**.
- **Visualizes your knowledge**: interactive topic graph (K-means clustering + Cytoscape.js) and activity/storage dashboard.

**Privacy first:** No OpenAI, Gemini cloud, or external server. The ML model (~23 MB) is downloaded once from HuggingFace and cached in Chrome; all pages, embeddings, summaries, and cards stay in your browser’s IndexedDB.

---

## Key Features

| Area | What you get |
|---|---|
| **Smart Capture** | Auto-filtered, Hybrid (default), or Manual-only modes · `Alt+Shift+S` shortcut · Popup & right-click capture · Per-site blacklist |
| **Hybrid Search** | Popup quick search + Side Panel explorer · Semantic cosine similarity + PostgreSQL FTS with term highlighting |
| **Contextual Recall** | Read-only suggestions ~2 s after opening a related page · *"Why this link?"* drawer with shared keywords & closest passage |
| **Local Summaries** | Automatic summary on capture (Chrome Built-in `Summarizer` / Gemini Nano when ready, universal MiniLM extractive fallback otherwise) |
| **Remember & Reminders** | Highlight-to-card, summary-to-card, or manual cards · SM-2 spaced repetition · Pseudo-random Chrome notifications in your time windows · New Tab card & dual Web/Memory search |
| **Graph & Stats** | Interactive knowledge constellation · Daily activity, top domains, topic clusters, DB size, pin protection, and automatic retention purge |

---

## Prerequisites

- **Node.js** ≥ 18
- **pnpm** ≥ 9 (`corepack enable pnpm` or `npm install -g pnpm`)
- **Chrome** ≥ 114 (Side Panel + Offscreen Document APIs)

---

## Installation & Quick Start

### 1. Clone and install dependencies

```bash
git clone <repo-url>
cd second-brain
pnpm install
```

`postinstall` automatically runs `scripts/copy-ort-wasm.mjs` to copy the ONNX Runtime WebAssembly files into `public/wasm/` so everything complies with Chrome Manifest V3 CSP (no CDN scripts).

### 2. Run in development mode (hot-reload)

```bash
pnpm dev
```

WXT opens a Chrome window with Second Brain loaded and hot-reload enabled.

> **First launch:** the `Xenova/all-MiniLM-L6-v2` model (~23 MB, quantized `q8`) is downloaded once from HuggingFace and cached in the browser. All subsequent runs work offline.

### 3. Build and load manually in Chrome

```bash
pnpm build
```

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **"Load unpacked"** and select `.output/chrome-mv3/`

After rebuilding (`pnpm build`), click the reload icon `⟳` on the extension card in `chrome://extensions`.

### 4. Package and share with testers (`.zip`)

```bash
pnpm zip
# Output: .output/second-brain-<version>-chrome.zip
```

**Tester instructions (no Node.js or pnpm required):**
1. Unzip the archive into a permanent folder (do not move or delete it afterward).
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **"Load unpacked"** and select the unzipped folder containing `manifest.json`.

---

## Everyday Usage

- **Quick search & page controls:** click the `◎` extension icon in Chrome’s toolbar to search your memory, force-capture the current page, view its summary, or exclude the site.
- **Force-save any page:** press `Alt+Shift+S` (customizable at `chrome://extensions/shortcuts`) or right-click → **"Mémoriser cette page"**.
- **Create a Remember card:** highlight text on any page → right-click → **"Retenir ceci (Remember)"**, or click **`+ Carte`** on any page summary.
- **Review cards:** open a new tab (`Ctrl+T`), reply directly to a Chrome reminder notification, or open the Side Panel → **Remember** tab.
- **Configure filters, retention & reminder hours:** click `⚙` in the Popup, Side Panel, or New Tab page.

---

## Documentation

For architecture diagrams, internal pipelines (Capture, Suggestions, Summarization, Search, Graph, Remember/Reminders), file-by-file reference, tunable parameters, and troubleshooting:

- **English:** [docs/DOCUMENTATION.md](./docs/DOCUMENTATION.md)
- **Français :** [docs/DOCUMENTATION_fr.md](./docs/DOCUMENTATION_fr.md)
