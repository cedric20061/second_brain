# ◎ Second Brain — Technical Documentation (v3.2)

*Version française : [DOCUMENTATION_fr.md](./DOCUMENTATION_fr.md) · Back to [README.md](../README.md)*

---

## Table of Contents

1. [Tech Stack](#1-tech-stack)
2. [File Structure](#2-file-structure)
3. [MV3 Architecture & Context Communication](#3-mv3-architecture--context-communication)
4. [Pipelines in Detail](#4-pipelines-in-detail)
   - [4.1 Smart Capture & Deduplication](#41-smart-capture--deduplication)
   - [4.2 Real-Time Contextual Suggestions](#42-real-time-contextual-suggestions)
   - [4.3 Local Summarization](#43-local-summarization)
   - [4.4 Hybrid Search](#44-hybrid-search)
   - [4.5 Knowledge Graph & Clustering](#45-knowledge-graph--clustering)
   - [4.6 Remember Cards & Browser Reminders](#46-remember-cards--browser-reminders)
   - [4.7 Supabase Cloud Sync & Mobile PWA](#47-supabase-cloud-sync--mobile-pwa)
5. [Database Schema & Migrations](#5-database-schema--migrations)
6. [Role of Each File](#6-role-of-each-file)
7. [Messaging Contract](#7-messaging-contract)
8. [Key Tunable Parameters](#8-key-tunable-parameters)
9. [Testing & Debugging](#9-testing--debugging)
10. [Common Troubleshooting](#10-common-troubleshooting)

---

## 1. Tech Stack

| Role | Technology |
|---|---|
| Extension framework & bundler | **WXT** (`0.20`) + **Vite** |
| Language & UI | **TypeScript**, **React 19** |
| Embedded database | **PGlite** (PostgreSQL in WASM, persisted in IndexedDB) + **pgvector** |
| Vector search | **HNSW** cosine index (`vector(384)`) |
| Text search | PostgreSQL **Full-Text Search** (`tsvector` + `GIN` index + trigger) |
| Local embeddings | **Transformers.js** (`@huggingface/transformers`) + local **ONNX Runtime WASM** |
| HuggingFace model | `Xenova/all-MiniLM-L6-v2` quantized `q8` (384d, ~23 MB) |
| Local summaries | Chrome Built-in **Summarizer API** (Gemini Nano, progressive) + **MiniLM MMR extractive** fallback |
| Content extraction | **Mozilla Readability** (`isProbablyReaderable` + `Readability`) + **DOMPurify** |
| Clustering & Graph | **ml-kmeans** (k-means++), **graphology**, **Cytoscape.js** |
| Charts | **Recharts** |
| Spaced repetition | Custom **SM-2** scheduler (`core/remember/sm2.ts` & `mobile/src/lib/sm2.ts`) |
| Optional cloud sync & Push | **Supabase** (Auth, PostgreSQL + **RLS**, **Vault**, `pg_cron` + `pg_net`, Deno **Edge Functions**) |
| Web Push encryption | Pure Web Crypto **RFC 8291** (`aes128gcm` ECDH P-256) + **RFC 8292** (VAPID `ES256`) |
| Companion mobile app | **React 19 + TypeScript + Vite PWA** (`mobile/`), offline + Web Push Service Worker, hosted on **Vercel** |

---

## 2. File Structure

```text
second-brain/
├── wxt.config.ts                     # WXT config: manifest v3.0.0, permissions, commands, WASM CSP
├── package.json                      # Scripts (auto-copies ONNX WASM before dev/build/zip)
├── scripts/
│   └── copy-ort-wasm.mjs             # Copies onnxruntime-web .mjs & .wasm into public/wasm/
│
├── entrypoints/                      # Chrome MV3 entry points (managed by WXT)
│   ├── background.ts                 # Lightweight MV3 Service Worker: router, menus, alarms, notifications
│   ├── content.ts                    # Injected into web pages: engagement, suggestions, Shadow DOM widgets
│   ├── offscreen/
│   │   ├── index.html
│   │   └── main.ts                   # Persistent Offscreen Document hosting PGlite + Transformers.js
│   ├── popup/
│   │   └── Popup.tsx                 # Quick search + current-page actions (capture, summary, blacklist)
│   ├── sidepanel/
│   │   └── SidePanel.tsx             # 5-tab explorer: Search, Recent, Remember, Graph, Stats
│   ├── newtab/
│   │   ├── index.html                # Registered as chrome_url_overrides.newtab by WXT
│   │   └── NewTab.tsx                # Clock, dual Web/Memory search, due Remember card review
│   └── options/
│       └── Options.tsx               # Capture modes, thresholds, blacklist, retention, reminders, summarizer info
│
├── core/                             # Pure business logic — zero chrome.* or DB dependencies
│   ├── types.ts                      # Shared types (ExtractedPage, StoredPage, SearchResult)
│   ├── settings.ts                   # CaptureSettings & domain pattern normalization
│   ├── extraction/
│   │   ├── extractContent.ts         # Structured prose extraction (Readability) + lightweight page preview
│   │   ├── urlFilter.ts              # User blacklist + system exclusions (intranets, auth, SaaS, SERPs)
│   │   ├── urlNormalizer.ts          # Canonical URL resolution, tracking param stripping, SHA-256 hash
│   │   └── sanitize.ts               # DOMPurify HTML sanitizer
│   ├── indexing/
│   │   ├── embeddings.ts             # Lazy-loaded Transformers.js singleton + local WASM config + buildEmbeddingText
│   │   ├── keywords.ts               # TF keyword extraction with FR/EN stopword filtering
│   │   ├── summarize.ts              # Chrome Summarizer (Gemini Nano) + MiniLM centroid/title MMR fallback
│   │   └── indexPage.ts              # Orchestrator: keywords → embedding → summary
│   ├── search/
│   │   ├── keywordSearch.ts          # PostgreSQL FTS query (websearch_to_tsquery + ts_rank_cd)
│   │   ├── vectorSearch.ts           # pgvector cosine similarity search
│   │   └── hybridSearch.ts           # Parallel score fusion (0.6 vector + 0.4 normalized FTS)
│   ├── graph/
│   │   ├── clustering.ts             # K-means++ clustering on embeddings
│   │   └── buildGraph.ts             # In-memory pairwise similarity + graphology → Cytoscape serialization
│   └── remember/
│       ├── sm2.ts                    # Spaced-repetition algorithm (forgot / good / easy)
│       └── scheduler.ts              # Pseudo-random reminder time computation within allowed windows
│
├── storage/                          # Persistence layer (only layer touching PGlite or browser.storage)
│   ├── db.ts                         # PGlite singleton (idb://second-brain-db) + idempotent migration runner
│   ├── pagesRepository.ts            # Pages CRUD, truncation (8k chars), touch, pin toggle, retention purge
│   ├── embeddingsRepository.ts       # Vectors CRUD, HNSW similarity query, hasAnyEmbeddings check
│   ├── graphRepository.ts            # Graph embedding reads + batch cluster_id updates
│   ├── statsRepository.ts            # Dashboard aggregates + DB/storage usage
│   ├── cardsRepository.ts            # Remember cards CRUD, due queries, SM-2 review updates
│   ├── settingsStorage.ts            # browser.storage.sync wrapper + change listener
│   ├── reminderStateStorage.ts       # browser.storage.local daily quota + notification→card bindings
│   ├── supabaseSync.ts               # Supabase REST Auth + bidirectional incremental sync (Push/Pull LWW)
│   └── migrations/
│       ├── 001_init.sql              # pages + page_embeddings + HNSW index
│       ├── 002_add_keywords.sql      # keywords JSONB column
│       ├── 003_add_fts.sql           # tsvector column + GIN index + trigger
│       ├── 004_add_clusters.sql      # cluster_id column
│       ├── 005_add_retention_and_dedup.sql # last_accessed_at, pinned, content_hash
│       ├── 006_add_summary.sql       # summary TEXT column
│       ├── 007_add_cards.sql         # cards table (SM-2 fields + ON DELETE SET NULL FK)
│       └── 008_add_card_sync.sql     # sync_id, updated_at, dirty, deleted_at columns on cards
│
├── supabase/                         # Optional cloud backend (Remember cards & Push only)
│   ├── migrations/
│   │   └── 20261223215500_init_remember_cloud.sql # Cloud tables, RLS policies, Vault + pg_cron jobs
│   └── functions/
│       └── send-reminders/
│           ├── index.ts              # Edge Function: timezone/window random draw + one-click test push
│           └── webpush.ts            # Pure Web Crypto RFC 8291 (aes128gcm) + VAPID ES256 implementation
│
├── mobile/                           # Standalone companion Mobile PWA (pnpm workspace package)
│   ├── index.html
│   ├── vite.config.ts
│   ├── public/
│   │   ├── manifest.webmanifest      # Standalone PWA manifest + Android Web Share Target
│   │   ├── sw.js                     # Service Worker: offline app-shell cache + Web Push handler
│   │   └── icons/                    # 180×180 (Apple), 192×192, and 512×512 app icons
│   └── src/
│       ├── App.tsx                   # Auth + 3 mobile tabs: Review, Cards, Reminders
│       ├── styles.css                # Mobile-first dark design system (iOS safe-area support)
│       └── lib/                      # sm2.ts, api.ts, push.ts, useRememberStore.ts
│
├── messaging/
│   └── messageTypes.ts               # Single typed contract for all runtime & tab messages
│
├── ui/
│   ├── styles/                       # tokens.css (GitHub Dark + violet accent), clusterColors.ts
│   ├── hooks/                        # useSearch, useRecent, useStats, useCards
│   └── components/                   # SearchBar, ResultCard, EmptyState, RecentList, RememberView, Dashboard, GraphView
│
└── public/
    ├── icon/                         # Extension icons
    └── wasm/                         # Generated by copy-ort-wasm.mjs (gitignored)
```

---

## 3. MV3 Architecture & Context Communication

To keep the Manifest V3 Service Worker tiny (~15 kB) and avoid reloading PGlite and Transformers.js on every wake-up, heavy workloads live in a dedicated **Offscreen Document** (`entrypoints/offscreen/main.ts`).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                              CHROME BROWSER                              │
│                                                                          │
│  ┌────────────────┐      ┌────────────────────────────────────────────┐  │
│  │ Content Script │      │   Background Service Worker (~15 kB)       │  │
│  │  • Engagement  │─────▶│   • Message router                         │  │
│  │  • Suggestions │◀─────│   • Context menus & Alt+Shift+S command    │  │
│  │  • Shadow DOM  │      │   • chrome.alarms (retention + reminders)  │  │
│  └────────────────┘      │   • chrome.notifications (SM-2 actions)    │  │
│                          └─────────────────────▲──────────────────────┘  │
│  ┌────────────────┐                            │ target: 'offscreen'     │
│  │ Popup /        │                            ▼                         │
│  │ SidePanel /    │─────▶ ┌───────────────────────────────────────────┐  │
│  │ NewTab /       │       │       Offscreen Document (persistent)     │  │
│  │ Options        │       │  • core/ (indexing, search, graph, SM-2)  │  │
│  └────────────────┘       │  • storage/ → PGlite + pgvector (IDB)     │  │
│                           │  • Transformers.js + local ONNX WASM      │  │
│                           └───────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

### Communication Rules
- **UI / Content → Background**: `browser.runtime.sendMessage` using `ExtensionMessage` ([messaging/messageTypes.ts](../messaging/messageTypes.ts)).
- **Background → Offscreen**: `forwardToOffscreen()` ensures `offscreen.html` exists (`chrome.offscreen.createDocument`, reason `WORKERS`) and forwards messages tagged with `target: 'offscreen'`.
- **Background → Content**: `browser.tabs.sendMessage(tabId, TabMessage)` for `SHOW_SUGGESTIONS`, `FORCE_CAPTURE`, and `SHOW_TOAST`.
- **Separation of concerns**: `core/` never imports `chrome.*` or PGlite; `storage/` is the only layer touching IndexedDB / `browser.storage`.

---

## 4. Pipelines in Detail

### 4.1 Smart Capture & Deduplication

1. **Engagement tracking** (`entrypoints/content.ts`):
   - Counts visible foreground seconds (`document.visibilityState === 'visible'`) and maximum scroll depth (short single-screen pages count as 100%).
   - Handles SPA route changes (`location.href !== currentUrl`) by resetting counters and removing stale widgets.
2. **Pre-filtering** (`core/extraction/urlFilter.ts` & `extractContent.ts`):
   - Checks capture mode (`hybrid` / `auto` / `manual`), user blacklist (supports `*.domain.tld`), and system exclusions (private IPs, `localhost`, `*.local`, `*.intra`, non-standard ports, auth paths, webmails/chat, SaaS editors, SERPs).
   - Verifies `isProbablyReaderable(doc)`, minimum word count (default `300`), and link-to-text ratio (`≤ 0.5`).
   - Extracts paragraph-structured prose from Readability HTML (stripping `nav`, `button`, `svg`, `figcaption`, and multi-line `<pre>` code blocks unless the page is code-only).
   - Manual triggers (`Alt+Shift+S`, popup button, context menu) pass `force: true` to bypass quality/engagement gates and force re-indexing.
3. **Deduplication & Retention** (`entrypoints/offscreen/main.ts` & `storage/pagesRepository.ts`):
   - Normalizes URL using same-origin `<link rel="canonical">`, strips `#hash` and tracking params (`utm_*`, `fbclid`, `gclid`, etc.), and computes a SHA-256 `content_hash`.
   - On auto-capture, skips re-embedding if the exact URL or mirror content hash already exists (just updates `last_accessed_at`).
   - Truncates stored `text_content` to `8000` characters.
   - Daily `chrome.alarms` job purges unpinned pages untouched for more than `retentionDays` (default 90 days; 0 disables).

### 4.2 Real-Time Contextual Suggestions

Decoupled from capture so recommendations appear quickly even on pages that will never be captured:
1. After **2 seconds** of visible time on any non-skipped page, `content.ts` builds a lightweight `PagePreview` (`extractPagePreview`: normalized URL, title, meta description, and up to ~1800 chars of main/body text).
2. Sends `FIND_SUGGESTIONS` (strictly read-only — never writes to PGlite).
3. `offscreen/main.ts` checks `hasAnyEmbeddings()` first (avoids loading MiniLM when memory is empty), embeds `buildEmbeddingText(title, text)`, and queries the top 10 similar pages via `pgvector`.
4. Matches a candidate (excluding the current normalized URL) if:
   - Cosine similarity `≥ 0.55`, **or**
   - Cosine similarity `≥ 0.48` with at least 1 shared non-stopword title term, **or**
   - Cosine similarity `≥ 0.45` with at least 2 shared keywords.
5. Enriches top 3 results with shared keyword chips, similarity percentage, and the single closest sentence (`findClosestSentence`), rendered in an isolated closed Shadow DOM widget (`#sb-widget-host`) with hover/expand auto-pause.

### 4.3 Local Summarization

Executed once at capture time in `core/indexing/summarize.ts`:
1. **Progressive enhancement (Chrome Built-in AI)**: checks `Summarizer.availability()` with explicit `outputLanguage` (`de`, `en`, `es`, `fr`, `ja` derived from `page.lang`). If ready and executable, generates a short plain-text `tldr` with `sharedContext`. If Chrome reports no execution config, disables it for the session to avoid console spam.
2. **Universal fallback (MiniLM extractive MMR)**:
   - Splits structured paragraphs into clean prose sentences (respecting paragraph breaks, abbreviations, and filtering out headings/code/URLs).
   - Uniformly samples up to **32 candidate sentences across the entire document** (always keeping the first 4 intro sentences).
   - Embeds all candidates + the page title in one batch, computes the normalized **document centroid** blended with the **title vector** (`0.65` centroid + `0.35` title), applies a slight lead position bonus, and selects **3 diverse sentences via MMR** (`lambda = 0.72`), returned in reading order.

### 4.4 Hybrid Search

In `core/search/hybridSearch.ts`:
- Runs `vectorSearch` (`generateEmbedding(query)` → HNSW cosine similarity `> 0.25`) and `keywordSearch` (`websearch_to_tsquery('simple', query)` + `ts_rank_cd`, batch-normalized) in parallel.
- Merges by `page.id`: `score = 0.6 × vectorScore + 0.4 × normalizedKeywordScore`.

### 4.5 Knowledge Graph & Clustering

Triggered on demand from the Side Panel **Graph** tab (cached 10 minutes in memory):
1. `core/graph/clustering.ts` loads the most recent embeddings (up to 300), runs `ml-kmeans` (`kmeans++`, `k = clamp(round(√(n/2)), 3, 15)`), and batch-updates `cluster_id` via PostgreSQL `unnest`.
2. `core/graph/buildGraph.ts` computes pairwise dot products (= cosine similarity on normalized vectors), keeps edges `> 0.65` (top 5 neighbors per node), builds a `graphology` graph, and serializes it for `Cytoscape.js` (`cose` layout).

### 4.6 Remember Cards & Browser Reminders

1. **Creation**: right-click highlighted text (*"Retenir ceci"*), click `+ Carte` on any summary (Popup or `ResultCard`), or create manually in the **Remember** tab. Cards link to `pages(id)` with `ON DELETE SET NULL` so cards survive page retention purges.
2. **SM-2 Spaced Repetition** (`core/remember/sm2.ts`):
   - `forgot` → `reps = 0`, `interval = 0.5 day` (12 h), `ease = max(1.3, ease - 0.2)`
   - `good` → `1d → 6d → round(interval × ease)`
   - `easy` → `3d → 8d → round(interval × ease × 1.3)`, `ease += 0.15`
3. **Browser Reminders** (`core/remember/scheduler.ts` + `entrypoints/background.ts`):
   - `computeNextReminderTime()` schedules a single `chrome.alarms` event at a pseudo-random timestamp within the user’s allowed time windows (default `09:00–12:00` and `14:00–19:00`), respecting `maxPerDay` (default `3`) and `minGapMinutes` (default `45`).
   - When triggered, queries `GET_DUE_CARD` (avoiding repeating the last shown card) and creates a `chrome.notifications` alert with **✓ Je savais** and **↺ J’avais oublié** buttons wired directly to `REVIEW_CARD`.
   - `entrypoints/newtab/NewTab.tsx` surfaces a due card on every new tab (toggleable in Options) alongside a clock and a dual **Web / Second Brain** search bar.

### 4.7 Supabase Cloud Sync & Mobile PWA

Designed so users can add/review cards on their phone and receive random reminders throughout the day (even with their computer turned off) while keeping browsing history 100% local:

```text
┌───────────────────────────┐        HTTPS / PostgREST + RLS         ┌──────────────────────────────┐
│  Chrome Extension (MV3)   │◀──────────────────────────────────────▶│      Supabase (Free Tier)    │
│  • Pages/vectors: LOCAL   │     Only cards & reminder_settings     │  • Auth (Email + JWT)        │
│  • Cards: PGlite ↔ Sync   │                                        │  • PostgreSQL + strict RLS   │
└───────────────────────────┘                                        │  • Vault (VAPID & cron key)  │
                                                                     │  • pg_cron (*/15 * * * *)    │
┌───────────────────────────┐        HTTPS / PostgREST + Web Push    │  • Edge Fn `send-reminders`  │
│   Mobile PWA (Vercel)     │◀──────────────────────────────────────▶└──────────────┬───────────────┘
│  • Card creation & SM-2   │                                                       │ Web Push RFC 8291
│  • Offline local cache    │◀──────────────────────────────────────────────────────┘ (FCM / Apple APNs)
└───────────────────────────┘
```

1. **Strict privacy boundary**: local `pages` and `page_embeddings` never touch the network. Only `cards`, `reminder_settings`, and `push_subscriptions` exist in Supabase, isolated per user via `ENABLE ROW LEVEL SECURITY` (`(select auth.uid()) = user_id`).
2. **Bidirectional incremental sync** (`storage/supabaseSync.ts` & `mobile/src/lib/useRememberStore.ts`):
   - Every card carries a universal UUID `sync_id`, an `updated_at` cursor, a local `dirty` flag, and a soft-delete tombstone (`deleted_at` in PGlite / `deleted` in Supabase).
   - **Push**: batch `UPSERT` (`on_conflict=sync_id`) of all `dirty = TRUE` rows, followed by physical local cleanup of confirmed tombstones.
   - **Pull**: incremental fetch (`updated_at > lastSyncedAt`) with **Last-Write-Wins** conflict resolution (`remote.updated_at >= local.updated_at`).
   - Because Chrome MV3 `offscreen.html` only exposes `chrome.runtime` (not `chrome.storage`), Auth sessions and `lastSyncedAt` persist in the extension origin’s `localStorage`, while `browser.storage.sync` reminder settings are retrieved via `GET_REMINDER_SETTINGS_INTERNAL`.
3. **Server-side random Web Push engine** (`supabase/functions/send-reminders/`):
   - Invoked every 15 minutes via `pg_cron` + `pg_net` (`private.invoke_send_reminders()` reads `project_url` and `cron_secret` from **Supabase Vault**).
   - Evaluates each subscribed user’s local hour (`timezone`), resets `sent_today` on local midnight, enforces `windows`, `max_per_day`, and `min_gap_minutes`, and performs a **proportional random draw** across remaining window minutes so reminders spread naturally across the day.
   - Encrypts the due card payload using pure Web Crypto **RFC 8291 (`aes128gcm`)** signed with **VAPID ES256**, and automatically deletes stale `404`/`410` push endpoints.
4. **Mobile PWA** (`mobile/`, deployed at `https://second-brain-hazel-sigma.vercel.app`):
   - Automatically consumes Supabase email confirmation redirects (`#access_token=...`) via `consumeAuthHashFromUrl()`.
   - Dynamically fetches the public VAPID key from `public.push_public_config`, guides iOS users through *Add to Home Screen* when needed, and deep-links notifications straight to `/?card=<syncId>`.

---

## 5. Database Schema & Migrations

All SQL files in `storage/migrations/` are idempotent (`IF NOT EXISTS`) and run sequentially on PGlite initialization:

| Migration | Purpose |
|---|---|
| `001_init.sql` | `vector` extension, `pages` table, `page_embeddings(page_id, vector(384))`, HNSW index |
| `002_add_keywords.sql` | `keywords JSONB` on `pages` |
| `003_add_fts.sql` | `search_vector tsvector` + GIN index + insert/update trigger |
| `004_add_clusters.sql` | `cluster_id INTEGER` on `pages` |
| `005_add_retention_and_dedup.sql` | `last_accessed_at`, `pinned`, `content_hash` + indexes |
| `006_add_summary.sql` | `summary TEXT` on `pages` |
| `007_add_cards.sql` | `cards` table (`content`, `note`, `source`, `due_at`, `interval`, `ease`, `reps`, optional `page_id`) |
| `008_add_card_sync.sql` | Sync columns on `cards` (`sync_id` unique UUID, `updated_at`, `dirty`, `deleted_at`) |

On Supabase (`supabase/migrations/20261223215500_init_remember_cloud.sql`), 4 RLS-protected public tables power cloud sync and push: `public.cards`, `public.reminder_settings`, `public.push_subscriptions`, and `public.push_public_config` (read-only public VAPID key).

---

## 6. Role of Each File

- **ONNX Runtime local packaging**: `scripts/copy-ort-wasm.mjs` resolves `onnxruntime-web` relative to `@huggingface/transformers` (pnpm-safe) and copies `ort-wasm-simd-threaded.asyncify.mjs` + `.wasm` to `public/wasm/`. `core/indexing/embeddings.ts` sets `env.useWasmCache = false` (no MV3-forbidden `blob:` URLs) and points `env.backends.onnx.wasm.wasmPaths` to `browser.runtime.getURL('wasm/')`.
- **Settings sync**: `storage/settingsStorage.ts` stores capture rules, blacklist, retention, and reminder windows in `browser.storage.sync` and notifies listeners (`content.ts`, `background.ts`, `NewTab.tsx`) live on changes.

---

## 7. Messaging Contract

All message types are centralized in `messaging/messageTypes.ts`:

- **Capture & Suggestions**: `CAPTURE_PAGE` (optional `force`), `FIND_SUGGESTIONS`, `MANUAL_CAPTURE_TAB`, `CHECK_PAGE_STATUS`
- **Search & Library**: `SEARCH`, `GET_RECENT`, `DELETE_PAGE`, `TOUCH_PAGE`, `TOGGLE_PIN`, `PURGE_OLD_PAGES`
- **Graph & Stats**: `BUILD_GRAPH`, `GET_STATS`
- **Remember & Reminders**: `CREATE_CARD`, `GET_CARDS`, `GET_DUE_CARD`, `UPDATE_CARD`, `REVIEW_CARD`, `DELETE_CARD`, `GET_REMINDER_STATUS`, `TRIGGER_TEST_REMINDER`
- **Cloud Auth & Sync**: `AUTH_GET_STATUS`, `AUTH_SIGN_IN`, `AUTH_SIGN_UP`, `AUTH_SIGN_OUT`, `SYNC_NOW`, `PUSH_REMINDER_SETTINGS`, `GET_REMINDER_SETTINGS_INTERNAL`
- **Tab pushes (Background → Content)**: `SHOW_SUGGESTIONS`, `FORCE_CAPTURE`, `SHOW_TOAST`

---

## 8. Key Tunable Parameters

| Parameter | File | Default |
|---|---|---|
| Capture thresholds (time / scroll / words) | `core/settings.ts` (editable in Options) | `30s` / `30%` / `300 words` |
| Link-to-text max ratio | `core/extraction/extractContent.ts` | `0.5` |
| Stored text truncation | `storage/pagesRepository.ts` | `8000` chars |
| Suggestion delay | `entrypoints/content.ts` | `2s` visible |
| Suggestion similarity thresholds | `entrypoints/offscreen/main.ts` | `0.55` pure / `0.48` + title term / `0.45` + 2 keywords |
| Hybrid search weights | `core/search/hybridSearch.ts` | `0.6` vector / `0.4` FTS |
| Graph edge threshold & max neighbors | `core/graph/buildGraph.ts` | `0.65` / top `5` |
| Graph cache TTL | `entrypoints/offscreen/main.ts` | `10 min` |
| Reminder defaults | `core/remember/scheduler.ts` (editable in Options) | `9h–12h`, `14h–19h`, max `3/day`, `45 min` gap |

---

## 9. Testing & Debugging

- **Type-check:** `pnpm compile`
- **Production build:** `pnpm build`
- **Inspect Background logs:** `chrome://extensions` → Second Brain → **Service worker**
- **Inspect Offscreen logs (PGlite / MiniLM / Summarizer):** `chrome://extensions` → Second Brain → **Inspect views: offscreen.html**
- **Test notifications immediately:** open **⚙ Options → Rappels Remember → Tester une notification**.

---

## 10. Common Troubleshooting

- **CSP error loading `ort-wasm-simd-threaded.asyncify.mjs` from `cdn.jsdelivr.net`**  
  Run `node scripts/copy-ort-wasm.mjs` (or `pnpm build`), verify `public/wasm/` contains both `.mjs` and `.wasm`, and reload the extension.
- **Chrome Summarizer logs `"there was not an execution config available for the feature"`**  
  Gemini Nano is present in Chrome, but Chrome has not yet downloaded/enabled the Summarizer execution config (check `chrome://on-device-internals`). Second Brain automatically falls back to MiniLM extractive summaries for the session.
- **Suggestions don’t appear on a related page**  
  Verify the site isn’t excluded by `urlFilter.ts` or your blacklist, confirm at least one page is indexed in **Stats**, and stay on the tab for ~2 seconds. For pages captured before v2.5/v3, press `Alt+Shift+S` to force re-indexing with the improved title-anchored embedding.
- **Notifications don’t show on Windows**  
  Check Windows Focus Assist / Do Not Disturb settings and ensure Chrome notifications are enabled in Windows Settings → System → Notifications.
- **Web Push unavailable on iPhone (iOS)**  
  On iOS 16.4+, Apple only enables Web Push inside installed Home Screen web apps: open the PWA URL in Safari → **Share** → **Add to Home Screen**, then launch the app from the Home Screen before enabling notifications in the *Rappels* tab.
- **Supabase confirmation email redirects to `localhost`**  
  In Supabase Dashboard → *Authentication → URL Configuration*, set **Site URL** to your HTTPS PWA URL (`https://second-brain-hazel-sigma.vercel.app`) and add it to **Redirect URLs**.
