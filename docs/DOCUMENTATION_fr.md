# ◎ Second Brain — Documentation technique (v3.2)

*English version: [DOCUMENTATION.md](./DOCUMENTATION.md) · Retour au [README_fr.md](../README_fr.md)*

---

## Table des matières

1. [Stack technique](#1-stack-technique)
2. [Structure des fichiers](#2-structure-des-fichiers)
3. [Architecture MV3 & communication entre contextes](#3-architecture-mv3--communication-entre-contextes)
4. [Les pipelines en détail](#4-les-pipelines-en-détail)
   - [4.1 Capture intelligente & déduplication](#41-capture-intelligente--déduplication)
   - [4.2 Suggestions contextuelles en temps réel](#42-suggestions-contextuelles-en-temps-réel)
   - [4.3 Résumés locaux](#43-résumés-locaux)
   - [4.4 Recherche hybride](#44-recherche-hybride)
   - [4.5 Graphe de connaissances & clustering](#45-graphe-de-connaissances--clustering)
   - [4.6 Cartes Remember & rappels navigateur](#46-cartes-remember--rappels-navigateur)
   - [4.7 Synchronisation Cloud Supabase & PWA Mobile](#47-synchronisation-cloud-supabase--pwa-mobile)
5. [Schéma de base & migrations](#5-schéma-de-base--migrations)
6. [Points techniques clés](#6-points-techniques-clés)
7. [Contrat de messaging](#7-contrat-de-messaging)
8. [Paramètres ajustables](#8-paramètres-ajustables)
9. [Tests & débogage](#9-tests--débogage)
10. [Dépannage fréquent](#10-dépannage-fréquent)

---

## 1. Stack technique

| Rôle | Technologie |
|---|---|
| Framework extension & build | **WXT** (`0.20`) + **Vite** |
| Langage & UI | **TypeScript**, **React 19** |
| Base de données embarquée | **PGlite** (PostgreSQL en WASM, persisté dans IndexedDB) + **pgvector** |
| Recherche vectorielle | Index **HNSW** cosinus (`vector(384)`) |
| Recherche textuelle | **Full-Text Search** PostgreSQL (`tsvector` + index `GIN` + trigger) |
| Embeddings locaux | **Transformers.js** (`@huggingface/transformers`) + **ONNX Runtime WASM** local |
| Modèle HuggingFace | `Xenova/all-MiniLM-L6-v2` quantifié `q8` (384 dimensions, ~23 Mo) |
| Résumés locaux | API Chrome **Summarizer** (Gemini Nano, progressif) + fallback **extractif MiniLM MMR** |
| Extraction de contenu | **Mozilla Readability** (`isProbablyReaderable` + `Readability`) + **DOMPurify** |
| Clustering & Graphe | **ml-kmeans** (k-means++), **graphology**, **Cytoscape.js** |
| Graphiques | **Recharts** |
| Répétition espacée | Algorithme **SM-2** (`core/remember/sm2.ts` & `mobile/src/lib/sm2.ts`) |
| Backend sync & Push (optionnel) | **Supabase** (Auth, PostgreSQL + **RLS**, **Vault**, `pg_cron` + `pg_net`, **Edge Functions** Deno) |
| Chiffrement Web Push | Web Crypto pur **RFC 8291** (`aes128gcm` ECDH P-256) + **RFC 8292** (VAPID `ES256`) |
| Application mobile | **PWA React 19 + TypeScript + Vite** (`mobile/`), Service Worker hors-ligne + Web Push, déployée sur **Vercel** |

---

## 2. Structure des fichiers

```text
second-brain/
├── wxt.config.ts                     # Config WXT : manifest v3.0.0, permissions, raccourcis, CSP WASM
├── package.json                      # Scripts (copie auto des binaires ONNX avant dev/build/zip)
├── scripts/
│   └── copy-ort-wasm.mjs             # Copie .mjs & .wasm d'onnxruntime-web vers public/wasm/
│
├── entrypoints/                      # Points d'entrée Chrome MV3 (gérés par WXT)
│   ├── background.ts                 # Service Worker MV3 léger : routeur, menus, alarmes, notifications
│   ├── content.ts                    # Injecté dans les pages : engagement, suggestions, widgets Shadow DOM
│   ├── offscreen/
│   │   ├── index.html
│   │   └── main.ts                   # Offscreen Document persistant hébergeant PGlite + Transformers.js
│   ├── popup/
│   │   └── Popup.tsx                 # Recherche rapide + actions sur la page active (capture, résumé, exclusion)
│   ├── sidepanel/
│   │   └── SidePanel.tsx             # Explorateur 5 onglets : Recherche, Récents, Remember, Graphe, Stats
│   ├── newtab/
│   │   ├── index.html                # Déclaré automatiquement en chrome_url_overrides.newtab par WXT
│   │   └── NewTab.tsx                # Horloge, recherche duale Web/Mémoire, révision de carte Remember due
│   └── options/
│       └── Options.tsx               # Modes de capture, seuils, liste noire, rétention, rappels, moteur résumé
│
├── core/                             # Logique métier pure — aucune dépendance chrome.* ni DB
│   ├── types.ts                      # Types partagés (ExtractedPage, StoredPage, SearchResult)
│   ├── settings.ts                   # CaptureSettings & normalisation des motifs de domaines
│   ├── extraction/
│   │   ├── extractContent.ts         # Extraction de prose structurée (Readability) + aperçu léger
│   │   ├── urlFilter.ts              # Liste noire utilisateur + exclusions système (intranets, auth, SaaS, SERP)
│   │   ├── urlNormalizer.ts          # Canonical URL, suppression paramètres de tracking, hash SHA-256
│   │   └── sanitize.ts               # Nettoyage HTML via DOMPurify
│   ├── indexing/
│   │   ├── embeddings.ts             # Singleton lazy Transformers.js + config WASM local + buildEmbeddingText
│   │   ├── keywords.ts               # Extraction TF avec stopwords FR/EN
│   │   ├── summarize.ts              # Chrome Summarizer (Gemini Nano) + fallback extractif centroïde/titre MMR
│   │   └── indexPage.ts              # Orchestrateur : mots-clés → embedding → résumé
│   ├── search/
│   │   ├── keywordSearch.ts          # Requête FTS PostgreSQL (websearch_to_tsquery + ts_rank_cd)
│   │   ├── vectorSearch.ts           # Recherche cosinus via pgvector
│   │   └── hybridSearch.ts           # Fusion parallèle (0,6 vecteur + 0,4 FTS normalisé)
│   ├── graph/
│   │   ├── clustering.ts             # K-means++ sur les embeddings
│   │   └── buildGraph.ts             # Similarités 2 à 2 en mémoire + graphology → sérialisation Cytoscape
│   └── remember/
│       ├── sm2.ts                    # Algorithme de répétition espacée (forgot / good / easy)
│       └── scheduler.ts              # Calcul pseudo-aléatoire des prochains créneaux de rappel
│
├── storage/                          # Couche de persistance (seule à accéder à PGlite et browser.storage)
│   ├── db.ts                         # Singleton PGlite (idb://second-brain-db) + exécution des migrations
│   ├── pagesRepository.ts            # CRUD pages, troncature (8k car.), touch, épinglage, purge rétention
│   ├── embeddingsRepository.ts       # CRUD vecteurs, requête HNSW, vérification hasAnyEmbeddings
│   ├── graphRepository.ts            # Lecture des embeddings pour le graphe + mise à jour batch cluster_id
│   ├── statsRepository.ts            # Agrégations dashboard + taille DB/stockage
│   ├── cardsRepository.ts            # CRUD cartes Remember, cartes dues, mise à jour SM-2
│   ├── settingsStorage.ts            # Wrapper browser.storage.sync + écouteur de modifications
│   ├── reminderStateStorage.ts       # Quota journalier + correspondance notificationId → cardId (storage.local)
│   ├── supabaseSync.ts               # Auth REST Supabase + sync bidirectionnelle incrémentale (Push/Pull LWW)
│   └── migrations/
│       ├── 001_init.sql              # Extension vector, tables pages + page_embeddings, index HNSW
│       ├── 002_add_keywords.sql      # Colonne keywords JSONB
│       ├── 003_add_fts.sql           # Colonne tsvector + index GIN + trigger
│       ├── 004_add_clusters.sql      # Colonne cluster_id
│       ├── 005_add_retention_and_dedup.sql # last_accessed_at, pinned, content_hash
│       ├── 006_add_summary.sql       # Colonne summary TEXT
│       ├── 007_add_cards.sql         # Table cards (champs SM-2 + FK ON DELETE SET NULL)
│       └── 008_add_card_sync.sql     # Colonnes sync_id, updated_at, dirty, deleted_at sur cards
│
├── supabase/                         # Backend cloud optionnel (Remember uniquement)
│   ├── migrations/
│   │   └── 20261223215500_init_remember_cloud.sql # Tables cloud, RLS, Vault + jobs pg_cron
│   └── functions/
│       └── send-reminders/
│           ├── index.ts              # Edge Function : tirage aléatoire par fuseau/plages + route test
│           └── webpush.ts            # Implémentation Web Push RFC 8291 (aes128gcm) + VAPID ES256
│
├── mobile/                           # Application Mobile PWA autonome (workspace pnpm)
│   ├── index.html
│   ├── vite.config.ts
│   ├── public/
│   │   ├── manifest.webmanifest      # Manifeste PWA standalone + Web Share Target Android
│   │   ├── sw.js                     # Service Worker : cache shell hors-ligne + réception Web Push
│   │   └── icons/                    # Icônes 180×180 (Apple), 192×192 et 512×512
│   └── src/
│       ├── App.tsx                   # Auth + 3 onglets tactiles : Réviser, Cartes, Rappels
│       ├── styles.css                # Design system sombre mobile-first (safe-area iOS)
│       └── lib/                      # sm2.ts, api.ts, push.ts, useRememberStore.ts
│
├── messaging/
│   └── messageTypes.ts               # Contrat typé unique pour tous les échanges runtime & onglets
│
├── ui/
│   ├── styles/                       # tokens.css (GitHub Dark + accent violet), clusterColors.ts
│   ├── hooks/                        # useSearch, useRecent, useStats, useCards
│   └── components/                   # SearchBar, ResultCard, EmptyState, RecentList, RememberView, Dashboard, GraphView
│
└── public/
    ├── icon/                         # Icônes de l'extension
    └── wasm/                         # Généré par copy-ort-wasm.mjs (ignoré par git)
```

---

## 3. Architecture MV3 & communication entre contextes

Pour garder le Service Worker MV3 ultra-léger (~15 ko) et éviter de recharger PGlite et Transformers.js à chaque réveil, tout le moteur lourd tourne dans un **Offscreen Document** (`entrypoints/offscreen/main.ts`).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                            NAVIGATEUR CHROME                             │
│                                                                          │
│  ┌────────────────┐      ┌────────────────────────────────────────────┐  │
│  │ Content Script │      │   Background Service Worker (~15 ko)       │  │
│  │  • Engagement  │─────▶│   • Routeur de messages                    │  │
│  │  • Suggestions │◀─────│   • Menus contextuels & raccourci          │  │
│  │  • Shadow DOM  │      │   • chrome.alarms (rétention + rappels)    │  │
│  └────────────────┘      │   • chrome.notifications (actions SM-2)    │  │
│                          └─────────────────────▲──────────────────────┘  │
│  ┌────────────────┐                            │ target: 'offscreen'     │
│  │ Popup /        │                            ▼                         │
│  │ SidePanel /    │─────▶ ┌───────────────────────────────────────────┐  │
│  │ NewTab /       │       │      Offscreen Document (persistant)      │  │
│  │ Options        │       │  • core/ (indexation, recherche, graphe)  │  │
│  └────────────────┘       │  • storage/ → PGlite + pgvector (IDB)     │  │
│                           │  • Transformers.js + ONNX WASM local      │  │
│                           └───────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

### Règles de communication
- **UI / Content → Background** : `browser.runtime.sendMessage` typé via `ExtensionMessage` ([messaging/messageTypes.ts](../messaging/messageTypes.ts)).
- **Background → Offscreen** : `forwardToOffscreen()` crée/vérifie `offscreen.html` (`chrome.offscreen.createDocument`, raison `WORKERS`) et transmet les messages marqués `target: 'offscreen'`.
- **Background → Content** : `browser.tabs.sendMessage(tabId, TabMessage)` pour `SHOW_SUGGESTIONS`, `FORCE_CAPTURE` et `SHOW_TOAST`.
- **Séparation stricte** : `core/` n’importe jamais `chrome.*` ni PGlite ; seul `storage/` accède à IndexedDB ou `browser.storage`.

---

## 4. Les pipelines en détail

### 4.1 Capture intelligente & déduplication

1. **Suivi d’engagement** (`entrypoints/content.ts`) :
   - Compte les secondes où l’onglet est visible (`document.visibilityState === 'visible'`) et la profondeur maximale de scroll (les pages courtes tenant en un écran comptent pour 100 %).
   - Détecte les navigations SPA (`location.href !== currentUrl`) pour réinitialiser compteurs et widgets.
2. **Filtrage & extraction** (`core/extraction/urlFilter.ts` & `extractContent.ts`) :
   - Vérifie le mode (`hybrid` / `auto` / `manual`), la liste noire utilisateur (wildcards `*.domaine.fr`) et les exclusions système (IP privées, `localhost`, `*.local`, `*.intra`, ports non standards, pages d’auth, webmails/messageries, outils SaaS, résultats de recherche).
   - Contrôle `isProbablyReaderable(doc)`, le nombre de mots minimum (`300`) et le ratio liens/texte (`≤ 0,5`).
   - Convertit le HTML Readability en prose séparée par paragraphes (`\n\n`) en retirant `nav`, `button`, `svg`, `figcaption` et les gros blocs `<pre>` (sauf page composée quasi uniquement de code).
   - Les captures manuelles (`Alt+Shift+S`, bouton popup, clic droit) passent `force: true` pour contourner ces seuils et forcer une ré-indexation.
3. **Déduplication & rétention** (`entrypoints/offscreen/main.ts` & `storage/pagesRepository.ts`) :
   - Normalise l’URL avec `<link rel="canonical">` (même origine), supprime le fragment `#...` et les paramètres de tracking (`utm_*`, `fbclid`, `gclid`…), et calcule un hash SHA-256 `content_hash`.
   - En capture auto, évite de recalculer l’embedding si l’URL ou le hash miroir existe déjà (met simplement à jour `last_accessed_at`).
   - Tronque `text_content` à `8 000` caractères.
   - Une alarme quotidienne `chrome.alarms` purge les pages non épinglées non consultées depuis plus de `retentionDays` (90 jours par défaut, `0` = désactivé).

### 4.2 Suggestions contextuelles en temps réel

Découplées de la capture pour s’afficher rapidement même sur des pages qui ne seront pas enregistrées :
1. Après **2 secondes** visibles sur une page non exclue, `content.ts` extrait un `PagePreview` léger (`extractPagePreview` : URL normalisée, titre, meta description et ~1 800 car. de contenu principal).
2. Envoie `FIND_SUGGESTIONS` en **lecture seule** (aucune écriture en base).
3. `offscreen/main.ts` vérifie `hasAnyEmbeddings()` (évite de charger MiniLM si la base est vide), vectorise `buildEmbeddingText(title, text)` et interroge les 10 pages les plus proches via `pgvector`.
4. Retient une page candidate (hors URL courante normalisée) si :
   - Similarité cosinus `≥ 0,55`, **ou**
   - Similarité `≥ 0,48` avec au moins 1 mot-clé du titre partagé, **ou**
   - Similarité `≥ 0,45` avec au moins 2 mots-clés communs.
5. Enrichit le top 3 avec score %, badges de mots-clés communs et passage le plus proche (`findClosestSentence`), affiché dans un widget Shadow DOM isolé (`#sb-widget-host`) avec mise en pause au survol ou à l’ouverture du tiroir *« Pourquoi ? »*.

### 4.3 Résumés locaux

Calculé une seule fois à la capture dans `core/indexing/summarize.ts` :
1. **Amélioration progressive (Chrome Built-in AI)** : teste `Summarizer.availability()` avec `outputLanguage` explicite (`de`, `en`, `es`, `fr`, `ja` déduit de `page.lang`). Si le modèle et sa config d’exécution sont prêts, génère un `tldr` court avec `sharedContext`. Sinon, mémorise l’indisponibilité pour la session afin d’éviter tout spam console.
2. **Fallback universel (extractif MiniLM MMR)** :
   - Découpe les paragraphes en phrases propres (respecte les retours à la ligne, les abréviations, filtre les titres/code/URL).
   - Échantillonne uniformément jusqu’à **32 phrases sur l’ensemble de l’article** (en conservant toujours les 4 premières).
   - Vectorise phrases + titre en un seul lot, calcule le **centroïde du document** pondéré par le **vecteur titre** (`0,65` centroïde + `0,35` titre), applique un léger bonus de position et sélectionne **3 phrases diverses via MMR** (`lambda = 0,72`), restituées dans l’ordre de lecture.

### 4.4 Recherche hybride

Dans `core/search/hybridSearch.ts` :
- Lance en parallèle `vectorSearch` (`generateEmbedding(query)` → similarité cosinus HNSW `> 0,25`) et `keywordSearch` (`websearch_to_tsquery('simple', query)` + `ts_rank_cd`, normalisé sur le lot).
- Fusionne par `page.id` : `score = 0,6 × vectorScore + 0,4 × keywordScoreNormalisé`.

### 4.5 Graphe de connaissances & clustering

Déclenché à la demande dans l’onglet **Graphe** du Side Panel (cache mémoire 10 min) :
1. `core/graph/clustering.ts` charge jusqu’à 300 embeddings récents, exécute `ml-kmeans` (`kmeans++`, `k = clamp(round(√(n/2)), 3, 15)`) et met à jour `cluster_id` en batch via `unnest`.
2. `core/graph/buildGraph.ts` calcule les produits scalaires 2 à 2 (= similarité cosinus sur vecteurs normalisés), garde les arêtes `> 0,65` (top 5 voisins/nœud), construit le graphe `graphology` et le sérialise pour `Cytoscape.js` (`layout: 'cose'`).

### 4.6 Cartes Remember & rappels navigateur

1. **Création** : surlignage + clic droit (*« Retenir ceci »*), bouton `+ Carte` sur un résumé (Popup / `ResultCard`), ou création manuelle dans l’onglet **Remember**. La clé étrangère `page_id` utilise `ON DELETE SET NULL` : une carte survit même si sa page source est purgée.
2. **Répétition espacée SM-2** (`core/remember/sm2.ts`) :
   - `forgot` → `reps = 0`, `interval = 0,5 j` (12 h), `ease = max(1,3 ; ease - 0,2)`
   - `good` → `1 j → 6 j → round(interval × ease)`
   - `easy` → `3 j → 8 j → round(interval × ease × 1,3)`, `ease += 0,15`
3. **Rappels navigateur** (`core/remember/scheduler.ts` + `entrypoints/background.ts`) :
   - `computeNextReminderTime()` planifie une alarme `chrome.alarms` à un instant pseudo-aléatoire dans les plages horaires autorisées (`09h–12h` et `14h–19h` par défaut), dans la limite de `maxPerDay` (`3`) et avec un écart minimum `minGapMinutes` (`45 min`).
   - À l’échéance, récupère `GET_DUE_CARD` (en évitant de répéter la carte précédente) et affiche une notification système avec **✓ Je savais** et **↺ J’avais oublié** directement reliés à `REVIEW_CARD`.
   - `entrypoints/newtab/NewTab.tsx` affiche une carte due à l’ouverture d’un nouvel onglet (désactivable dans les Options) avec horloge et barre de recherche **Web / Mémoire**.

### 4.7 Synchronisation Cloud Supabase & PWA Mobile

Conçue pour permettre la révision et l’ajout de cartes sur smartphone ainsi que des notifications aléatoires même ordinateur éteint, sans compromettre la confidentialité de l’historique de navigation :

```text
┌───────────────────────────┐        HTTPS / PostgREST + RLS         ┌──────────────────────────────┐
│  Extension Chrome (MV3)   │◀──────────────────────────────────────▶│      Supabase (Gratuit)      │
│  • Pages/vecteurs : LOCAL │   Uniquement cards & reminder_settings │  • Auth (Email + JWT)        │
│  • Cartes : PGlite ↔ Sync │                                        │  • PostgreSQL + RLS stricte  │
└───────────────────────────┘                                        │  • Vault (VAPID & cron key)  │
                                                                     │  • pg_cron (*/15 * * * *)    │
┌───────────────────────────┐        HTTPS / PostgREST + Web Push    │  • Edge Fn `send-reminders`  │
│   PWA Mobile (Vercel)     │◀──────────────────────────────────────▶└──────────────┬───────────────┘
│  • Création & SM-2        │                                                       │ Web Push RFC 8291
│  • Cache local hors-ligne │◀──────────────────────────────────────────────────────┘ (FCM / APNs Apple)
└───────────────────────────┘
```

1. **Frontière de confidentialité** : les tables locales `pages` et `page_embeddings` ne sont jamais synchronisées. Seules `cards`, `reminder_settings` et `push_subscriptions` existent sur Supabase, protégées par `ENABLE ROW LEVEL SECURITY` avec `(select auth.uid()) = user_id`.
2. **Synchronisation bidirectionnelle incrémentale** (`storage/supabaseSync.ts` & `mobile/src/lib/useRememberStore.ts`) :
   - Chaque carte porte un `sync_id` UUID universel, un curseur `updated_at`, un drapeau local `dirty` et un marqueur de suppression logique (`deleted_at` dans PGlite / `deleted` sur Supabase).
   - **Push** : `UPSERT` (`on_conflict=sync_id`) de toutes les cartes `dirty = TRUE`, puis purge physique locale des tombstones confirmés.
   - **Pull** : lecture incrémentale `updated_at > lastSyncedAt` et résolution des conflits en **Last-Write-Wins** (`remote.updated_at >= local.updated_at`).
   - Dans Chrome MV3, `offscreen.html` n’exposant pas `chrome.storage`, la session Auth et le curseur `lastSyncedAt` sont persistés dans le `localStorage` de l’origine de l’extension, tandis que les réglages `browser.storage.sync` sont lus via `GET_REMINDER_SETTINGS_INTERNAL`.
3. **Moteur serveur de rappels aléatoires** (`supabase/functions/send-reminders/`) :
   - Déclenché toutes les 15 minutes par `pg_cron` + `pg_net` (`private.invoke_send_reminders()` lit `project_url` et `cron_secret` dans **Supabase Vault**).
   - Calcule l’heure locale de chaque utilisateur abonné (`timezone`), réinitialise le compteur journalier à minuit local, vérifie les plages `windows`, le quota `max_per_day` et l’écart `min_gap_minutes`.
   - Effectue un **tirage aléatoire étalé** proportionnel au nombre de rappels restants sur les minutes restantes des plages du jour, choisit une carte due (en évitant `last_card_sync_id`), chiffre la charge utile en **Web Push RFC 8291 (`aes128gcm`)** signée **VAPID ES256**, et nettoie automatiquement les abonnements expirés (`404` / `410`).
4. **PWA Mobile** (`mobile/`, déployée sur `https://second-brain-hazel-sigma.vercel.app`) :
   - Intercepte automatiquement les retours de confirmation email Supabase (`#access_token=...`) via `consumeAuthHashFromUrl()`.
   - Récupère dynamiquement la clé publique VAPID depuis `public.push_public_config`, détecte sur iOS si l’app doit d’abord être ajoutée à l’écran d’accueil, et ouvre directement la carte ciblée (`/?card=<syncId>`) au clic sur une notification.

---

## 5. Schéma de base & migrations

Toutes les migrations dans `storage/migrations/` sont idempotentes (`IF NOT EXISTS`) et exécutées dans l’ordre à l’ouverture de PGlite :

| Migration | Contenu |
|---|---|
| `001_init.sql` | Extension `vector`, tables `pages` + `page_embeddings(page_id, vector(384))`, index HNSW |
| `002_add_keywords.sql` | Colonne `keywords JSONB` sur `pages` |
| `003_add_fts.sql` | Colonne `search_vector tsvector` + index GIN + trigger |
| `004_add_clusters.sql` | Colonne `cluster_id INTEGER` sur `pages` |
| `005_add_retention_and_dedup.sql` | Colonnes `last_accessed_at`, `pinned`, `content_hash` + index |
| `006_add_summary.sql` | Colonne `summary TEXT` sur `pages` |
| `007_add_cards.sql` | Table `cards` (`content`, `note`, `source`, `due_at`, `interval`, `ease`, `reps`, `page_id`) |
| `008_add_card_sync.sql` | Colonnes de synchronisation sur `cards` (`sync_id` UUID unique, `updated_at`, `dirty`, `deleted_at`) |

Côté Supabase (`supabase/migrations/20261223215500_init_remember_cloud.sql`), 4 tables publiques sous RLS composent le backend Remember : `public.cards`, `public.reminder_settings`, `public.push_subscriptions` et `public.push_public_config` (lecture seule de la clé publique VAPID).

---

## 6. Points techniques clés

- **Binaires ONNX Runtime 100 % locaux** : `scripts/copy-ort-wasm.mjs` résout `onnxruntime-web` depuis `@huggingface/transformers` (compatible pnpm) et copie `ort-wasm-simd-threaded.asyncify.mjs` + `.wasm` dans `public/wasm/`. Dans `core/indexing/embeddings.ts`, `env.useWasmCache = false` évite toute `blob:` URL (interdite par la CSP MV3) et `wasmPaths` pointe sur `browser.runtime.getURL('wasm/')`.
- **Synchronisation des réglages** : `storage/settingsStorage.ts` enregistre capture, liste noire, rétention et rappels dans `browser.storage.sync` et notifie en direct `content.ts`, `background.ts` et `NewTab.tsx`.

---

## 7. Contrat de messaging

Centralisé dans `messaging/messageTypes.ts` :

- **Capture & Suggestions** : `CAPTURE_PAGE` (`force` optionnel), `FIND_SUGGESTIONS`, `MANUAL_CAPTURE_TAB`, `CHECK_PAGE_STATUS`
- **Recherche & Bibliothèque** : `SEARCH`, `GET_RECENT`, `DELETE_PAGE`, `TOUCH_PAGE`, `TOGGLE_PIN`, `PURGE_OLD_PAGES`
- **Graphe & Stats** : `BUILD_GRAPH`, `GET_STATS`
- **Remember & Rappels** : `CREATE_CARD`, `GET_CARDS`, `GET_DUE_CARD`, `UPDATE_CARD`, `REVIEW_CARD`, `DELETE_CARD`, `GET_REMINDER_STATUS`, `TRIGGER_TEST_REMINDER`
- **Auth & Synchronisation Cloud** : `AUTH_GET_STATUS`, `AUTH_SIGN_IN`, `AUTH_SIGN_UP`, `AUTH_SIGN_OUT`, `SYNC_NOW`, `PUSH_REMINDER_SETTINGS`, `GET_REMINDER_SETTINGS_INTERNAL`
- **Push Background → Content** : `SHOW_SUGGESTIONS`, `FORCE_CAPTURE`, `SHOW_TOAST`

---

## 8. Paramètres ajustables

| Paramètre | Fichier | Valeur par défaut |
|---|---|---|
| Seuils capture (temps / scroll / mots) | `core/settings.ts` (réglable en Options) | `30 s` / `30 %` / `300 mots` |
| Ratio max liens / texte | `core/extraction/extractContent.ts` | `0,5` |
| Troncature du texte stocké | `storage/pagesRepository.ts` | `8 000` car. |
| Délai avant suggestions | `entrypoints/content.ts` | `2 s` visibles |
| Seuils de similarité suggestions | `entrypoints/offscreen/main.ts` | `0,55` pur / `0,48` + mot du titre / `0,45` + 2 mots-clés |
| Pondération recherche hybride | `core/search/hybridSearch.ts` | `0,6` vecteur / `0,4` FTS |
| Seuil d’arêtes & voisins max du graphe | `core/graph/buildGraph.ts` | `0,65` / top `5` |
| TTL du cache graphe | `entrypoints/offscreen/main.ts` | `10 min` |
| Rappels par défaut | `core/remember/scheduler.ts` (réglable en Options) | `9h–12h`, `14h–19h`, max `3/jour`, écart `45 min` |

---

## 9. Tests & débogage

- **Vérification TypeScript :** `pnpm compile`
- **Build production :** `pnpm build`
- **Logs Service Worker :** `chrome://extensions` → Second Brain → **Service worker**
- **Logs Offscreen (PGlite / MiniLM / Summarizer) :** `chrome://extensions` → Second Brain → **Examiner les vues : offscreen.html**
- **Tester les notifications :** **⚙ Paramètres → Rappels Remember → Tester une notification**.

---

## 10. Dépannage fréquent

- **Erreur CSP sur `cdn.jsdelivr.net/.../ort-wasm-simd-threaded.asyncify.mjs`**  
  Exécute `node scripts/copy-ort-wasm.mjs` (ou `pnpm build`), vérifie que `public/wasm/` contient le `.mjs` et le `.wasm`, puis recharge l’extension.
- **Message Chrome Summarizer `there was not an execution config available for the feature`**  
  Gemini Nano est installé dans Chrome, mais Chrome n’a pas encore activé la config d’exécution du Summarizer (vérifiable sur `chrome://on-device-internals`). Second Brain bascule automatiquement sur le résumé extractif MiniLM pour la session.
- **Aucune suggestion sur une page liée**  
  Vérifie que le site n’est pas exclu par `urlFilter.ts` ou la liste noire, qu’au moins une page est indexée dans **Stats**, et reste ~2 s sur l’onglet. Pour les pages capturées avant la v2.5/v3, appuie sur `Alt+Shift+S` pour régénérer l’embedding avec le titre.
- **Notifications invisibles sous Windows**  
  Vérifie l’Assistant de concentration (*Ne pas déranger*) et que les notifications Chrome sont autorisées dans Paramètres Windows → Système → Notifications.
- **Notifications Web Push indisponibles sur iPhone (iOS)**  
  Sur iOS 16.4+, Apple n’active l’API Web Push que pour les PWA installées : ouvre l’URL dans Safari → **Partager** → **Sur l’écran d’accueil**, puis lance l’icône depuis l’écran d’accueil avant d’activer les notifications dans l’onglet *Rappels*.
- **Lien de confirmation d’email Supabase redirigeant vers `localhost`**  
  Dans le dashboard Supabase → *Authentication → URL Configuration*, règle **Site URL** sur l’URL HTTPS de la PWA (`https://second-brain-hazel-sigma.vercel.app`) et ajoute-la dans **Redirect URLs**.
