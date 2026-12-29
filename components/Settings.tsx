'use client';

import { Download } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import './settings.css';

type Appearance = 'system' | 'light' | 'dark';
type SettingsData = {
  configured: boolean;
  hevy: { completed?: string; count?: number; error?: string } | null;
  snapshot: { id: string; created: string } | null;
  lastCopy: { id: string; completed: string } | null;
  waiting: number;
  backupError: string | null;
};
type Task = 'key' | 'hevy' | 'forget';
type Notice = { section: 'hevy'; text: string; error?: boolean };

const scopeOptions = [
  ['journal', 'Journal text'], ['money', 'Money'], ['meals', 'Meals'],
  ['health', 'Health and exercise'], ['notes', 'Notes, dreams and accomplishments'],
  ['all', 'All entries'],
] as const;
const appearanceOptions = ['system', 'light', 'dark'] as const;
const numbers = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 6 });
const timestamps = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Sydney',
});

function formatTimestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : timestamps.format(date);
}

function countLabel(count: number, singular: string, plural = singular + 's') {
  return `${numbers.format(count)} ${count === 1 ? singular : plural}`;
}

async function responseJson<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof payload?.error === 'string' ? payload.error : 'The server could not complete this request.');
  }
  if (payload === null) throw new Error('The server returned an unreadable response.');
  return payload as T;
}

export default function Settings({ onClose, refresh, onTrash }: { onTrash: () => void; onClose: () => void; refresh: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<Appearance>('system');
  const [data, setData] = useState<SettingsData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadError('');
    try {
      const response = await fetch('/api/settings', { cache: 'no-store', signal });
      setData(await responseJson<SettingsData>(response));
    } catch (error) {
      if (!signal?.aborted) setLoadError(error instanceof TypeError ? 'Settings are unavailable. Check your connection.' : (error as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!dialog.current?.open) {
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.current?.showModal();
    }
    let saved: string | null = null;
    try { saved = localStorage.getItem('appearance'); } catch { /* Storage may be blocked. */ }
    if (saved === 'light' || saved === 'dark') setMode(saved);

    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function changeAppearance(next: Appearance) {
    setMode(next);
    document.documentElement.dataset.mode = next;
    try { localStorage.setItem('appearance', next); } catch { /* Apply it for this visit. */ }
  }

  function close() {
    onClose();
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  async function run(action: Task, path: string, body: object, success: string) {
    if (task) return;
    const section = 'hevy';
    setTask(action);
    setNotice(null);
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      await responseJson(response);
      setNotice({ section, text: success });
    } catch (error) {
      setNotice({ section, text: error instanceof TypeError ? 'Check your connection and try again.' : (error as Error).message, error: true });
    } finally {
      await Promise.allSettled([load(), refresh()]);
      setTask(null);
    }
  }

  function configure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const key = String(new FormData(form).get('key') ?? '').trim();
    if (!key || task) return;
    form.reset();
    void run('key', '/api/hevy', { key }, 'Hevy key saved and workouts synced.');
  }

  const invalidRange = Boolean(from && to && from > to);

  return <dialog ref={dialog} className="life-settings" aria-labelledby="settings-heading" onClose={close}>
    <header className="settings-header">
      <span className="settings-grip" aria-hidden="true" />
      <div>
        <h2 id="settings-heading">Settings</h2>
        <button className="settings-action" type="button" autoFocus onClick={() => dialog.current?.close()}>Done</button>
      </div>
    </header>
    <div className="settings-scroll">
      {loadError && <div className="settings-message">
        <p role="alert">{loadError}</p>
        <button className="settings-action" type="button" onClick={() => void load()}>Retry</button>
      </div>}
      <section className="settings-section">
        <button className="settings-action" onClick={onTrash}>Trash</button>
        <p className="settings-note">Restore deleted entries and photos for 30 days.</p>
      </section>
      <section className="settings-section" aria-labelledby="settings-appearance">
        <h3 id="settings-appearance">Appearance</h3>
        <div className="segments settings-appearance" role="group" aria-labelledby="settings-appearance">
          {appearanceOptions.map((choice) =>
            <button key={choice} type="button" aria-pressed={mode === choice} onClick={() => changeAppearance(choice)}>{readable(choice)}</button>)}
        </div>
      </section>
      <section className="settings-section" aria-labelledby="settings-hevy">
        <h3 id="settings-hevy">Hevy workouts</h3>
        <p className="settings-note">Your Hevy API key is stored on the Life Log server. Workout sync runs hourly.</p>
        {data && <>
          <dl className="settings-status-list">
            <div><dt>Status</dt><dd>{data.configured ? 'Configured' : 'Key required'}</dd></div>
            <div><dt>Last sync</dt><dd>{data.hevy?.completed ? formatTimestamp(data.hevy.completed) : 'None yet'}</dd></div>
            {typeof data.hevy?.count === 'number' && <div><dt>Workouts synced</dt><dd>{numbers.format(data.hevy.count)}</dd></div>}
          </dl>
          {data.hevy?.error && <p className="settings-message">Last sync issue. {data.hevy.error}</p>}
          <form className="settings-key-form" onSubmit={configure}>
            <label className="settings-field">
              {data.configured ? 'Replace Hevy API key' : 'Hevy API key'}
              <input name="key" type="password" autoComplete="new-password" autoCapitalize="none"
                spellCheck={false} placeholder="Enter key" minLength={8} maxLength={512} required disabled={task !== null} />
            </label>
            <button className="settings-action" type="submit" disabled={task !== null}>{task === 'key' ? 'Syncing…' : 'Save and sync'}</button>
          </form>
          {data.configured && <div className="settings-actions">
            <button className="settings-action" type="button" disabled={task !== null}
              onClick={() => void run('hevy', '/api/hevy', {}, 'Hevy workouts synced.')}>{task === 'hevy' ? 'Syncing…' : 'Sync now'}</button>
            <button className="settings-action" type="button" disabled={task !== null}
              onClick={() => void run('forget', '/api/hevy', { forget: true }, 'Saved Hevy key removed.')}>{task === 'forget' ? 'Removing…' : 'Forget saved key'}</button>
          </div>}
        </>}
        {notice?.section === 'hevy' && <p className="settings-message" role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      </section>
      <section className="settings-section" aria-labelledby="settings-export">
        <h3 id="settings-export">Export</h3>
        <form action="/api/export" method="get">
          <label className="settings-field">Include
            <select name="scope" defaultValue="journal">
              {scopeOptions.map(([scope, label]) => <option key={scope} value={scope}>{label}</option>)}
            </select>
          </label>
          <div className="settings-date-range">
            <label className="settings-field">From
              <input type="date" name="from" max={to || undefined} value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className="settings-field">To
              <input type="date" name="to" min={from || undefined} value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
          </div>
          {invalidRange && <p className="settings-message" role="alert">Choose an end date on or after the start date.</p>}
          <button className="settings-action" type="submit" disabled={invalidRange}><Download size={17} aria-hidden="true" /> Download JSON</button>
        </form>
        <a className="settings-action settings-archive" href="/api/full" download><Download size={17} aria-hidden="true" /> Download full ZIP</a>
        <p className="settings-note">The ZIP includes entries and photos.</p>
      </section>
      <section className="settings-section" aria-labelledby="settings-backup">
        <h3 id="settings-backup">Backups</h3>
        {data && <>
          <dl className="settings-status-list">
            <div><dt>Latest snapshot</dt><dd>{data.snapshot ? formatTimestamp(data.snapshot.created) : 'None yet'}</dd></div>
            <div><dt>Last confirmed copy</dt><dd>{data.lastCopy ? formatTimestamp(data.lastCopy.completed) : 'None yet'}</dd></div>
            <div><dt>Waiting to copy</dt><dd>{countLabel(data.waiting, 'snapshot')}</dd></div>
          </dl>
          {data.backupError && <p className="settings-message">Last backup issue. {data.backupError}</p>}
        </>}
        {!data && !loadError && <p className="settings-note" role="status">Loading server settings…</p>}
      </section>
    </div>
  </dialog>;
}
function readable(key: string) {
  const words = key.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
