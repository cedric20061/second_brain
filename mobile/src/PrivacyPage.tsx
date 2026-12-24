// mobile/src/PrivacyPage.tsx
import { CONTACT_EMAIL, EXTENSION_VERSION } from './config';

export default function PrivacyPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <div className="lp-page">
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <button
            type="button"
            className="lp-brand-btn"
            onClick={() => onNavigate('/')}
          >
            <img src="/icons/icon-192.png" alt="Second Brain" className="lp-brand-logo" />
            <span className="lp-brand-name">Second Brain</span>
            <span className="lp-version-pill">v{EXTENSION_VERSION}</span>
          </button>

          <div className="lp-nav-actions">
            <button
              type="button"
              className="lp-btn-ghost"
              onClick={() => onNavigate('/')}
            >
              ← Accueil
            </button>
            <button
              type="button"
              className="lp-btn-secondary"
              onClick={() => onNavigate('/app')}
            >
              Ouvrir l’app
            </button>
          </div>
        </div>
      </header>

      <main className="lp-privacy-main">
        <div className="lp-privacy-header">
          <span className="lp-eyebrow">Politique de confidentialité · Privacy Policy</span>
          <h1 className="lp-privacy-title">Vos lectures restent sur votre machine.</h1>
          <p className="lp-privacy-lead">
            Dernière mise à jour : Décembre 2026 — Applicable à l’extension Chrome{' '}
            <strong>Second Brain</strong> et à l’application compagnon{' '}
            <strong>Second Brain — Remember</strong> (<code>/app</code>).
          </p>
        </div>

        <section className="lp-privacy-card">
          <h2>1. Architecture « Local-First » (par défaut : zéro serveur)</h2>
          <p>
            Par défaut, l’extension Chrome <strong>Second Brain</strong> fonctionne à{' '}
            <strong>100 % en local et sans compte utilisateur</strong>. Toutes les données liées à
            votre navigation sont traitées et conservées exclusivement dans la base embarquée{' '}
            <code>PGlite</code> (PostgreSQL WebAssembly stocké dans l’<code>IndexedDB</code> de
            votre profil Chrome) :
          </p>
          <ul>
            <li>Les URLs, titres et extraits de texte des pages que vous lisez.</li>
            <li>
              Les vecteurs sémantiques calculés localement par le modèle{' '}
              <code>Xenova/all-MiniLM-L6-v2</code> (exécuté en WebAssembly dans votre navigateur,
              sans appel à OpenAI ni aucune API d’IA externe).
            </li>
            <li>
              Les résumés générés localement (API native Chrome <code>Summarizer</code> ou résumé
              extractif local), vos mots-clés et votre graphe de connaissances.
            </li>
            <li>Vos préférences de filtrage et votre liste noire de domaines.</li>
          </ul>
          <p>
            <strong>Aucune de ces données de navigation ne quitte votre ordinateur.</strong>
          </p>
        </section>

        <section className="lp-privacy-card">
          <h2>2. Synchronisation mobile optionnelle (Opt-in uniquement)</h2>
          <p>
            Si vous choisissez volontairement de créer un compte dans{' '}
            <em>⚙ Paramètres → Compte &amp; Synchronisation Mobile</em> ou sur l’application PWA (
            <code>/app</code>) afin de réviser vos cartes sur smartphone et recevoir des rappels
            Web Push, <strong>seules les données strictement nécessaires à cette fonction</strong>{' '}
            sont transmises en HTTPS (TLS) vers notre base Supabase :
          </p>
          <ul>
            <li>
              <strong>Authentification</strong> : votre adresse e-mail et votre jeton de session
              (gérés par Supabase Auth, mots de passe hachés).
            </li>
            <li>
              <strong>Cartes Remember</strong> : uniquement le contenu des cartes de révision que
              vous créez explicitement (texte à retenir, note personnelle, lien source éventuel et
              progression de répétition espacée SM-2).
            </li>
            <li>
              <strong>Rappels Web Push</strong> : vos plages horaires de rappel, fuseau horaire et
              les clés publiques d’abonnement Push (chiffrées de bout en bout vers votre navigateur
              mobile selon le standard RFC 8291 <code>aes128gcm</code>).
            </li>
          </ul>
          <p>
            Chaque compte est isolé au niveau du moteur PostgreSQL par des politiques strictes de{' '}
            <strong>Row Level Security</strong> (<code>auth.uid() = user_id</code>). Votre
            historique de pages capturées et vos vecteurs de recherche ne sont{' '}
            <strong>jamais</strong> envoyés sur le cloud.
          </p>
        </section>

        <section className="lp-privacy-card">
          <h2>3. Justification des permissions Chrome</h2>
          <div className="lp-table-wrap">
            <table className="lp-perm-table">
              <thead>
                <tr>
                  <th>Permission</th>
                  <th>Usage exact dans Second Brain</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>&lt;all_urls&gt;</code> / <code>activeTab</code></td>
                  <td>
                    Extraire localement le texte des articles réellement lus (ou capturés via{' '}
                    <code>Alt+Shift+S</code>) et afficher le widget de suggestions locales sur les
                    pages consultées.
                  </td>
                </tr>
                <tr>
                  <td><code>offscreen</code></td>
                  <td>
                    Exécuter la base locale <code>PGlite</code> et le modèle WebAssembly{' '}
                    <code>MiniLM</code> en dehors du Service Worker MV3 pour ne jamais ralentir les
                    onglets.
                  </td>
                </tr>
                <tr>
                  <td><code>storage</code></td>
                  <td>
                    Sauvegarder localement vos réglages de capture, votre liste noire et l’état des
                    quotas journaliers de rappels.
                  </td>
                </tr>
                <tr>
                  <td><code>sidePanel</code></td>
                  <td>
                    Ouvrir le panneau latéral d’exploration (Recherche hybride, Récents, Remember,
                    Graphe et Statistiques).
                  </td>
                </tr>
                <tr>
                  <td><code>contextMenus</code></td>
                  <td>
                    Permettre le clic droit <em>« Mémoriser cette page »</em> et{' '}
                    <em>« Retenir ceci (Remember) »</em> sur un passage surligné.
                  </td>
                </tr>
                <tr>
                  <td><code>alarms</code> &amp; <code>notifications</code></td>
                  <td>
                    Planifier la purge locale de rétention et afficher les notifications de
                    révision SM-2 dans vos créneaux horaires autorisés.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="lp-privacy-card">
          <h2>4. Engagements (Chrome Web Store Limited Use Policy)</h2>
          <ul>
            <li>
              <strong>Aucune vente ni partage à des tiers</strong> : aucune donnée utilisateur n’est
              vendue, louée ou transférée à des courtiers de données, régies publicitaires ou tiers.
            </li>
            <li>
              <strong>Aucun suivi publicitaire ni profilage</strong> : Second Brain n’intègre aucun
              tracker analytique tiers ni pixel publicitaire.
            </li>
            <li>
              <strong>Contrôle et suppression</strong> : vous pouvez supprimer n’importe quelle page
              ou carte en un clic depuis l’interface, désinstaller l’extension pour effacer
              intégralement la base locale <code>IndexedDB</code>, ou demander la suppression de
              votre compte cloud à tout moment.
            </li>
          </ul>
        </section>

        <section className="lp-privacy-card">
          <h2>5. English Summary (For Chrome Web Store Review)</h2>
          <p>
            <strong>Second Brain</strong> is a local-first personal memory and spaced-repetition
            Chrome extension. By default, no account is required and <strong>zero browsing data ever
            leaves the browser</strong>: article extraction, semantic embeddings (
            <code>all-MiniLM-L6-v2</code> via local ONNX WebAssembly), summaries, and vector search
            (<code>PGlite</code> + <code>pgvector</code>) run 100% locally inside Chrome’s
            IndexedDB.
          </p>
          <p>
            If a user explicitly opts into mobile sync (<code>/app</code>), only their email
            address (Supabase Auth), user-created <em>Remember</em> flashcards, reminder time
            windows, and RFC 8291 Web Push subscription endpoints are transmitted over HTTPS and
            isolated per user via PostgreSQL Row Level Security. The use of information received
            from Google/Chrome APIs strictly adheres to the{' '}
            <strong>Chrome Web Store User Data Policy</strong>, including the{' '}
            <strong>Limited Use</strong> requirements: data is never sold, never used for
            advertising, and never shared with third parties.
          </p>
        </section>

        <section className="lp-privacy-card">
          <h2>6. Contact</h2>
          <p>
            Pour toute question ou demande de suppression de compte cloud, contactez le développeur
            à l’adresse :{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="lp-inline-link">
              {CONTACT_EMAIL}
            </a>
            .
          </p>
        </section>
      </main>
    </div>
  );
}
