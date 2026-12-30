# ◎ Second Brain

> **Your browser’s personal, selective, active memory — 100% local AI engine, with optional mobile sync and random Web Push reminders.**

*Version française : [README_fr.md](./README_fr.md) · Technical documentation: [docs/DOCUMENTATION.md](./docs/DOCUMENTATION.md)*

---

## Why Second Brain?

Your browser history records everything — login pages, tabs opened for 2 seconds, dashboards — and forgets the actual content. Bookmarks pile up and are never opened again.

**Second Brain** turns Chrome into a **local knowledge engine** paired with a companion **Mobile PWA**:
- **Filters out noise automatically**: only saves pages you actually read (30s visible, 30% scroll, ≥ 300 words), while skipping intranets, private IPs, webmails, SaaS editors, and search results.
- **Finds by meaning, not just exact words**: hybrid search combining local semantic embeddings (`all-MiniLM-L6-v2`) and PostgreSQL Full-Text Search inside an embedded WASM database (`PGlite` + `pgvector`).
- **Surfaces what you already read**: within ~2 seconds of opening a page, a subtle widget shows related pages from your memory and explains **why** they match (similarity score, shared keywords, closest passage, and local summary).
- **Turns reading into lasting knowledge (*Remember*)**: highlight any sentence → right-click **"Retenir ceci"** (or create a card from a page summary or directly on your phone) to review with SM-2 spaced repetition via **Chrome notifications**, a **dedicated New Tab page**, or **random Web Push notifications on your smartphone**.
- **Visualizes your knowledge**: interactive topic graph (K-means clustering + Cytoscape.js) and activity/storage dashboard.

### Privacy & Strict Local / Cloud Boundary
- **100% local in Chrome (`PGlite` / IndexedDB)**: your browsing history, extracted article text, local summaries, vector embeddings, and knowledge graph **never leave your computer**. The ML model (~23 MB) is downloaded once from HuggingFace and cached locally.
- **100% optional mobile sync (`Supabase` + RLS)**: without signing in, the extension runs completely offline with zero network calls. If you connect an account, **only your Remember cards and reminder schedule** sync to Supabase, strictly isolated per user via PostgreSQL *Row Level Security* (`auth.uid() = user_id`).

---

## Key Features

| Area | What you get |
|---|---|
| **Smart Capture** | Hybrid (default), Auto-filtered, or Manual-only modes · `Alt+Shift+S` shortcut · Popup & right-click capture · Per-site blacklist |
| **Hybrid Search** | Popup quick search + Side Panel explorer · Semantic cosine similarity + PostgreSQL FTS with term highlighting |
| **Contextual Recall** | Read-only suggestions ~2 s after opening a related page · *"Why this link?"* drawer with shared keywords & closest passage |
| **Local Summaries** | Automatic summary on capture (Chrome Built-in `Summarizer` / Gemini Nano when ready, universal MiniLM extractive fallback otherwise) |
| **Remember & Browser Reminders** | Highlight-to-card, summary-to-card, or manual cards · SM-2 spaced repetition · Pseudo-random Chrome notifications · New Tab review |
| **Mobile PWA & Web Push** | Bidirectional Chrome ↔ Mobile card sync · Create & review cards offline/online on your phone · Random Web Push reminders (Android & iOS 16.4+, even with PC off) |
| **Graph & Stats** | Interactive knowledge constellation · Daily activity, top domains, topic clusters, DB size, pin protection, and automatic retention purge |

---

## 📱 3-Minute Setup for Friends & Testers (No Dev Tools Needed)

1. **Install the Chrome Extension (2 clicks, automatic updates)**
   - Open the Chrome Web Store listing: **https://chromewebstore.google.com/detail/second-brain/inedlabanmjagjcnhhbaaeohbhoadnhp** (or visit **https://second-brain-hazel-sigma.vercel.app**).
   - Click **"Add to Chrome"** → **"Add extension"**.
2. **Create your account (optional — only needed for mobile sync)**
   - In Chrome, open **⚙ Settings → Compte & Synchronisation Mobile** (or sign up directly from the mobile app).
   - Enter your email and password → **Créer un compte**, then click the confirmation link sent to your email *(each user gets a private, RLS-isolated account)*.
3. **Install the Mobile PWA**
   - Open the landing page **https://second-brain-hazel-sigma.vercel.app** on your computer to scan the QR Code, or open **https://second-brain-hazel-sigma.vercel.app/app** directly on your phone:
     - **iPhone (iOS 16.4+)**: in Safari, tap **Share** → **"Add to Home Screen"** *(required by iOS to enable Web Push notifications)*, then launch the app from your Home Screen.
     - **Android**: in Chrome, open menu `⋮` → **"Install app"** (or *Add to Home screen*).
4. **Enable Random Push Reminders**
   - Sign in with the same account in the mobile app → **Rappels** tab → tap **"Activer les notifications sur cet appareil"** (and test immediately with **"Tester une notification"**).

---

## Developer Setup

### Prerequisites

- **Node.js** ≥ 18
- **pnpm** ≥ 9 (`corepack enable pnpm` or `npm install -g pnpm`)
- **Chrome** ≥ 114 (Side Panel + Offscreen Document APIs)

### 1. Clone and install workspace dependencies

```bash
git clone https://github.com/cedric20061/second_brain.git
cd second_brain
pnpm install
```

`postinstall` automatically runs `scripts/copy-ort-wasm.mjs` to copy the ONNX Runtime WebAssembly files into `public/wasm/` (MV3 CSP-compliant, zero CDN scripts).

*(Optional — to enable Supabase cloud sync on a custom build, copy `.env.example` to `.env` and `mobile/.env.example` to `mobile/.env` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`).*

### 2. Run in development mode

```bash
# Chrome extension with hot-reload
pnpm dev

# Companion Mobile PWA locally (http://localhost:5173)
pnpm mobile:dev
```

### 3. Build and package

```bash
# Production Chrome extension build (.output/chrome-mv3/)
pnpm build

# Package shareable Chrome extension archive (.output/*-chrome.zip)
pnpm zip

# Production Mobile PWA build (mobile/dist/)
pnpm mobile:build
```

---

## Everyday Usage

- **Quick search & page controls:** click the `◎` extension icon in Chrome’s toolbar to search your memory, force-capture the current page, view its summary, or exclude the site.
- **Force-save any page:** press `Alt+Shift+S` (customizable at `chrome://extensions/shortcuts`) or right-click → **"Mémoriser cette page"**.
- **Create a Remember card:** highlight text on any webpage → right-click → **"Retenir ceci (Remember)"**, click **`+ Carte`** on any summary, or tap **`+ Nouvelle carte`** in the mobile PWA.
- **Review cards:** tap a mobile Web Push notification, open a new Chrome tab (`Ctrl+T`), reply directly to a Chrome reminder notification, or open the Side Panel → **Remember** tab.
- **Configure filters, retention, account & reminder windows:** click `⚙` in the Popup, Side Panel, or New Tab page.

---

## Documentation

For architecture diagrams (Chrome MV3 + Supabase + Web Push PWA), internal pipelines, SQL/RLS schema, file-by-file reference, tunable parameters, and troubleshooting:

- **English:** [docs/DOCUMENTATION.md](./docs/DOCUMENTATION.md)
- **Français :** [docs/DOCUMENTATION_fr.md](./docs/DOCUMENTATION_fr.md)
