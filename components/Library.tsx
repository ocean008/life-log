'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Check, ChevronLeft, ChevronRight, ImagePlus, Trash2 } from 'lucide-react';
import { preparePhoto, type PreparedPhoto, type useLog } from '@/lib/client';
import type { Entry } from '@/lib/types';
import { dayPhotos, EntryPhoto, photoURL } from './Records';
import { dateLabel, shortDate } from './log-dates';
import './library.css';

type Log = ReturnType<typeof useLog>;
export type LibraryView = { view: 'gallery'; date: string; id: string } | { view: 'all' | 'trash' | 'conflicts' };

function Summary({entry}: {entry: Entry}) {
  const src = photoURL(entry);
  return <div className="entry-summary">
    {src && <EntryPhoto key={src} src={src} />}
    <div>
      <strong>{entry.meal || entry.category || entry.kind} · {dateLabel(entry.date, shortDate)}</strong>
      {entry.text && <p>{entry.text}</p>}
      <p>{[entry.direction, entry.currency, entry.amount, entry.kg != null && entry.kg + ' kg',
        entry.kcal != null && entry.kcal + ' kcal', entry.deletedAt && 'In Trash', entry.coverAt && 'Cover selected']
        .filter(value => value !== false && value != null).join(' ')}</p>
    </div>
  </div>;
}

export default function Library({ initial, log, onClose, onEdit }: {
  initial: LibraryView; log: Log; onClose: () => void; onEdit: (entry: Entry) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const start = useRef<number | null>(null);
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<(PreparedPhoto & { date: string; makeCover: boolean }) | null>(null);
  const [removing, setRemoving] = useState(false);
  const photos = log.entries.filter(entry => photoURL(entry));
  const day = view.view === 'gallery' ? dayPhotos(photos.filter(e => e.date === view.date)) : [];
  const selected = view.view === 'gallery' ? day.find(e => e.id === view.id) ?? day[0] : undefined;
  const index = selected ? day.indexOf(selected) : -1;
  const title = view.view === 'all' ? 'All photos' : view.view === 'trash' ? 'Trash' :
    view.view === 'gallery' ? dateLabel(view.date, shortDate) : 'Choose a version';

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function go(next: LibraryView) {
    if (busy || preview) return;
    setMessage('');
    setRemoving(false);
    setView(next);
    dialog.current?.scrollTo(0, 0);
  }

  function show(entry: Entry) {
    go({view:'gallery', date:entry.date, id:entry.id});
  }

  function step(delta: number) {
    if (day.length > 1) show(day[(index + delta + day.length) % day.length]);
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await work(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  function pick(file: File | undefined, retake: boolean) {
    if (!file || view.view !== 'gallery') return;
    void run(async () => {
      const result = await preparePhoto(file);
      setPreview({...result, date:view.date, makeCover:retake && index === 0});
    });
  }

  return <dialog ref={dialog} className="library" aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) preview ? setPreview(null) : onClose(); }}
    onKeyDown={event => {
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    }}>
    <header>
      {view.view === 'gallery' && !preview && <button disabled={busy} onClick={() => go({view:'all'})}>All photos</button>}
      <h2>{title}</h2>
      <button disabled={busy} onClick={() => preview ? setPreview(null) : onClose()}>{preview ? 'Cancel' : 'Done'}</button>
    </header>
    {message && <p role="status">{message}</p>}
    {busy && <p role="status">Working…</p>}
    {view.view === 'all' && <div className="photo-grid">
      {!photos.length && <p>No photos yet.</p>}
      {photos.map(entry => <button key={entry.id} onClick={() => show(entry)}>
        <EntryPhoto key={photoURL(entry)} src={photoURL(entry)!} />
        <span>{dateLabel(entry.date, shortDate)}</span>
      </button>)}
    </div>}
    {view.view === 'gallery' && (preview ? <>
      <img className="full-photo" alt="New photo preview" src={preview.dataUrl} />
      <div className="library-actions">
        <span>{preview.bytes.toLocaleString('en-AU')} bytes</span>
        <button disabled={busy} onClick={() => run(async () => {
          const id = await log.save({kind:'recap', date:preview.date, photoData:preview.dataUrl, makeCover:preview.makeCover});
          setPreview(null);
          setView({view:'gallery', date:preview.date, id});
          setMessage('Photo added');
        })}>Save photo</button>
      </div>
    </> : <>
      {selected ? <>
        <div className="viewer" onTouchStart={e => { start.current = e.touches[0].clientX; }}
          onTouchEnd={e => {
            if (start.current === null) return;
            const dx = e.changedTouches[0].clientX - start.current;
            if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
            start.current = null;
          }}>
          <EntryPhoto key={photoURL(selected)} className="full-photo" src={photoURL(selected)!} />
        </div>
        <div className="library-actions">
          <button disabled={day.length < 2 || busy} aria-label="Previous photo" onClick={() => step(-1)}><ChevronLeft /></button>
          <span>{index + 1} of {day.length}</span>
          <button disabled={day.length < 2 || busy} aria-label="Next photo" onClick={() => step(1)}><ChevronRight /></button>
        </div>
        {selected.text && <p className="photo-caption">{selected.text}</p>}
        {day.length > 1 && <div className="filmstrip">
          {day.map((entry,i) => <button key={entry.id} aria-label={'Photo ' + (i+1)} aria-pressed={selected.id === entry.id} onClick={() => show(entry)}>
            <EntryPhoto key={photoURL(entry)} src={photoURL(entry)!} />
          </button>)}
        </div>}
        <div className="library-actions">
          {index === 0 ? <span><Check size={17} /> Cover</span> :
            <button disabled={busy} onClick={() => run(() => log.change(selected,'cover'))}>Set as cover</button>}
          <button disabled={busy} onClick={() => onEdit(selected)}>Edit entry</button>
          <button disabled={busy} aria-label="Remove photo" onClick={() => setRemoving(true)}><Trash2 size={19} /></button>
        </div>
        {removing && <div className="library-actions">
          <button onClick={() => setRemoving(false)}>Cancel</button>
          <button disabled={busy} onClick={() => run(async () => {
            await log.change(selected,'removePhoto');
            setRemoving(false);
            setMessage('Photo moved to Trash for 30 days.');
          })}>Move photo to Trash</button>
        </div>}
      </> : <p>This day has no photos.</p>}
      <input hidden type="file" accept="image/*" capture="environment" ref={camera}
        onChange={e => { pick(e.target.files?.[0], true); e.target.value=''; }} />
      <input hidden type="file" accept="image/*" ref={library}
        onChange={e => { pick(e.target.files?.[0], false); e.target.value=''; }} />
      <div className="library-actions">
        <button disabled={busy} onClick={() => camera.current?.click()}><Camera size={19} />{selected ? 'Retake' : 'Take photo'}</button>
        <button disabled={busy} onClick={() => library.current?.click()}><ImagePlus size={19} />Add photo</button>
      </div>
      {selected && <p className="hint">Retaking keeps both photos.</p>}
    </>)}
    {view.view === 'trash' && <>
      <p className="hint">{log.trash.length ? 'Deleted entries and photos are recoverable for 30 days.' : 'Trash is empty.'}</p>
      {log.trash.map(entry => <section key={entry.id}>
        <Summary entry={entry} />
        <div className="library-actions">
          <span>{Math.max(0,Math.ceil(30 - (Date.now()-Date.parse(entry.deletedAt!))/86400000))} days left</span>
          <button disabled={busy} onClick={() => run(() => log.change(entry,'restore'))}>Restore</button>
        </div>
      </section>)}
    </>}
    {view.view === 'conflicts' && <>
      {!log.conflicts.length && <p>All changes resolved.</p>}
      {log.conflicts.map(({opId,local,current}) => <section key={opId}>
        <h3>This device</h3><Summary entry={local} />
        <h3>Server</h3><Summary entry={current} />
        <div className="library-actions">
          <button disabled={busy} onClick={() => run(() => log.resolveConflict(opId,'local'))}>Keep this device’s version</button>
          <button disabled={busy} onClick={() => run(() => log.resolveConflict(opId,'server'))}>Keep Server’s version</button>
        </div>
      </section>)}
    </>}
  </dialog>;
}
