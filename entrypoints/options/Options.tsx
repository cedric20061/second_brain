// entrypoints/options/Options.tsx
import '../../ui/styles/tokens.css';
import { useEffect, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  normalizeDomainPattern,
  type CaptureMode,
  type CaptureSettings,
} from '../../core/settings';
import {
  getSettings,
  saveSettings,
  addDomainToBlacklist,
  removeDomainFromBlacklist,
} from '../../storage/settingsStorage';
import { sendMessage } from '../../messaging/messageTypes';
import {
  getSummarizerEngineInfo,
  type SummarizerEngineInfo,
} from '../../core/indexing/summarize';

const MODE_OPTIONS: Array<{ value: CaptureMode; label: string; desc: string }> = [
  {
    value: 'hybrid',
    label: 'Hybride (recommandé)',
    desc: 'Capture automatiquement les pages qui passent les filtres, tout en permettant de forcer la mémorisation manuellement.',
  },
  {
    value: 'auto',
    label: 'Automatique filtré',
    desc: 'Capture automatiquement uniquement les pages qui respectent les règles d’exclusion, de qualité et de temps de lecture.',
  },
  {
    value: 'manual',
    label: 'Manuel uniquement',
    desc: 'Aucune capture automatique. Mémorise uniquement via le bouton popup, le clic droit ou le raccourci clavier.',
  },
];

export default function Options() {
  const [settings, setSettings] = useState<CaptureSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [newDomain, setNewDomain] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [purgeStatus, setPurgeStatus] = useState<string | null>(null);
  const [summarizerInfo, setSummarizerInfo] = useState<SummarizerEngineInfo | null>(null);

  useEffect(() => {
    getSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
    getSummarizerEngineInfo().then(setSummarizerInfo);
  }, []);

  const flashSaved = () => {
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const update = async (partial: Partial<CaptureSettings>) => {
    const next = await saveSettings(partial);
    setSettings(next);
    flashSaved();
  };

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeDomainPattern(newDomain);
    if (!cleaned) return;
    const next = await addDomainToBlacklist(cleaned);
    setSettings(next);
    setNewDomain('');
    flashSaved();
  };

  const handleRemoveDomain = async (domain: string) => {
    const next = await removeDomainFromBlacklist(domain);
    setSettings(next);
    flashSaved();
  };

  const handleReset = async () => {
    const next = await saveSettings({
      ...DEFAULT_SETTINGS,
      blacklist: [...DEFAULT_SETTINGS.blacklist],
    });
    setSettings(next);
    flashSaved();
  };

  const handlePurgeNow = async () => {
    setPurgeStatus('Purge en cours…');
    const res = await sendMessage({
      type: 'PURGE_OLD_PAGES',
      payload: { retentionDays: settings.retentionDays },
    });
    if (res.type === 'PURGE_OK') {
      setPurgeStatus(
        res.deletedCount > 0
          ? `${res.deletedCount} page${res.deletedCount > 1 ? 's' : ''} supprimée${res.deletedCount > 1 ? 's' : ''}.`
          : 'Aucune page à purger.',
      );
    } else if (res.type === 'ERROR') {
      setPurgeStatus(res.message);
    }
  };

  if (!loaded) {
    return <div style={s.page}><p style={s.muted}>Chargement…</p></div>;
  }

  const autoDisabled = settings.captureMode === 'manual';

  return (
    <div style={s.page}>
      <div style={s.container}>
        <header style={s.header}>
          <div>
            <h1 style={s.title}>◎ Second Brain — Paramètres</h1>
            <p style={s.subtitle}>Configure le filtrage et les règles de capture de ta mémoire locale.</p>
          </div>
          {savedNotice && <span style={s.savedBadge}>✓ Enregistré</span>}
        </header>

        {/* 1. Mode de capture */}
        <section style={s.card}>
          <h2 style={s.sectionTitle}>Mode de capture</h2>
          <div style={s.modeList}>
            {MODE_OPTIONS.map((opt) => {
              const active = settings.captureMode === opt.value;
              return (
                <label
                  key={opt.value}
                  style={{
                    ...s.modeItem,
                    borderColor: active ? 'var(--accent)' : 'var(--border)',
                    background: active ? 'var(--accent-glow)' : 'var(--bg-base)',
                  }}
                >
                  <input
                    type="radio"
                    name="captureMode"
                    checked={active}
                    onChange={() => update({ captureMode: opt.value })}
                    style={s.radio}
                  />
                  <div>
                    <div style={s.modeLabel}>{opt.label}</div>
                    <div style={s.modeDesc}>{opt.desc}</div>
                  </div>
                </label>
              );
            })}
          </div>
          <p style={s.hint}>
            Raccourci de capture manuelle : <code style={s.code}>Alt+Shift+S</code> (modifiable dans{' '}
            <code style={s.code}>chrome://extensions/shortcuts</code>) ou clic droit « Mémoriser cette page ».
          </p>
        </section>

        {/* 2. Seuils de capture automatique */}
        <section style={{ ...s.card, opacity: autoDisabled ? 0.5 : 1 }}>
          <h2 style={s.sectionTitle}>Seuils de capture automatique</h2>
          <p style={s.sectionDesc}>
            Une page n’est capturée automatiquement que si tous ces critères sont remplis.
          </p>

          <div style={s.grid}>
            <label style={s.field}>
              <span style={s.fieldLabel}>Temps de lecture minimum (secondes)</span>
              <input
                type="number"
                min={0}
                max={600}
                disabled={autoDisabled}
                value={settings.minReadTimeSeconds}
                onChange={(e) => update({ minReadTimeSeconds: Number(e.target.value) })}
                style={s.input}
              />
            </label>

            <label style={s.field}>
              <span style={s.fieldLabel}>Scroll minimum (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                disabled={autoDisabled}
                value={settings.minScrollPercent}
                onChange={(e) => update({ minScrollPercent: Number(e.target.value) })}
                style={s.input}
              />
            </label>

            <label style={s.field}>
              <span style={s.fieldLabel}>Nombre de mots minimum</span>
              <input
                type="number"
                min={0}
                max={5000}
                step={50}
                disabled={autoDisabled}
                value={settings.minWordCount}
                onChange={(e) => update({ minWordCount: Number(e.target.value) })}
                style={s.input}
              />
            </label>
          </div>
        </section>

        {/* 3. Exclusions automatiques */}
        <section style={s.card}>
          <label style={s.toggleRow}>
            <div>
              <h2 style={{ ...s.sectionTitle, marginBottom: 4 }}>Exclusions automatiques</h2>
              <p style={s.sectionDesc}>
                Ignore automatiquement les IP privées, <code>localhost</code>, intranets (<code>*.local</code>,{' '}
                <code>*.intra</code>), pages de connexion, webmails, messageries, outils SaaS (Google Docs, Notion,
                Figma…) et pages de résultats de recherche.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.enableSystemExclusions}
              onChange={(e) => update({ enableSystemExclusions: e.target.checked })}
              style={s.checkbox}
            />
          </label>
        </section>

        {/* 4. Liste noire de domaines */}
        <section style={s.card}>
          <h2 style={s.sectionTitle}>Liste noire de domaines</h2>
          <p style={s.sectionDesc}>
            Ces domaines (et leurs sous-domaines) ne seront jamais capturés automatiquement. Tu peux aussi utiliser un
            motif comme <code style={s.code}>*.intranet.ecole.fr</code>.
          </p>

          <form onSubmit={handleAddDomain} style={s.addRow}>
            <input
              type="text"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              placeholder="ex. sharemycode.fr ou intranet.mon-ecole.fr"
              style={{ ...s.input, flex: 1 }}
            />
            <button type="submit" style={s.primaryBtn}>Ajouter</button>
          </form>

          {settings.blacklist.length === 0 ? (
            <p style={s.muted}>Aucun domaine dans la liste noire.</p>
          ) : (
            <ul style={s.domainList}>
              {settings.blacklist.map((domain) => (
                <li key={domain} style={s.domainItem}>
                  <span style={s.domainText}>{domain}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveDomain(domain)}
                    style={s.removeBtn}
                    title={`Retirer ${domain}`}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 5. Rétention automatique */}
        <section style={s.card}>
          <h2 style={s.sectionTitle}>Rétention automatique</h2>
          <p style={s.sectionDesc}>
            Purge automatiquement chaque jour les pages non épinglées qui n’ont pas été consultées ni revisitées
            depuis le délai choisi. Mettre <code style={s.code}>0</code> pour désactiver la purge automatique.
          </p>
          <div style={s.addRow}>
            <label style={{ ...s.field, maxWidth: 220 }}>
              <span style={s.fieldLabel}>Durée de conservation (jours)</span>
              <input
                type="number"
                min={0}
                max={3650}
                value={settings.retentionDays}
                onChange={(e) => update({ retentionDays: Number(e.target.value) })}
                style={s.input}
              />
            </label>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
              <button
                type="button"
                onClick={handlePurgeNow}
                disabled={settings.retentionDays === 0}
                style={{ ...s.secondaryBtn, opacity: settings.retentionDays === 0 ? 0.5 : 1 }}
              >
                Purger maintenant
              </button>
              {purgeStatus && <span style={s.muted}>{purgeStatus}</span>}
            </div>
          </div>
        </section>

        {/* 6. Moteur de résumé */}
        <section style={s.card}>
          <div style={s.engineHeader}>
            <h2 style={{ ...s.sectionTitle, marginBottom: 0 }}>Moteur de résumé local</h2>
            {summarizerInfo && (
              <span
                style={{
                  ...s.engineBadge,
                  ...(summarizerInfo.engine === 'chrome-gemini-nano'
                    ? s.engineBadgeGemini
                    : s.engineBadgeMinilm),
                }}
              >
                {summarizerInfo.engine === 'chrome-gemini-nano'
                  ? 'Gemini Nano (navigateur)'
                  : 'Embeddings MiniLM'}
              </span>
            )}
          </div>
          {!summarizerInfo ? (
            <p style={{ ...s.muted, marginTop: 8 }}>Détection du moteur de résumé…</p>
          ) : summarizerInfo.engine === 'chrome-gemini-nano' ? (
            <p style={{ ...s.sectionDesc, marginTop: 8, marginBottom: 0 }}>
              Ton navigateur donne accès à l’API <code style={s.code}>Summarizer</code> (Gemini Nano en local). Les
              résumés sont générés automatiquement par ce modèle intégré, sans quitter ta machine.
            </p>
          ) : (
            <p style={{ ...s.sectionDesc, marginTop: 8, marginBottom: 0 }}>
              L’API <code style={s.code}>Summarizer</code> (Gemini Nano) n’est pas disponible sur ce navigateur (statut
              : <code style={s.code}>{summarizerInfo.chromeApiStatus}</code>). Second Brain utilise donc le{' '}
              <strong>résumé extractif par embeddings (MiniLM)</strong> pour sélectionner localement les 3 phrases les
              plus représentatives de chaque page.
            </p>
          )}
        </section>

        <footer style={s.footer}>
          <button type="button" onClick={handleReset} style={s.secondaryBtn}>
            Réinitialiser les valeurs par défaut
          </button>
        </footer>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    background: 'var(--bg-base)',
    color: 'var(--text-primary)',
    padding: '32px 20px',
  },
  container: {
    maxWidth: 680,
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  title: { fontSize: 18, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 },
  subtitle: { fontSize: 13, color: 'var(--text-secondary)' },
  savedBadge: {
    fontSize: 12,
    color: 'var(--success)',
    background: 'rgba(63, 185, 80, 0.12)',
    border: '1px solid rgba(63, 185, 80, 0.3)',
    padding: '4px 10px',
    borderRadius: 'var(--radius-sm)',
  },
  card: {
    background: 'var(--bg-surface)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
    padding: 18,
  },
  sectionTitle: { fontSize: 14, fontWeight: 600, marginBottom: 8, color: 'var(--text-primary)' },
  sectionDesc: { fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12, lineHeight: 1.5 },
  modeList: { display: 'flex', flexDirection: 'column', gap: 8 },
  modeItem: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
    padding: '10px 12px',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    cursor: 'pointer',
  },
  radio: { marginTop: 3, accentColor: 'var(--accent)' },
  modeLabel: { fontSize: 13, fontWeight: 500, color: 'var(--text-primary)', marginBottom: 2 },
  modeDesc: { fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 },
  hint: { fontSize: 11, color: 'var(--text-muted)', marginTop: 10 },
  code: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    background: 'var(--bg-base)',
    padding: '1px 5px',
    borderRadius: 3,
    color: 'var(--text-secondary)',
  },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 },
  field: { display: 'flex', flexDirection: 'column', gap: 6 },
  fieldLabel: { fontSize: 12, color: 'var(--text-secondary)' },
  input: {
    background: 'var(--bg-base)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-primary)',
    padding: '8px 10px',
    fontSize: 13,
    fontFamily: 'var(--font-ui)',
    outline: 'none',
  },
  toggleRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    cursor: 'pointer',
  },
  checkbox: { width: 16, height: 16, marginTop: 4, accentColor: 'var(--accent)', flexShrink: 0 },
  addRow: { display: 'flex', gap: 8, marginBottom: 12 },
  primaryBtn: {
    background: 'var(--accent)',
    color: '#fff',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    padding: '8px 14px',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  secondaryBtn: {
    background: 'none',
    color: 'var(--text-secondary)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    padding: '7px 14px',
    fontSize: 12,
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  },
  domainList: { listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 },
  domainItem: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '6px 10px',
    background: 'var(--bg-base)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
  },
  domainText: { fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-primary)' },
  removeBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontSize: 12,
    padding: '2px 6px',
  },
  muted: { fontSize: 12, color: 'var(--text-muted)' },
  engineHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  engineBadge: {
    fontSize: 11,
    fontFamily: 'var(--font-mono)',
    padding: '3px 8px',
    borderRadius: 'var(--radius-sm)',
    border: '1px solid var(--border)',
  },
  engineBadgeGemini: {
    color: 'var(--success)',
    background: 'rgba(63, 185, 80, 0.12)',
    borderColor: 'rgba(63, 185, 80, 0.35)',
  },
  engineBadgeMinilm: {
    color: 'var(--accent)',
    background: 'var(--accent-dim)',
    borderColor: 'rgba(124, 106, 247, 0.4)',
  },
  footer: { display: 'flex', justifyContent: 'flex-end', marginTop: 4 },
};
