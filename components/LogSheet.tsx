'use client';

import { CalendarDays, Camera, ChevronRight, Image as ImageIcon, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { preparePhoto } from '@/lib/client';
import type { PreparedPhoto } from '@/lib/client';
import type { Change, Currency, Draft, Entry } from '@/lib/types';
import { currencies, EntryPhoto, photoURL, Tiles } from './Records';
import type { QuickKind } from './Records';
import { dateLabel, shortDate } from './log-dates';
import styles from './LogSheet.module.css';

type SheetView = QuickKind | 'new' | 'sync';
export type SheetState = { view: SheetView; date: string } | { view: 'edit'; entry: Entry };

interface SheetProps {
  sheet: SheetState;
  today: string;
  status: { ready: boolean; online: boolean; pending: number; error: string | null };
  onSelect: (kind: QuickKind) => void;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
  onChangeEntry: (entry: Entry, action: Change['action'], draft?: Draft) => Promise<void>;
  onRefresh: () => Promise<void>;
}

const titles: Record<SheetView, string> = {
  new: 'Add entry', meal: 'Add meal', recap: 'Recap', money: 'Add money',
  weight: 'Add weight', sync: 'Sync status',
};

const editNames: Record<Exclude<Entry['kind'], 'workout'>, string> = {
  meal: 'Meal', recap: 'Recap', money: 'Money', weight: 'Weight', balance: 'Recorded balance',
  sleep: 'Sleep', exercise: 'Exercise', dream: 'Dream', accomplishment: 'Accomplishment', note: 'Note',
};

const mealTypes = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const byteFormat = new Intl.NumberFormat('en-AU');

function formatPhotoSize(bytes: number) {
  const exact = `${byteFormat.format(bytes)} ${bytes === 1 ? 'byte' : 'bytes'}`;
  return bytes >= 1000 ? `${(bytes / 1000).toFixed(1)} KB (${exact})` : exact;
}

function Segments({ items, selected, onSelect, name }: {
  items: string[]; selected: string; onSelect: (item: string) => void; name: string;
}) {
  return <div className="segments" role="group" aria-label={name}>
    {items.map((item) => <button key={item} type="button" aria-pressed={selected === item} onClick={() => onSelect(item)}>
      {item}
    </button>)}
  </div>;
}

function DateField({ value, today, onChange }: { value: string; today: string; onChange: (value: string) => void }) {
  return <div className="fields">
    <label className="backdate">
      <CalendarDays size={20} aria-hidden="true" />
      Date
      <span>{!value ? 'Choose a date' : value === today
        ? `Today, ${dateLabel(value, { day: 'numeric', month: 'short' })}`
        : dateLabel(value, shortDate)}</span>
      <ChevronRight size={16} aria-hidden="true" />
      <input type="date" name="day" aria-label="Entry date" value={value} min="0001-01-01" max={today}
        onChange={(event) => onChange(event.target.value)} required />
    </label>
  </div>;
}

export default function LogSheet({
  sheet, today, status, onSelect, onClose, onSave, onChangeEntry, onRefresh,
}: SheetProps) {
  const entry = sheet.view === 'edit' && sheet.entry.kind !== 'workout' ? sheet.entry : undefined;
  const view = entry?.kind ?? sheet.view;
  const existingPhoto = entry && photoURL(entry);
  const quickView = view === 'meal' || view === 'weight' || view === 'money' || view === 'recap';
  const kind = entry?.kind ?? (quickView ? view : undefined);
  const isEntry = kind !== undefined;
  const textOnly = view === 'sleep' || view === 'exercise' || view === 'dream' || view === 'accomplishment' || view === 'note';
  const editName = view in editNames ? editNames[view as keyof typeof editNames] : 'Entry';
  const title = sheet.view === 'edit' ? `Edit ${existingPhoto ? 'photo' : editName.toLowerCase()}` : titles[sheet.view];
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  const startPoint = useRef<number | null>(null);
  const operation = useRef(0);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const [date, setDate] = useState(sheet.view === 'edit' ? sheet.entry.date : sheet.date);
  const [segment, setSegment] = useState(view === 'meal' ? (entry ? entry.meal ?? '' : 'Lunch')
    : entry?.direction === 'income' ? 'Income' : entry && !entry.direction ? '' : 'Expense');
  const [text, setText] = useState(entry?.text ?? '');
  const [calories, setCalories] = useState(entry?.kcal?.toString() ?? '');
  const [photo, setPhoto] = useState<PreparedPhoto>();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState<'save' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const savedText = text.trim() || text === entry?.text ? text : undefined;
  const canSave = view === 'meal' ? Boolean(savedText || calories || entry && segment)
    : view === 'recap' ? Boolean(savedText || photo || existingPhoto)
      : textOnly ? savedText !== undefined : true;

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const previous = document.activeElement;
    node.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => {
      node.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (confirmDelete) keepButton.current?.focus();
  }, [confirmDelete]);

  function close() {
    if (!saving) onClose();
  }

  function cancelDelete() {
    setConfirmDelete(false);
    setError('');
    requestAnimationFrame(() => deleteButton.current?.focus());
  }

  async function attach(file?: File) {
    if (!file) return;
    const current = ++operation.current;
    setReading(true);
    setError('');
    try {
      const prepared = await preparePhoto(file);
      if (operation.current === current) setPhoto(prepared);
    } catch (issue) {
      if (operation.current === current) {
        setError(issue instanceof Error ? issue.message : 'Could not prepare this photo.');
      }
    } finally {
      if (operation.current === current) setReading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!kind || !canSave || saving || reading || confirmDelete || !status.ready || date > today || !date) return;
    const fields = new FormData(event.currentTarget);
    const number = (field: string) => {
      const value = fields.get(field);
      return typeof value === 'string' && value !== '' ? Number(value) : undefined;
    };
    const draft: Draft = { kind, date, text: savedText };
    if (view === 'meal') {
      draft.meal = segment || undefined;
      draft.kcal = number('kcal');
    }
    if (view === 'weight') draft.kg = number('kg');
    if (view === 'money' || view === 'balance') {
      draft.amount = number('amount');
      draft.currency = (fields.get('currency') || undefined) as Currency | undefined;
    }
    if (view === 'money' || (view === 'balance' && entry?.category !== undefined)) {
      const category = String(fields.get('category') ?? '');
      if (!category.trim() && (!entry || entry.category?.trim())) {
        setError('Enter a category.');
        return;
      }
      draft.category = category === entry?.category ? category : category.trim() || undefined;
    }
    if (view === 'money') draft.direction = segment === 'Income' ? 'income' : segment === 'Expense' ? 'expense' : undefined;
    if (!entry && view === 'recap' && photo) draft.photoData = photo.dataUrl;
    setSaving('save');
    setError('');
    try {
      if (entry) await onChangeEntry(entry, 'edit', draft);
      else await onSave(draft);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not save this entry.');
      setSaving(null);
    }
  }

  async function remove() {
    if (!entry || !confirmDelete || saving || !status.ready) return;
    setSaving('delete');
    setError('');
    try {
      await onChangeEntry(entry, 'delete');
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not move this entry to Trash.');
      setSaving(null);
    }
  }

  async function retry() {
    setRefreshing(true);
    setError('');
    try {
      await onRefresh();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not refresh sync.');
    } finally {
      setRefreshing(false);
    }
  }

  let body: ReactNode;
  if (view === 'new') body = <Tiles onSelect={onSelect} />;
  if (view === 'meal') body = <>
    {entry ? <div className="fields">
      <label className="pickerline">Meal type
        <select name="meal" value={segment} onChange={(event) => setSegment(event.target.value)}>
          <option value="">Unspecified</option>
          {entry.meal && !mealTypes.includes(entry.meal) && <option>{entry.meal}</option>}
          {mealTypes.map((meal) => <option key={meal}>{meal}</option>)}
        </select>
      </label>
    </div> : <Segments name="Meal type" items={mealTypes} selected={segment} onSelect={setSegment} />}
    <div className="fields">
      {entry ? <textarea name="food" aria-label="Meal description" placeholder="What did you eat?" value={text} maxLength={100000}
        onChange={(event) => setText(event.target.value)} /> : <label className="pickerline">
        <input name="food" aria-label="Meal description" placeholder="What did you eat?" value={text} maxLength={100000}
          onChange={(event) => setText(event.target.value)} />
      </label>}
      <label className="pickerline">
        Calories <small>Optional</small>
        <input name="kcal" aria-label="Calories" type="number" inputMode="numeric" min="0" max="99999" step="1" placeholder="—"
          value={calories} onChange={(event) => setCalories(event.target.value)} />
        <span className="unit">kcal</span>
      </label>
    </div>
  </>;
  if (view === 'weight') body = <>
    <div className="fields">
      <label className="pickerline">
        Weight
        <input name="kg" aria-label="Weight in kilograms" type="number" inputMode="decimal"
          min={entry ? 0 : 0.1} max={Math.max(2000, entry?.kg ?? 0)} step={entry ? 'any' : '0.1'} required placeholder="—" defaultValue={entry?.kg} />
        <span className="unit">kg</span>
      </label>
    </div>
    {entry && <div className="fields">
      <textarea className={styles.shortNote} name="note" aria-label="Weight note" placeholder="Note (optional)" value={text} maxLength={100000}
        onChange={(event) => setText(event.target.value)} />
    </div>}
  </>;
  if (view === 'money' || view === 'balance') body = <>
    {view === 'money' && <Segments name="Money direction" items={['Expense', 'Income']} selected={segment} onSelect={setSegment} />}
    <div className="fields">
      <label className="pickerline">{view === 'balance' ? 'Balance' : 'Amount'}
        <input name="amount" type="number" inputMode={view === 'balance' ? 'text' : 'decimal'} min={view === 'money' ? (entry ? 0 : 0.01) : undefined}
          max={view === 'money' ? Math.max(9999999999999.99, entry?.amount ?? 0) : undefined}
          step={entry ? 'any' : '0.01'} placeholder="0.00" defaultValue={entry?.amount} required />
      </label>
      <label className="pickerline">Currency
        <select name="currency" defaultValue={entry ? entry.currency ?? '' : 'AUD'}>
          {entry && !entry.currency && <option value="">Unknown</option>}
          {currencies.map((currency) => <option key={currency}>{currency}</option>)}
        </select>
      </label>
      {(view === 'money' || entry?.category !== undefined) && <label className="pickerline">Category
        <input name="category" placeholder="Food & drink" maxLength={300} defaultValue={entry?.category} required={!entry || !!entry.category?.trim()} />
      </label>}
      {!entry && <label className="pickerline">Note <small>Optional</small>
        <input name="note" aria-label="Money note" placeholder="—" maxLength={100000} value={text} onChange={(event) => setText(event.target.value)} />
      </label>}
    </div>
    {entry && <div className="fields">
      <textarea className={styles.shortNote} name="note" aria-label={view === 'money' ? 'Money note' : 'Balance note'} placeholder="Note (optional)"
        value={text} maxLength={100000} onChange={(event) => setText(event.target.value)} />
    </div>}
  </>;
  if (entry && textOnly) {
    body = <div className="fields">
      <textarea name="note" aria-label={editName} value={text} maxLength={100000} required={!!entry.text?.trim()}
        onChange={(event) => setText(event.target.value)} />
    </div>;
  }
  if (view === 'recap') body = <>
    {existingPhoto && <div className="photo-preview"><EntryPhoto key={existingPhoto} className="shot" src={existingPhoto} /></div>}
    <div className="fields">
      <textarea name="recap" aria-label="Recap text" placeholder={existingPhoto ? 'Add a note about this photo' : 'How was your day?'} value={text} maxLength={100000}
        onChange={(event) => setText(event.target.value)} />
    </div>
    {!entry && <>
      {photo && <div className="photo-preview">
        <EntryPhoto key={photo.dataUrl} className="shot" src={photo.dataUrl} />
        <div className="photo-meta">
          <p className="photo-size" role="status">Prepared JPEG · {formatPhotoSize(photo.bytes)}</p>
          <button type="button" className="link" disabled={!!saving} onClick={() => {
            operation.current++;
            setPhoto(undefined);
            setReading(false);
            setError('');
          }}>Remove photo</button>
        </div>
      </div>}
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" aria-label="Take photo" hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        void attach(file);
      }} />
      <input ref={libraryInput} type="file" accept="image/*" aria-label="Choose photo" hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        void attach(file);
      }} />
      {!photo && <div className="fields photo-actions" aria-busy={reading}>
        <button type="button" className="photo-action photo-camera" disabled={reading || !!saving}
          onClick={() => cameraInput.current?.click()}><Camera size={20} aria-hidden="true" /> Take photo</button>
        <button type="button" className="photo-action" disabled={reading || !!saving}
          onClick={() => libraryInput.current?.click()}><ImageIcon size={20} aria-hidden="true" /> Choose photo</button>
      </div>}
      {reading ? <p className="hint" role="status">Preparing photo…</p> : <p className="hint">Save a photo, a note or both.</p>}
    </>}
  </>;
  if (view === 'sync') body = <>
    <p className="hint" role="status">
      {!status.ready ? 'Loading the local log.'
        : !status.online ? 'Offline. Saved entries will sync when you reconnect.'
        : status.pending ? 'Some entries are waiting to sync.'
        : status.error ? 'Sync needs attention.' : 'All entries synced.'}
    </p>
    {status.pending > 0 && <p className="hint">{status.pending} {status.pending === 1 ? 'entry' : 'entries'} pending</p>}
    {status.error && <p className="hint" role="alert">{status.error}</p>}
    <button type="button" className="add" disabled={!status.online || refreshing} onClick={() => void retry()}>
      {refreshing ? 'Refreshing…' : status.pending || status.error ? 'Retry sync' : 'Refresh'}
    </button>
  </>;

  return <dialog ref={dialog} aria-labelledby="log-sheet-title" onCancel={(event) => {
    event.preventDefault();
    if (confirmDelete && !saving) cancelDelete();
    else close();
  }} onClick={(event) => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientY < bounds.top || event.clientY > bounds.bottom || event.clientX < bounds.left || event.clientX > bounds.right) close();
  }}>
    <form className="sheet" onSubmit={save}>
      <div className="grip" aria-hidden="true"
        onPointerDown={(event) => {
          startPoint.current = event.clientY;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (startPoint.current !== null && dialog.current) {
            dialog.current.style.translate = `0 ${Math.max(0, event.clientY - startPoint.current)}px`;
          }
        }}
        onPointerUp={(event) => {
          if (startPoint.current !== null && event.clientY - startPoint.current > 80) close();
          startPoint.current = null;
          dialog.current?.style.removeProperty('translate');
        }}
        onPointerCancel={() => {
          startPoint.current = null;
          dialog.current?.style.removeProperty('translate');
        }}
      />
      <div className="lay-head">
        <button type="button" onClick={close} disabled={!!saving}>{isEntry ? 'Cancel' : 'Done'}</button>
        <h2 ref={heading} id="log-sheet-title" tabIndex={-1}>{title}</h2>
        {isEntry && <button className="save" type="submit" disabled={!canSave || !!saving || reading || confirmDelete || !status.ready}>
          {saving === 'save' ? 'Saving…' : 'Save'}
        </button>}
      </div>
      {body}
      {isEntry && <DateField value={date} today={today} onChange={setDate} />}
      {entry && <div className={`fields ${styles.deleteActions}`}>
        {confirmDelete ? <section aria-labelledby="delete-entry-heading" className={styles.confirm}>
          <h3 id="delete-entry-heading">Move this entry to Trash?</h3>
          <p>You can restore it within 30 days.</p>
          <div className={styles.confirmButtons}>
            <button ref={keepButton} type="button" disabled={!!saving} onClick={cancelDelete}>Keep entry</button>
            <button className={styles.destructive} type="button" disabled={!!saving || !status.ready} onClick={() => void remove()}>
              {saving === 'delete' ? 'Moving…' : 'Move to Trash'}
            </button>
          </div>
        </section> : <button ref={deleteButton} className={`${styles.deleteButton} ${styles.destructive}`} type="button"
          disabled={!!saving || !status.ready} onClick={() => { setError(''); setConfirmDelete(true); }}>
          <Trash2 size={19} aria-hidden="true" /> Delete entry
        </button>}
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  </dialog>;
}
