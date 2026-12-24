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
  DEFAULT_REMINDER_SETTINGS,
  type ReminderSettings,
} from '../../core/remember/scheduler';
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
import type { SyncStatus } from '../../storage/supabaseSync';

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
  const [reminderStatus, setReminderStatus] = useState<{
    sentToday: number;
    maxPerDay: number;
    nextScheduledAt: number | null;
  } | null>(null);
  const [testReminderMsg, setTestReminderMsg] = useState<string | null>(null);
  const [newWinStart, setNewWinStart] = useState(19);
  const [newWinEnd, setNewWinEnd] = useState(21);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  const refreshSyncStatus = () => {
    sendMessage({ type: 'GET_SYNC_STATUS' })
      .then((res) => {
        if (res.type === 'SYNC_STATUS_DATA') setSyncStatus(res.status);
      })
      .catch(() => {});
  };

  const refreshReminderStatus = () => {
    sendMessage({ type: 'GET_REMINDER_STATUS' })
      .then((res) => {
        if (res.type === 'REMINDER_STATUS') {
          setReminderStatus({
            sentToday: res.sentToday,
            maxPerDay: res.maxPerDay,
            nextScheduledAt: res.nextScheduledAt,
          });
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    getSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
    getSummarizerEngineInfo().then(setSummarizerInfo);
    refreshReminderStatus();
    refreshSyncStatus();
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

  const updateReminders = async (partial: Partial<ReminderSettings>) => {
    const next = await saveSettings({
      reminders: { ...settings.reminders, ...partial },
    });
    setSettings(next);
    flashSaved();
    window.setTimeout(refreshReminderStatus, 150);
  };

  const handleAddWindow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newWinEnd <= newWinStart) return;
    await updateReminders({
      windows: [...settings.reminders.windows, { startHour: newWinStart, endHour: newWinEnd }],
    });
  };

  const handleRemoveWindow = async (index: number) => {
    await updateReminders({
      windows: settings.reminders.windows.filter((_, i) => i !== index),
    });
  };

  const handleTestReminder = async () => {
    setTestReminderMsg('Envoi en cours…');
    const res = await sendMessage({ type: 'TRIGGER_TEST_REMINDER' });
    if (res.type === 'REMINDER_TEST_OK') {
      setTestReminderMsg(res.message);
    } else if (res.type === 'ERROR') {
      setTestReminderMsg(res.message);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy || !authEmail.trim() || !authPassword) return;
    setAuthBusy(true);
    setAuthFeedback(null);

    const res = await sendMessage({
      type: authMode === 'signin' ? 'AUTH_SIGN_IN' : 'AUTH_SIGN_UP',
      payload: { email: authEmail.trim(), password: authPassword },
    });

    setAuthBusy(false);
    if (res.type === 'SYNC_STATUS_DATA') {
      setSyncStatus(res.status);
      if (res.status.connected) {
        setAuthPassword('');
      }
      if (res.notice) {
        setAuthFeedback({ text: res.notice, isError: false });
      }
    } else if (res.type === 'ERROR') {
      setAuthFeedback({ text: res.message, isError: true });
    }
  };

  const handleManualSync = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthFeedback(null);
    const res = await sendMessage({ type: 'SYNC_CARDS' });
    setAuthBusy(false);
    if (res.type === 'SYNC_STATUS_DATA') {
      setSyncStatus(res.status);
      setAuthFeedback(
        res.status.lastError
          ? { text: res.status.lastError, isError: true }
          : { text: 'Synchronisation terminée.', isError: false },
      );
    } else if (res.type === 'ERROR') {
      setAuthFeedback({ text: res.message, isError: true });
    }
  };

  const handleSignOut = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthFeedback(null);
    const res = await sendMessage({ type: 'AUTH_SIGN_OUT' });
    setAuthBusy(false);
    if (res.type === 'SYNC_STATUS_DATA') {
      setSyncStatus(res.status);
      setAuthFeedback({ text: 'Compte déconnecté (tes cartes locales sont conservées).', isError: false });
    }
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
      reminders: {
        ...DEFAULT_REMINDER_SETTINGS,
        windows: DEFAULT_REMINDER_SETTINGS.windows.map((w) => ({ ...w })),
      },
    });
    setSettings(next);
    flashSaved();
    window.setTimeout(refreshReminderStatus, 150);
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

        {/* 6. Rappels Remember (V3) */}
        <section style={s.card}>
          <label style={s.toggleRow}>
            <div>
              <h2 style={{ ...s.sectionTitle, marginBottom: 4 }}>Rappels Remember</h2>
              <p style={s.sectionDesc}>
                Fait remonter tes cartes dues à des moments pseudo-aléatoires dans tes plages horaires, via
                notifications système (avec boutons <em>Je savais</em> / <em>J’avais oublié</em>) et/ou sur la page
                Nouvel onglet.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.reminders.enabled}
              onChange={(e) => updateReminders({ enabled: e.target.checked })}
              style={s.checkbox}
            />
          </label>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              opacity: settings.reminders.enabled ? 1 : 0.45,
            }}
          >
            <div style={s.channelList}>
              <label style={s.channelRow}>
                <input
                  type="checkbox"
                  disabled={!settings.reminders.enabled}
                  checked={settings.reminders.notificationsEnabled}
                  onChange={(e) => updateReminders({ notificationsEnabled: e.target.checked })}
                  style={s.checkboxSmall}
                />
                <span>Notifications système Chrome (avec révision directe en un clic)</span>
              </label>

              <label style={s.channelRow}>
                <input
                  type="checkbox"
                  disabled={!settings.reminders.enabled}
                  checked={settings.reminders.newTabCardEnabled}
                  onChange={(e) => updateReminders({ newTabCardEnabled: e.target.checked })}
                  style={s.checkboxSmall}
                />
                <span>Afficher une carte à réviser sur la page Nouvel onglet</span>
              </label>
            </div>

            <div style={s.grid}>
              <label style={s.field}>
                <span style={s.fieldLabel}>Notifications max par jour</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  disabled={!settings.reminders.enabled || !settings.reminders.notificationsEnabled}
                  value={settings.reminders.maxPerDay}
                  onChange={(e) => updateReminders({ maxPerDay: Number(e.target.value) })}
                  style={s.input}
                />
              </label>

              <label style={s.field}>
                <span style={s.fieldLabel}>Écart minimum entre rappels (min)</span>
                <input
                  type="number"
                  min={5}
                  max={480}
                  step={5}
                  disabled={!settings.reminders.enabled || !settings.reminders.notificationsEnabled}
                  value={settings.reminders.minGapMinutes}
                  onChange={(e) => updateReminders({ minGapMinutes: Number(e.target.value) })}
                  style={s.input}
                />
              </label>
            </div>

            {/* Plages horaires autorisées */}
            <div>
              <span style={s.fieldLabel}>Plages horaires autorisées</span>
              {settings.reminders.windows.length === 0 ? (
                <p style={{ ...s.muted, marginTop: 6 }}>
                  Aucune plage horaire : les notifications automatiques sont en pause.
                </p>
              ) : (
                <ul style={{ ...s.domainList, marginTop: 6, marginBottom: 8 }}>
                  {settings.reminders.windows.map((w, idx) => (
                    <li key={`${w.startHour}-${w.endHour}`} style={s.domainItem}>
                      <span style={s.domainText}>
                        {formatHour(w.startHour)} → {formatHour(w.endHour)}
                      </span>
                      <button
                        type="button"
                        disabled={!settings.reminders.enabled}
                        onClick={() => handleRemoveWindow(idx)}
                        style={s.removeBtn}
                        title="Supprimer cette plage"
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={handleAddWindow} style={s.windowForm}>
                <span style={s.muted}>De</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  disabled={!settings.reminders.enabled}
                  value={newWinStart}
                  onChange={(e) => setNewWinStart(Number(e.target.value))}
                  style={{ ...s.input, width: 68 }}
                />
                <span style={s.muted}>h à</span>
                <input
                  type="number"
                  min={1}
                  max={24}
                  disabled={!settings.reminders.enabled}
                  value={newWinEnd}
                  onChange={(e) => setNewWinEnd(Number(e.target.value))}
                  style={{ ...s.input, width: 68 }}
                />
                <span style={s.muted}>h</span>
                <button
                  type="submit"
                  disabled={!settings.reminders.enabled || newWinEnd <= newWinStart}
                  style={{
                    ...s.secondaryBtn,
                    opacity: !settings.reminders.enabled || newWinEnd <= newWinStart ? 0.5 : 1,
                  }}
                >
                  + Ajouter plage
                </button>
              </form>
            </div>

            {/* Statut & test immédiat */}
            <div style={s.reminderFooter}>
              <div style={s.reminderMeta}>
                {reminderStatus && (
                  <>
                    <span>
                      Aujourd’hui :{' '}
                      <code style={s.code}>
                        {reminderStatus.sentToday} / {reminderStatus.maxPerDay}
                      </code>
                    </span>
                    <span>
                      Prochain rappel :{' '}
                      <code style={s.code}>
                        {reminderStatus.nextScheduledAt
                          ? formatScheduledTime(reminderStatus.nextScheduledAt)
                          : 'aucun'}
                      </code>
                    </span>
                  </>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleTestReminder}
                  style={s.secondaryBtn}
                >
                  Tester une notification
                </button>
                {testReminderMsg && <span style={s.muted}>{testReminderMsg}</span>}
              </div>
            </div>
          </div>
        </section>

        {/* 7. Compte & Synchronisation Mobile (V3.2) */}
        <section style={s.card}>
          <div style={s.engineHeader}>
            <h2 style={{ ...s.sectionTitle, marginBottom: 0 }}>Compte & Synchronisation Mobile</h2>
            {syncStatus && (
              <span
                style={{
                  ...s.engineBadge,
                  ...(syncStatus.connected ? s.engineBadgeGemini : s.engineBadgeMinilm),
                }}
              >
                {syncStatus.connected ? 'Synchronisé' : 'Local uniquement'}
              </span>
            )}
          </div>
          <p style={{ ...s.sectionDesc, marginTop: 8 }}>
            Optionnel : connecte un compte pour synchroniser tes <strong>cartes Remember</strong> et tes{' '}
            <strong>plages de rappels</strong> avec l’application mobile. Ton historique de navigation, tes pages et
            tes embeddings restent 100 % locaux dans Chrome.
          </p>

          {syncStatus && !syncStatus.configured ? (
            <p style={s.muted}>
              Configuration cloud absente (<code style={s.code}>VITE_SUPABASE_URL</code> /{' '}
              <code style={s.code}>VITE_SUPABASE_PUBLISHABLE_KEY</code>).
            </p>
          ) : syncStatus?.connected ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={s.reminderMeta}>
                <span>
                  Compte : <code style={s.code}>{syncStatus.email}</code>
                </span>
                <span>
                  Dernière sync :{' '}
                  <code style={s.code}>
                    {syncStatus.lastSyncedAt ? formatSyncTime(syncStatus.lastSyncedAt) : 'jamais'}
                  </code>
                </span>
                {syncStatus.pendingCount > 0 && (
                  <span>
                    En attente : <code style={s.code}>{syncStatus.pendingCount}</code>
                  </span>
                )}
              </div>

              {syncStatus.lastError && (
                <p style={{ fontSize: 12, color: 'var(--error)' }}>{syncStatus.lastError}</p>
              )}
              {authFeedback && (
                <p
                  style={{
                    fontSize: 12,
                    color: authFeedback.isError ? 'var(--error)' : 'var(--success)',
                  }}
                >
                  {authFeedback.text}
                </p>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleManualSync}
                  style={s.primaryBtn}
                >
                  {authBusy ? 'Synchronisation…' : '↻ Synchroniser maintenant'}
                </button>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleSignOut}
                  style={s.secondaryBtn}
                >
                  Se déconnecter
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setAuthFeedback(null);
                  }}
                  style={{
                    ...s.secondaryBtn,
                    borderColor: authMode === 'signin' ? 'var(--accent)' : 'var(--border)',
                    color: authMode === 'signin' ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  Se connecter
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setAuthFeedback(null);
                  }}
                  style={{
                    ...s.secondaryBtn,
                    borderColor: authMode === 'signup' ? 'var(--accent)' : 'var(--border)',
                    color: authMode === 'signup' ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  Créer un compte
                </button>
              </div>

              <div style={s.grid}>
                <label style={s.field}>
                  <span style={s.fieldLabel}>Adresse email</span>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="toi@exemple.fr"
                    style={s.input}
                  />
                </label>

                <label style={s.field}>
                  <span style={s.fieldLabel}>Mot de passe (min. 6 caractères)</span>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                    style={s.input}
                  />
                </label>
              </div>

              {authFeedback && (
                <p
                  style={{
                    fontSize: 12,
                    color: authFeedback.isError ? 'var(--error)' : 'var(--success)',
                  }}
                >
                  {authFeedback.text}
                </p>
              )}

              <div>
                <button type="submit" disabled={authBusy} style={s.primaryBtn}>
                  {authBusy
                    ? 'Chargement…'
                    : authMode === 'signin'
                      ? 'Se connecter et synchroniser'
                      : 'Créer le compte'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* 8. Moteur de résumé */}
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
  channelList: { display: 'flex', flexDirection: 'column', gap: 8 },
  channelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
    color: 'var(--text-primary)',
    cursor: 'pointer',
  },
  checkboxSmall: { width: 14, height: 14, accentColor: 'var(--accent)', flexShrink: 0 },
  windowForm: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginTop: 6,
  },
  reminderFooter: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    paddingTop: 10,
    borderTop: '1px solid var(--border)',
  },
  reminderMeta: {
    display: 'flex',
    gap: 16,
    flexWrap: 'wrap',
    fontSize: 12,
    color: 'var(--text-secondary)',
  },
};

function formatHour(h: number): string {
  return `${String(h).padStart(2, '0')}h00`;
}

function formatScheduledTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `aujourd’hui à ${time}` : `demain à ${time}`;
}

function formatSyncTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'inconnue';
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
