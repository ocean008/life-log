'use client';

import { useState } from 'react';
import {
  BedDouble, Images, Pencil, Dumbbell, FileText, ImageOff, Moon, NotebookPen, Plus,
  Scale, Sparkles, Utensils, Wallet,
} from 'lucide-react';
import type { Currency, Draft, Entry } from '@/lib/types';
import { dateLabel, shortDate } from './log-dates';

export const currencies: Currency[] = ['AUD', 'USD', 'THB', 'LAK'];
export type QuickKind = Extract<Draft['kind'], 'money' | 'meal' | 'weight' | 'recap'>;

const kindDisplay = {
  money: { name: 'Money', icon: Wallet },
  meal: { name: 'Meal', icon: Utensils },
  weight: { name: 'Weight', icon: Scale },
  recap: { name: 'Recap', icon: NotebookPen },
  sleep: { name: 'Sleep', icon: BedDouble },
  exercise: { name: 'Exercise', icon: Dumbbell },
  dream: { name: 'Dream', icon: Moon },
  accomplishment: { name: 'Accomplishment', icon: Sparkles },
  note: { name: 'Note', icon: FileText },
  balance: { name: 'Recorded balance', icon: Wallet },
  workout: { name: 'Workout', icon: Dumbbell },
};

const quickKinds: QuickKind[] = ['money', 'meal', 'weight', 'recap'];

export function Tiles({ onSelect }: { onSelect: (kind: QuickKind) => void }) {
  return <div className="tiles">
    {quickKinds.map((kind) => {
      const { name, icon: Icon } = kindDisplay[kind];
      return <button type="button" className="tile" key={kind} onClick={() => onSelect(kind)}>
        <span><Icon size={27} strokeWidth={1.7} aria-hidden="true" /><Plus size={19} aria-hidden="true" /></span>
        {name}
      </button>;
    })}
  </div>;
}

export function photoURL(entry: Entry) {
  return entry.photoData || (entry.photo ? `/api/photos/${encodeURIComponent(entry.photo)}` : undefined);
}

export function EntryPhoto({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <span className="image-fallback"><ImageOff size={20} aria-hidden="true" /> Photo unavailable</span>
    // Private photos are served directly so offline and full-size viewing use the same URL.
    : <img loading="lazy" className={className} src={src} alt="Daily photo" onError={() => setFailed(true)} />;
}

function Source({ entry }: { entry: Entry }) {
  if (!entry.source) return null;
  const { file, sheet, row, cells } = entry.source;
  return <details className="source">
    <summary>Workbook source</summary>
    <div>{file} · {sheet} · Row {row}</div>
    {cells.length > 0 && <div>{cells.join(', ')}</div>}
  </details>;
}

type EditProps = { onEdit: (entry: Entry) => void };

export function dayPhotos(entries: Entry[]) {
  return entries.filter(entry => photoURL(entry)).sort((a, b) =>
    (b.coverAt ?? '').localeCompare(a.coverAt ?? '') ||
    (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
}

export function Recaps({ entries, collapse, onPhoto, onEdit }: EditProps & {
  entries: Entry[]; collapse: boolean | 'mobile'; onPhoto: (entry: Entry) => void;
}) {
  const photos = dayPhotos(entries);
  const cover = photos[0];
  const notes = entries.filter(entry => entry.kind === 'recap' && entry.text);
  if (!cover && !notes.length) return null;
  return <div className="recap">
    {cover && <button className="photo day-cover" type="button" aria-label="Open daily photo" onClick={() => onPhoto(cover)}>
      <EntryPhoto key={photoURL(cover)} src={photoURL(cover)!} />
      <span><Images size={16} /> {photos.length}</span>
    </button>}
    {notes.map(entry => <Journal key={entry.id} entry={entry} collapse={collapse} onEdit={onEdit} />)}
  </div>;
}

function Journal({ entry, collapse, onEdit }: EditProps & { entry: Entry; collapse: boolean | 'mobile' }) {
  const [expanded, setExpanded] = useState(false);
  const long = collapse && !!entry.text && (entry.text.length > 210 || entry.text.split('\n').length > 3);
  return <article tabIndex={-1} id={"record-"+entry.id} className="journal">
    <div className="section-head">
      <h3>Recap</h3>
      <button className="link" aria-label="Edit recap" onClick={() => onEdit(entry)}>Edit</button>
    </div>
    <p className={long && !expanded ? `copy ${collapse === 'mobile' ? 'responsive-cut' : 'cut'}` : 'copy'}>{entry.text}</p>
    {long && <button className={collapse === 'mobile' ? 'link responsive-link' : 'link'} type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show less' : 'Read more'}
    </button>}
    <Source entry={entry} />
  </article>;
}

export function cash(amount: number) {
  return new Intl.NumberFormat('en-AU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
}

function moneyValue(entry: Entry) {
  if (entry.amount === undefined) return '';
  const symbol = entry.kind === 'money'
    ? (entry.direction === 'expense' ? '−' : entry.direction === 'income' ? '+' : '')
    : '';
  return `${symbol}${cash(entry.amount)}`;
}

export function RecordLine({ entry, showDate, onEdit }: EditProps & { entry: Entry; showDate?: boolean }) {
  const { name, icon: Icon } = kindDisplay[entry.kind];
  const label = entry.category || entry.meal || name;
  const value = entry.kcal !== undefined ? `${entry.kcal.toLocaleString('en-AU')} kcal`
    : entry.kg !== undefined ? `${entry.kg} kg` : moneyValue(entry);
  const meta = [
    showDate && dateLabel(entry.date, shortDate),
    entry.currency ?? (entry.kind === 'money' || entry.kind === 'balance' ? 'Currency unknown' : null),
    entry.kind === 'workout' && 'Hevy',
  ].filter(Boolean).join(' · ');
  return <div tabIndex={-1} id={"record-"+entry.id} className="logline">
    <Icon size={21} aria-hidden="true" />
    <div className="logtext">
      <div className="record-text">
        <b>{label}</b>
        {meta && <small>{meta}</small>}
        {entry.text && <small className="record-copy">{entry.text}</small>}
        <Source entry={entry} />
      </div>
      {value && <span className="record-value">{value}</span>}
      {entry.kind !== 'workout' && <button className="row-edit" aria-label={`Edit ${label}`} onClick={() => onEdit(entry)}>
        <Pencil size={16} aria-hidden="true" />
      </button>}
    </div>
  </div>;
}

export function DailyLog({ entries, today = false, onEdit }: EditProps & { entries: Entry[]; today?: boolean }) {
  const rows = entries.filter((entry) => entry.kind !== 'recap');
  const meals = rows.filter((entry) => entry.kind === 'meal');
  const kcalKnown = meals.filter((entry) => entry.kcal !== undefined);
  const total = kcalKnown.reduce((sum, entry) => sum + (entry.kcal ?? 0), 0);
  if (!rows.length) return null;
  return <div className="logs">
    <div className="section-head">
      <h3>{today ? 'Today’s log' : 'Daily log'}</h3>
      {kcalKnown.length > 0 && <span className="meta">
        {total.toLocaleString('en-AU')} kcal{meals.length > kcalKnown.length ? ' logged' : ''}
      </span>}
    </div>
    {rows.map((entry) => <RecordLine onEdit={onEdit} key={entry.id} entry={entry} />)}
  </div>;
}
