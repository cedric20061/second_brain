# ◎ Second Brain

> **La mémoire personnelle sélective et active de ton navigateur — moteur IA 100 % local, avec synchronisation mobile optionnelle et rappels Web Push.**

*English version: [README.md](./README.md) · Documentation technique complète : [docs/DOCUMENTATION_fr.md](./docs/DOCUMENTATION_fr.md)*

---

## À quoi sert Second Brain ?

L’historique Chrome enregistre tout (pages de login, onglets ouverts 2 secondes, outils internes) sans retenir le contenu. Les favoris s’accumulent et ne sont jamais rouverts.

**Second Brain** transforme Chrome en un **moteur de connaissance local** accompagné d’une **application mobile PWA** :
- **Filtre le bruit à l’entrée** : n’enregistre automatiquement que les pages réellement lues (30 s visibles, 30 % de scroll, ≥ 300 mots) tout en ignorant intranets, IP privées, webmails, outils SaaS et résultats de recherche.
- **Retrouve par le sens, pas seulement par mots exacts** : recherche hybride combinant embeddings sémantiques locaux (`all-MiniLM-L6-v2`) et Full-Text Search PostgreSQL dans une base WASM embarquée (`PGlite` + `pgvector`).
- **Fait remonter ce que tu as déjà lu** : ~2 secondes après l’ouverture d’une page, un widget discret affiche les pages liées de ta mémoire et explique **pourquoi** elles correspondent (score, mots-clés communs, passage le plus proche, résumé).
- **Transforme tes lectures en connaissances durables (*Remember*)** : surligne un passage → clic droit **« Retenir ceci »** (ou crée une carte depuis un résumé ou depuis ton téléphone) pour réviser en répétition espacée (SM-2) via **notifications Chrome**, **page Nouvel onglet**, ou **notifications Web Push aléatoires sur smartphone**.
- **Visualise ta mémoire** : graphe de connaissances interactif (clustering K-means + Cytoscape.js) et tableau de bord d’activité et de stockage.

### Vie privée & frontière stricte local / cloud
- **100 % local dans Chrome (`PGlite` / IndexedDB)** : historique des pages capturées, textes extraits, résumés locaux, embeddings vectoriels et graphe de connaissances ne quittent **jamais** ton ordinateur. Le modèle ML (~23 Mo) est téléchargé une seule fois depuis HuggingFace puis mis en cache localement.
- **Synchronisation mobile 100 % optionnelle (`Supabase` + RLS)** : sans compte connecté, l’extension fonctionne intégralement hors-ligne sans appel réseau. Si tu connectes un compte, **seules tes cartes Remember et tes préférences de rappels** sont synchronisées, isolées par utilisateur grâce au *Row Level Security* PostgreSQL (`auth.uid() = user_id`).

---

## Fonctionnalités principales

| Domaine | Ce que tu obtiens |
|---|---|
| **Capture intelligente** | Modes Hybride (défaut), Automatique filtré ou Manuel · Raccourci `Alt+Shift+S` · Capture popup & clic droit · Liste noire par domaine |
| **Recherche hybride** | Recherche rapide (Popup) + Explorateur (Side Panel) · Similarité vectorielle + Full-Text Search PostgreSQL avec surlignage |
| **Suggestions contextuelles** | Vérification en lecture seule ~2 s après ouverture d’une page · Tiroir *« Pourquoi ? »* (mots-clés communs, passage proche, résumé) |
| **Résumés locaux** | Résumé automatique à la capture (API Chrome `Summarizer` / Gemini Nano si prête, sinon résumé extractif universel via MiniLM) |
| **Cartes Remember & rappels** | Création par surlignage, depuis un résumé ou manuellement · Répétition espacée SM-2 · Notifications Chrome dans tes plages horaires · Page Nouvel onglet |
| **App Mobile PWA & Web Push** | Synchronisation bidirectionnelle Chrome ↔ Mobile · Création et révision SM-2 hors-ligne/en-ligne sur téléphone · Rappels Web Push aléatoires (Android & iOS 16.4+, même PC éteint) |
| **Graphe & Stats** | Constellation interactive par sujets · Activité, top domaines, clusters, taille DB, épinglage et purge automatique |

---

## 📱 Guide rapide Amis / Testeurs (3 minutes, sans outils dév)

1. **Installer l’extension Chrome (2 clics, mises à jour automatiques)**
   - Ouvre la fiche Chrome Web Store : **https://chromewebstore.google.com/detail/second-brain/inedlabanmjagjcnhhbaaeohbhoadnhp** (ou passe par **https://second-brain-hazel-sigma.vercel.app**).
   - Clique sur **« Ajouter à Chrome »** → **« Ajouter l’extension »**.
2. **Créer son compte personnel (optionnel — uniquement pour le mobile)**
   - Dans Chrome, ouvre **⚙ Paramètres → Compte & Synchronisation Mobile** (ou passe directement par l’app mobile).
   - Saisis ton email et un mot de passe → **Créer un compte**, puis clique sur le lien de confirmation reçu par email *(chaque utilisateur possède son propre espace isolé)*.
3. **Installer l’application mobile Remember**
   - Ouvre la page d’accueil **https://second-brain-hazel-sigma.vercel.app** sur ton PC pour scanner le QR Code, ou ouvre directement **https://second-brain-hazel-sigma.vercel.app/app** sur ton téléphone :
     - **iPhone (iOS 16.4+)** : dans Safari, appuie sur **Partager** → **« Sur l’écran d’accueil »** *(indispensable sur iOS pour autoriser les notifications Web Push)*, puis lance l’app depuis ton écran d’accueil.
     - **Android** : dans Chrome, ouvre le menu `⋮` → **« Installer l’application »** (ou *Ajouter à l’écran d’accueil*).
4. **Activer les notifications aléatoires**
   - Connecte-toi avec le même compte dans l’app mobile → onglet **Rappels** → **« Activer les notifications sur cet appareil »** (puis **« Tester une notification »** pour vérifier en 1 clic).

---

## Installation développeur

### Prérequis

- **Node.js** ≥ 18
- **pnpm** ≥ 9 (`corepack enable pnpm` ou `npm install -g pnpm`)
- **Chrome** ≥ 114 (APIs Side Panel et Offscreen Document)

### 1. Cloner et installer les dépendances (monorepo extension + PWA)

```bash
git clone https://github.com/cedric20061/second_brain.git
cd second_brain
pnpm install
```

Le script `postinstall` exécute automatiquement `scripts/copy-ort-wasm.mjs` pour copier les binaires ONNX Runtime WebAssembly dans `public/wasm/` (conformité CSP Manifest V3 sans CDN).

*(Optionnel — pour activer la synchronisation Supabase sur ton propre build, copie `.env.example` vers `.env` et `mobile/.env.example` vers `mobile/.env` avec `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY`).*

### 2. Lancer en développement

```bash
# Extension Chrome avec hot-reload
pnpm dev

# Application mobile PWA en local (http://localhost:5173)
pnpm mobile:dev
```

### 3. Compiler et empaqueter

```bash
# Build de production de l'extension (.output/chrome-mv3/)
pnpm build

# Générer l'archive .zip partageable de l'extension (.output/*-chrome.zip)
pnpm zip

# Build de production de la PWA mobile (mobile/dist/)
pnpm mobile:build
```

---

## Utilisation au quotidien

- **Recherche rapide & actions page :** clique sur l’icône `◎` dans la barre Chrome pour chercher dans ta mémoire, mémoriser la page courante, consulter son résumé ou exclure le site.
- **Forcer la mémorisation d’une page :** `Alt+Shift+S` (modifiable dans `chrome://extensions/shortcuts`) ou clic droit → **« Mémoriser cette page »**.
- **Créer une carte Remember :** surligne un texte sur le Web → clic droit → **« Retenir ceci (Remember) »**, clique sur **`+ Carte`** depuis un résumé, ou appuie sur **`+ Nouvelle carte`** dans l’app mobile.
- **Réviser tes cartes :** sur mobile dès réception d’un rappel Push, dans un nouvel onglet Chrome (`Ctrl+T`), via les boutons d’une notification Chrome, ou dans le Side Panel → onglet **Remember**.
- **Régler filtres, rétention, compte & plages horaires :** clique sur `⚙` dans le Popup, le Side Panel ou le Nouvel onglet.

---

## Documentation technique

Pour les schémas d’architecture (Chrome MV3 + Supabase + PWA Web Push), le détail de chaque pipeline, le schéma SQL/RLS, le rôle des fichiers et le dépannage :

- **Français :** [docs/DOCUMENTATION_fr.md](./docs/DOCUMENTATION_fr.md)
- **English:** [docs/DOCUMENTATION.md](./docs/DOCUMENTATION.md)
