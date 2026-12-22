# ◎ Second Brain

> **La mémoire personnelle sélective et active de ton navigateur — 100 % locale, zéro API cloud, zéro coût.**

*English version: [README.md](./README.md) · Documentation technique complète : [docs/DOCUMENTATION_fr.md](./docs/DOCUMENTATION_fr.md)*

---

## À quoi sert Second Brain ?

L’historique Chrome enregistre tout (pages de login, onglets ouverts 2 secondes, outils internes) sans retenir le contenu. Les favoris s’accumulent et ne sont jamais rouverts.

**Second Brain** transforme Chrome en un **moteur de connaissance local** qui :
- **Filtre le bruit à l’entrée** : n’enregistre automatiquement que les pages réellement lues (30 s visibles, 30 % de scroll, ≥ 300 mots) tout en ignorant intranets, IP privées, webmails, outils SaaS et résultats de recherche.
- **Retrouve par le sens, pas seulement par mots exacts** : recherche hybride combinant embeddings sémantiques locaux (`all-MiniLM-L6-v2`) et Full-Text Search PostgreSQL dans une base WASM embarquée (`PGlite` + `pgvector`).
- **Fait remonter ce que tu as déjà lu** : ~2 secondes après l’ouverture d’une page, un widget discret affiche les pages liées de ta mémoire et explique **pourquoi** elles correspondent (score, mots-clés communs, passage le plus proche, résumé).
- **Transforme tes lectures en connaissances durables (*Remember*)** : surligne un passage → clic droit **« Retenir ceci »** (ou transforme un résumé) pour créer des cartes de répétition espacée (SM-2) rappelées via **notifications système Chrome** (boutons *Je savais / J’avais oublié*) et une **page Nouvel onglet dédiée**.
- **Visualise ta mémoire** : graphe de connaissances interactif (clustering K-means + Cytoscape.js) et tableau de bord d’activité et de stockage.

**Vie privée par conception :** aucune API OpenAI, Gemini cloud ou serveur externe. Le modèle ML (~23 Mo) est téléchargé une fois depuis HuggingFace puis mis en cache dans Chrome ; toutes tes pages, embeddings, résumés et cartes restent dans l’IndexedDB de ton navigateur.

---

## Fonctionnalités principales

| Domaine | Ce que tu obtiens |
|---|---|
| **Capture intelligente** | Modes Hybride (défaut), Automatique filtré ou Manuel · Raccourci `Alt+Shift+S` · Capture popup & clic droit · Liste noire par domaine |
| **Recherche hybride** | Recherche rapide (Popup) + Explorateur (Side Panel) · Similarité vectorielle + Full-Text Search PostgreSQL avec surlignage |
| **Suggestions contextuelles** | Vérification en lecture seule ~2 s après ouverture d’une page · Tiroir *« Pourquoi ? »* (mots-clés communs, passage proche, résumé) |
| **Résumés locaux** | Résumé automatique à la capture (API Chrome `Summarizer` / Gemini Nano si prête, sinon résumé extractif universel via MiniLM) |
| **Cartes Remember & rappels** | Création par surlignage, depuis un résumé ou manuellement · Répétition espacée SM-2 · Notifications aléatoires dans tes plages horaires · Page Nouvel onglet avec carte due et recherche Web / Mémoire |
| **Graphe & Stats** | Constellation interactive par sujets · Activité, top domaines, clusters, taille DB, épinglage et purge automatique |

---

## Prérequis

- **Node.js** ≥ 18
- **pnpm** ≥ 9 (`corepack enable pnpm` ou `npm install -g pnpm`)
- **Chrome** ≥ 114 (APIs Side Panel et Offscreen Document)

---

## Installation & démarrage rapide

### 1. Cloner et installer les dépendances

```bash
git clone <repo-url>
cd second-brain
pnpm install
```

Le script `postinstall` exécute automatiquement `scripts/copy-ort-wasm.mjs` pour copier les fichiers ONNX Runtime WebAssembly dans `public/wasm/`, garantissant un chargement 100 % local compatible avec la CSP Manifest V3 (aucun script CDN).

### 2. Lancer en mode développement (hot-reload)

```bash
pnpm dev
```

WXT lance une instance Chrome avec l’extension chargée et le rechargement automatique actif.

> **Premier lancement :** le modèle `Xenova/all-MiniLM-L6-v2` (~23 Mo quantifié `q8`) est téléchargé une seule fois depuis HuggingFace puis mis en cache dans le navigateur. Les lancements suivants fonctionnent hors-ligne.

### 3. Compiler et charger manuellement dans Chrome

```bash
pnpm build
```

1. Ouvre `chrome://extensions`
2. Active le **Mode développeur** (en haut à droite)
3. Clique sur **« Charger l’extension non empaquetée »** et sélectionne `.output/chrome-mv3/`

Après chaque nouveau `pnpm build`, clique sur l’icône de rechargement `⟳` sur la carte de l’extension dans `chrome://extensions`.

### 4. Partager l’extension à des testeurs (`.zip`)

```bash
pnpm zip
# Génère : .output/second-brain-<version>-chrome.zip
```

**Côté testeur (aucun Node.js ni pnpm requis) :**
1. Décompresse l’archive dans un dossier permanent (ne pas le déplacer ni le supprimer ensuite).
2. Ouvre `chrome://extensions` et active le **Mode développeur**.
3. Clique sur **« Charger l’extension non empaquetée »** et sélectionne le dossier contenant `manifest.json`.

---

## Utilisation au quotidien

- **Recherche rapide & actions page :** clique sur l’icône `◎` dans la barre Chrome pour chercher dans ta mémoire, mémoriser immédiatement la page courante, consulter son résumé ou exclure le site.
- **Forcer la mémorisation d’une page :** `Alt+Shift+S` (modifiable dans `chrome://extensions/shortcuts`) ou clic droit → **« Mémoriser cette page »**.
- **Créer une carte Remember :** surligne un texte sur n’importe quelle page → clic droit → **« Retenir ceci (Remember) »**, ou clique sur **`+ Carte`** depuis un résumé.
- **Réviser tes cartes :** ouvre un nouvel onglet (`Ctrl+T`), clique directement sur *Je savais / J’avais oublié* dans une notification Chrome, ou ouvre le Side Panel → onglet **Remember**.
- **Régler les filtres, la rétention et les plages horaires :** clique sur `⚙` dans le Popup, le Side Panel ou la page Nouvel onglet.

---

## Documentation technique

Pour les schémas d’architecture, le détail de chaque pipeline (Capture, Suggestions, Résumés, Recherche, Graphe, Remember & Rappels), le rôle de chaque fichier, les paramètres ajustables et le dépannage :

- **Français :** [docs/DOCUMENTATION_fr.md](./docs/DOCUMENTATION_fr.md)
- **English:** [docs/DOCUMENTATION.md](./docs/DOCUMENTATION.md)
