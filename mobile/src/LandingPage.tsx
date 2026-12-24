// mobile/src/LandingPage.tsx
import { useMemo, useState } from 'react';
import {
  CHROME_WEBSTORE_URL,
  EXTENSION_VERSION,
  GITHUB_REPO_URL,
} from './config';
import { encodeQrMatrix } from './lib/qrcode';

type DemoTab = 'recall' | 'search' | 'remember';
type PhonePlatform = 'ios' | 'android';

export default function LandingPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [demoTab, setDemoTab] = useState<DemoTab>('recall');
  const [platform, setPlatform] = useState<PhonePlatform>('ios');
  const [demoReviewState, setDemoReviewState] = useState<'ready' | 'forgot' | 'good' | 'easy'>(
    'ready',
  );
  const [copiedAppLink, setCopiedAppLink] = useState(false);

  const appUrl = useMemo(() => `${window.location.origin}/app`, []);
  const hasStoreUrl = Boolean(CHROME_WEBSTORE_URL);

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleCopyAppUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedAppLink(true);
      window.setTimeout(() => setCopiedAppLink(false), 2200);
    } catch {
      onNavigate('/app');
    }
  };

  return (
    <div className="lp-page">
      {/* Halo ambiant discret */}
      <div className="lp-ambient-glow" aria-hidden="true" />

      {/* Navigation supérieure */}
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <div className="lp-brand">
            <img src="/icons/icon-192.png" alt="Second Brain" className="lp-brand-logo" />
            <span className="lp-brand-name">Second Brain</span>
            <span className="lp-version-pill">v{EXTENSION_VERSION}</span>
          </div>

          <nav className="lp-nav-links">
            <button type="button" onClick={() => scrollToSection('how-it-works')}>
              Fonctionnement
            </button>
            <button type="button" onClick={() => scrollToSection('privacy-boundary')}>
              Vie privée
            </button>
            <button type="button" onClick={() => scrollToSection('install')}>
              Installation
            </button>
            <button type="button" onClick={() => onNavigate('/privacy')}>
              Confidentialité
            </button>
          </nav>

          <div className="lp-nav-actions">
            <button
              type="button"
              className="lp-btn-secondary"
              onClick={() => onNavigate('/app')}
            >
              App Mobile
            </button>
            {hasStoreUrl ? (
              <a
                href={CHROME_WEBSTORE_URL}
                target="_blank"
                rel="noreferrer"
                className="lp-btn-primary"
              >
                Ajouter à Chrome
              </a>
            ) : (
              <button
                type="button"
                className="lp-btn-primary"
                onClick={() => scrollToSection('install')}
              >
                Installer sur Chrome
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <div className="lp-pill-row">
            <span className="lp-eyebrow-pill">
              <span className="lp-dot" /> IA 100 % locale dans Chrome · Rappels Web Push sur mobile
            </span>
          </div>

          <h1 className="lp-hero-title">
            Ta mémoire de lecture, <span className="lp-gradient-text">enfin active.</span>
          </h1>

          <p className="lp-hero-subtitle">
            L’historique du navigateur garde tout le bruit et oublie le fond.{' '}
            <strong>Second Brain</strong> ne mémorise que les pages que tu lis vraiment, les
            retrouve par le sens sans aucune API cloud, et fait remonter tes connaissances clés au
            bon moment sur ton PC et ton téléphone.
          </p>

          <div className="lp-hero-cta">
            {hasStoreUrl ? (
              <a
                href={CHROME_WEBSTORE_URL}
                target="_blank"
                rel="noreferrer"
                className="lp-btn-primary lp-btn-lg"
              >
                <span>◎ Ajouter à Chrome</span>
                <span className="lp-btn-sub">Chrome Web Store · 2 clics</span>
              </a>
            ) : (
              <button
                type="button"
                className="lp-btn-primary lp-btn-lg"
                onClick={() => scrollToSection('install')}
              >
                <span>◎ Ajouter à Chrome</span>
                <span className="lp-btn-sub">Validation Chrome Web Store en cours</span>
              </button>
            )}

            <button
              type="button"
              className="lp-btn-secondary lp-btn-lg"
              onClick={() => onNavigate('/app')}
            >
              <span>✦ Ouvrir l’app Remember</span>
              <span className="lp-btn-sub">iPhone, Android &amp; Web</span>
            </button>
          </div>

          <div className="lp-trust-strip">
            <span>🔒 Historique &amp; vecteurs 100 % locaux</span>
            <span>⚡ Zéro clé OpenAI / 0 €</span>
            <span>🔄 Mises à jour auto via Web Store</span>
          </div>
        </div>

        {/* Fenêtre de démonstration interactive */}
        <div className="lp-showcase">
          <div className="lp-showcase-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={demoTab === 'recall'}
              className={`lp-tab-btn ${demoTab === 'recall' ? 'active' : ''}`}
              onClick={() => setDemoTab('recall')}
            >
              1. Rappel contextuel
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={demoTab === 'search'}
              className={`lp-tab-btn ${demoTab === 'search' ? 'active' : ''}`}
              onClick={() => setDemoTab('search')}
            >
              2. Recherche par le sens
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={demoTab === 'remember'}
              className={`lp-tab-btn ${demoTab === 'remember' ? 'active' : ''}`}
              onClick={() => setDemoTab('remember')}
            >
              3. Remember &amp; Mobile
            </button>
          </div>

          <div className="lp-window">
            <div className="lp-window-bar">
              <div className="lp-traffic-dots">
                <span />
                <span />
                <span />
              </div>
              <div className="lp-address-pill">
                {demoTab === 'recall' && 'blog.tailscale.com/how-nat-traversal-works'}
                {demoTab === 'search' && 'chrome-extension://second-brain · Side Panel'}
                {demoTab === 'remember' && 'Remember PWA · Répétition espacée SM-2'}
              </div>
            </div>

            {demoTab === 'recall' && (
              <div className="lp-demo-body">
                <div className="lp-article-ghost">
                  <span className="lp-ghost-kicker">Article en cours de lecture (2 s)</span>
                  <h3>Traverser deux routeurs NAT sans serveur relais…</h3>
                  <p>
                    En coordonnant des paquets UDP simultanés depuis chaque pair grâce à STUN, les
                    pare-feux ouvrent dynamiquement une session bidirectionnelle directe…
                  </p>
                </div>

                <div className="lp-widget-mock">
                  <div className="lp-widget-head">
                    <span className="lp-accent-text">◎ Déjà dans ta mémoire</span>
                    <span className="lp-score-badge">89 % similaire</span>
                  </div>
                  <div className="lp-widget-title">How Tailscale Works — Mesh VPN &amp; WireGuard</div>
                  <div className="lp-chip-row">
                    <span className="lp-chip">wireguard</span>
                    <span className="lp-chip">udp</span>
                    <span className="lp-chip">nat</span>
                    <span className="lp-chip">stun</span>
                  </div>
                  <div className="lp-why-box">
                    <div className="lp-why-label">Pourquoi ce lien ? · Passage le plus proche</div>
                    <p>
                      « STUN discovers each node’s public UDP endpoint while DERP acts solely as an
                      encrypted fallback handshake relay before direct peer-to-peer upgrade. »
                    </p>
                  </div>
                </div>
              </div>
            )}

            {demoTab === 'search' && (
              <div className="lp-demo-body">
                <div className="lp-search-mock">
                  <span className="lp-search-icon">⌕</span>
                  <span>connecter deux machines derrière un pare-feu sans ouvrir de port</span>
                </div>
                <div className="lp-search-caption">
                  Fusion hybride : <code>0.6 × pgvector (MiniLM)</code> +{' '}
                  <code>0.4 × PostgreSQL FTS</code> — retrouve l’idée même sans aucun mot exact en
                  commun.
                </div>

                <div className="lp-result-list">
                  <div className="lp-result-item">
                    <div className="lp-result-top">
                      <strong>How NAT Traversal Works</strong>
                      <span className="lp-score-badge">92 %</span>
                    </div>
                    <p>
                      Résumé local : Utilisation de STUN, ICE et du UDP hole punching pour établir
                      un tunnel chiffré direct entre deux pairs privés.
                    </p>
                  </div>
                  <div className="lp-result-item">
                    <div className="lp-result-top">
                      <strong>Architecture interne de WireGuard</strong>
                      <span className="lp-score-badge lp-score-muted">76 %</span>
                    </div>
                    <p>
                      Résumé local : Échange de clés NoiseIK sur UDP silencieux et table de routage
                      cryptographique Cryptokey Routing.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {demoTab === 'remember' && (
              <div className="lp-demo-body">
                <div className="lp-push-toast">
                  <img src="/icons/icon-192.png" alt="" className="lp-push-icon" />
                  <div>
                    <div className="lp-push-title">✦ Remember — Rappel aléatoire (15:42)</div>
                    <div className="lp-push-sub">
                      Rôle respectif de STUN et DERP dans une connexion pair-à-pair…
                    </div>
                  </div>
                </div>

                <div className="lp-flashcard-mock">
                  <div className="lp-flashcard-meta">
                    <span className="lp-chip">surlignage Chrome</span>
                    <span className="lp-mono-muted">3 révisions · SM-2</span>
                  </div>
                  <p className="lp-flashcard-text">
                    STUN sert à découvrir son IP:port public pour le hole-punching UDP direct ; DERP
                    ne relaie les paquets chiffrés qu’en secours si le NAT symétrique bloque tout.
                  </p>

                  {demoReviewState === 'ready' ? (
                    <div className="lp-sm2-row">
                      <button
                        type="button"
                        className="lp-sm2-btn forgot"
                        onClick={() => setDemoReviewState('forgot')}
                      >
                        <span>Oublié</span>
                        <small>12 h</small>
                      </button>
                      <button
                        type="button"
                        className="lp-sm2-btn good"
                        onClick={() => setDemoReviewState('good')}
                      >
                        <span>Je savais</span>
                        <small>6 j</small>
                      </button>
                      <button
                        type="button"
                        className="lp-sm2-btn easy"
                        onClick={() => setDemoReviewState('easy')}
                      >
                        <span>Facile</span>
                        <small>15 j</small>
                      </button>
                    </div>
                  ) : (
                    <div className="lp-sm2-feedback">
                      <span>
                        {demoReviewState === 'forgot' &&
                          '↺ Reprogrammée dans 12 h et synchronisée avec Chrome !'}
                        {demoReviewState === 'good' &&
                          '✓ Parfait ! Prochain rappel planifié dans 6 jours.'}
                        {demoReviewState === 'easy' &&
                          '✦ Ancré ! Prochain rappel espacé à 15 jours.'}
                      </span>
                      <button type="button" onClick={() => setDemoReviewState('ready')}>
                        Réessayer
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Fonctionnement en 3 piliers */}
      <section id="how-it-works" className="lp-section">
        <div className="lp-section-head">
          <span className="lp-eyebrow">Comment ça fonctionne</span>
          <h2>Du bruit du Web à la mémoire long terme</h2>
          <p>
            Trois étages automatisés pour capturer sans effort, retrouver instantanément et retenir
            durablement.
          </p>
        </div>

        <div className="lp-grid-3">
          <article className="lp-feature-card">
            <div className="lp-step-num">01</div>
            <h3>Capture sélective sans bruit</h3>
            <p>
              Fini les pages de connexion ou les onglets refermés en 3 secondes. Second Brain ne
              capture automatiquement qu’après <strong>30 s de lecture active</strong>,{' '}
              <strong>30 % de scroll</strong> et <strong>≥ 300 mots</strong> — ou à tout instant via{' '}
              <code>Alt+Shift+S</code>.
            </p>
            <div className="lp-feature-foot">Exclut webmails, intranets, IP privées &amp; SERP</div>
          </article>

          <article className="lp-feature-card">
            <div className="lp-step-num">02</div>
            <h3>Cerveau vectoriel 100 % local</h3>
            <p>
              Chaque article est résumé et transformé en vecteur sémantique (384 dimensions) par{' '}
              <code>all-MiniLM-L6-v2</code> directement dans Chrome, stocké dans une base{' '}
              <code>PostgreSQL + pgvector</code> en WebAssembly.
            </p>
            <div className="lp-feature-foot">Suggestions en ~2 s + Graphe de connaissances</div>
          </article>

          <article className="lp-feature-card">
            <div className="lp-step-num">03</div>
            <h3>Rappels Remember (PC &amp; Mobile)</h3>
            <p>
              Surligne une phrase sur n’importe quel site → clic droit{' '}
              <strong>« Retenir ceci »</strong> (ou ajoute une carte depuis ton téléphone). L’algo{' '}
              <strong>SM-2</strong> te la rappelle à des moments aléatoires dans la journée.
            </p>
            <div className="lp-feature-foot">Nouvel onglet Chrome + Notifications Web Push</div>
          </article>
        </div>
      </section>

      {/* Frontière Vie privée */}
      <section id="privacy-boundary" className="lp-section">
        <div className="lp-section-head">
          <span className="lp-eyebrow">Conçu pour être partagé entre amis</span>
          <h2>Tes navigations restent chez toi. Tes cartes te suivent partout.</h2>
          <p>
            Même en utilisant l’application mobile, ton historique de lecture n’est jamais envoyé
            sur un serveur.
          </p>
        </div>

        <div className="lp-privacy-split">
          <div className="lp-split-box lp-split-local">
            <div className="lp-split-badge local">100 % Local · PC uniquement</div>
            <h3>Stocké dans l’IndexedDB de Chrome</h3>
            <ul>
              <li>✓ Pages web capturées et textes complets extraits</li>
              <li>✓ Résumés automatiques et mots-clés</li>
              <li>✓ Embeddings vectoriels (modèle IA exécuté hors-ligne)</li>
              <li>✓ Graphe de thèmes et statistiques de lecture</li>
            </ul>
          </div>

          <div className="lp-split-box lp-split-cloud">
            <div className="lp-split-badge cloud">Cloud optionnel · Isolé par compte (RLS)</div>
            <h3>Synchronisé uniquement si tu connectes le mobile</h3>
            <ul>
              <li>✦ Uniquement les cartes Remember que tu as choisi de créer</li>
              <li>✦ Ta progression de révision SM-2 (PC ↔ Téléphone)</li>
              <li>✦ Tes plages horaires de notification (ex. 9h–12h, 14h–19h)</li>
              <li>✦ Chaque ami possède son espace privé étanche</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Guide d'installation en 3 étapes */}
      <section id="install" className="lp-section">
        <div className="lp-section-head">
          <span className="lp-eyebrow">Installation &amp; Prise en main</span>
          <h2>Prêt en moins de 2 minutes</h2>
          <p>Aucun outil technique requis : 2 clics sur Chrome, un scan sur ton téléphone.</p>
        </div>

        <div className="lp-install-steps">
          {/* Étape 1 : Chrome */}
          <div className="lp-install-card">
            <div className="lp-install-header">
              <span className="lp-install-badge">Étape 1 · Ordinateur</span>
              <h3>Installer l’extension Chrome</h3>
            </div>
            <p>
              Clique sur le bouton ci-dessous pour ouvrir la fiche officielle sur le{' '}
              <strong>Chrome Web Store</strong>, puis clique sur <strong>« Ajouter à Chrome »</strong>.
              Les mises à jour futures s’installeront automatiquement.
            </p>
            <div className="lp-install-action">
              {hasStoreUrl ? (
                <a
                  href={CHROME_WEBSTORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="lp-btn-primary"
                >
                  ◎ Ouvrir sur le Chrome Web Store →
                </a>
              ) : (
                <div className="lp-pending-store-box">
                  <span className="lp-pending-dot" />
                  <div>
                    <strong>Fiche Chrome Web Store en cours de validation par Google</strong>
                    <p>
                      Le bouton d’installation directe en 2 clics sera activé ici dès validation de
                      la fiche (24 à 72 h). En attendant, tu peux déjà créer ton compte et installer
                      l’app mobile ci-dessous !
                    </p>
                  </div>
                </div>
              )}
            </div>
            <p className="lp-tip">
              💡 <strong>Astuce :</strong> une fois installée, clique sur l’icône puzzle 🧩 en haut à
              droite de Chrome pour épingler <strong>Second Brain</strong> dans ta barre.
            </p>
          </div>

          {/* Étape 2 : Compte */}
          <div className="lp-install-card">
            <div className="lp-install-header">
              <span className="lp-install-badge">Étape 2 · Synchronisation (optionnelle)</span>
              <h3>Créer ton compte personnel</h3>
            </div>
            <p>
              Si tu veux retrouver tes cartes Remember sur ton téléphone et recevoir des rappels
              aléatoires dans la journée :
            </p>
            <ol className="lp-clean-ol">
              <li>
                Ouvre <strong>⚙ Paramètres → Compte &amp; Synchronisation Mobile</strong> dans
                l’extension Chrome (ou ouvre directement l’app mobile).
              </li>
              <li>
                Entre ton email et un mot de passe → <strong>Créer un compte</strong>.
              </li>
              <li>
                Clique sur le lien de confirmation reçu par email : ton PC et ton téléphone sont
                reliés !
              </li>
            </ol>
          </div>

          {/* Étape 3 : Mobile PWA + QR Code */}
          <div className="lp-install-card lp-install-mobile-card">
            <div className="lp-mobile-left">
              <div className="lp-install-header">
                <span className="lp-install-badge">Étape 3 · Smartphone</span>
                <h3>Installer l’app mobile &amp; activer les rappels</h3>
              </div>
              <p>
                Scanne le QR code avec l’appareil photo de ton téléphone (ou ouvre{' '}
                <code>{appUrl}</code>), puis suis les 3 gestes selon ton système :
              </p>

              <div className="lp-platform-switch">
                <button
                  type="button"
                  className={platform === 'ios' ? 'active' : ''}
                  onClick={() => setPlatform('ios')}
                >
                  iPhone (iOS 16.4+)
                </button>
                <button
                  type="button"
                  className={platform === 'android' ? 'active' : ''}
                  onClick={() => setPlatform('android')}
                >
                  Android
                </button>
              </div>

              {platform === 'ios' ? (
                <ol className="lp-clean-ol">
                  <li>
                    Ouvre le lien dans <strong>Safari</strong>, puis appuie sur l’icône{' '}
                    <strong>Partager</strong> (carré avec flèche vers le haut).
                  </li>
                  <li>
                    Choisis <strong>« Sur l’écran d’accueil »</strong> → <strong>Ajouter</strong>{' '}
                    <em>(obligatoire sur iOS pour débloquer les notifications Web Push)</em>.
                  </li>
                  <li>
                    Ouvre l’icône <strong>Remember</strong> depuis ton écran d’accueil, connecte-toi
                    et va dans <strong>Rappels → Activer les notifications</strong>.
                  </li>
                </ol>
              ) : (
                <ol className="lp-clean-ol">
                  <li>
                    Ouvre le lien dans <strong>Chrome</strong> sur Android, puis appuie sur le menu{' '}
                    <strong>⋮</strong> en haut à droite.
                  </li>
                  <li>
                    Appuie sur <strong>« Installer l’application »</strong> (ou{' '}
                    <em>Ajouter à l’écran d’accueil</em>).
                  </li>
                  <li>
                    Lance <strong>Remember</strong>, connecte-toi et va dans{' '}
                    <strong>Rappels → Activer les notifications</strong>.
                  </li>
                </ol>
              )}

              <div className="lp-mobile-btns">
                <button
                  type="button"
                  className="lp-btn-primary"
                  onClick={() => onNavigate('/app')}
                >
                  Ouvrir l’app Remember →
                </button>
                <button
                  type="button"
                  className="lp-btn-secondary"
                  onClick={handleCopyAppUrl}
                >
                  {copiedAppLink ? '✓ Lien copié !' : 'Copier le lien /app'}
                </button>
              </div>
            </div>

            <div className="lp-qr-box">
              <div className="lp-qr-frame">
                <QrCodeSvg value={appUrl} />
              </div>
              <span className="lp-qr-caption">Scanne avec ton téléphone</span>
              <code className="lp-qr-url">/app</code>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <div className="lp-footer-brand">
            <img src="/icons/icon-192.png" alt="" className="lp-footer-logo" />
            <span>Second Brain · v{EXTENSION_VERSION}</span>
          </div>
          <div className="lp-footer-links">
            <button type="button" onClick={() => onNavigate('/app')}>
              Application Remember
            </button>
            <button type="button" onClick={() => onNavigate('/privacy')}>
              Politique de confidentialité
            </button>
            <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">
              Code source (GitHub)
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function QrCodeSvg({ value }: { value: string }) {
  const matrix = useMemo(() => encodeQrMatrix(value), [value]);
  const quiet = 3;
  const size = matrix.length + quiet * 2;

  const pathData = useMemo(() => {
    const parts: string[] = [];
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix.length; c++) {
        if (matrix[r][c]) {
          parts.push(`M${c + quiet} ${r + quiet}h1v1h-1z`);
        }
      }
    }
    return parts.join('');
  }, [matrix]);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width="168"
      height="168"
      role="img"
      aria-label={`QR Code vers ${value}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} rx="2.5" fill="#FFFFFF" />
      <path d={pathData} fill="#0D1117" />
    </svg>
  );
}
