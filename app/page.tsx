'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays, ChevronDown, CloudAlert, CloudCheck, CloudOff,
  CloudUpload, NotebookText, Plus, Settings as SettingsIcon, Sun, Wallet,
} from 'lucide-react';
import {DayRatings} from '@/components/DayRatings';
import {useRatings} from '@/lib/useRatings';
import Calendar from '@/components/Calendar';
import LogSheet from '@/components/LogSheet';
import type { SheetState } from '@/components/LogSheet';
import Library, {type LibraryView} from '@/components/Library';
import Money from '@/components/Money';
import { DailyLog, Recaps, Tiles } from '@/components/Records';
import type { QuickKind } from '@/components/Records';
import Settings from '@/components/Settings';
import { dateLabel, fullDate, todayInSydney } from '@/components/log-dates';
import { useLog } from '@/lib/client';
import type { Draft, Entry } from '@/lib/types';

const tabs = [
  { label: 'Today', icon: Sun },
  { label: 'Calendar', icon: CalendarDays },
  { label: 'Money', icon: Wallet },
] as const;

type Tab = (typeof tabs)[number]['label'];

export default function LifeLog() {
  const log = useLog();
  const ratingState=useRatings();
  const { entries, ready, pending, online, error, conflicts, save, refresh } = log;
  const [library, setLibrary] = useState<LibraryView | null>(null);
  function edit(entry: Entry) {
    setLibrary(null);
    openSheet({view:'edit',entry});
  }
  function gallery(entry: Entry) {
    setLibrary({view:'gallery',date:entry.date,id:entry.id});
  }
  const [page, setPage] = useState<Tab>('Today');
  const [today, setToday] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [settings, setSettings] = useState(false);
  const main = useRef<HTMLElement>(null);
  const sheetTrigger = useRef<HTMLElement | null>(null);
  const records = useMemo(() => {
    const grouped = new Map<string, Entry[]>();
    for (const entry of entries) {
      const day = grouped.get(entry.date);
      if (day) day.push(entry);
      else grouped.set(entry.date, [entry]);
    }
    return grouped;
  }, [entries]);

  useEffect(() => {
    const update = () => setToday(todayInSydney());
    update();
    const timer = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [page]);

  const todayEntries = records.get(today) ?? [];
  const activeDate = selectedDate || today;
  const activeEntries = records.get(activeDate) ?? [];
  const status = conflicts.length ? 'Review edits' : !online ? (pending ? `Offline · ${pending} pending` : 'Offline')
    : error ? 'Sync issue' : !ready ? 'Loading' : pending ? `${pending} pending` : 'Synced';
  const StatusIcon = !online ? CloudOff
    : error ? CloudAlert : !ready || pending ? CloudUpload : CloudCheck;

  function openSheet(next: SheetState) {
    const trigger = document.activeElement;
    sheetTrigger.current = trigger instanceof HTMLElement ? trigger : null;
    setSheet(next);
  }

  function closeSheet() {
    setSheet(null);
    requestAnimationFrame(() => {
      const trigger = sheetTrigger.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else main.current?.focus({ preventScroll: true });
    });
  }

  function openQuick(kind: QuickKind, date = today) {
    openSheet({ view: kind, date });
  }

  async function saveEntry(draft: Draft) {
    await save(draft);
    if (page === 'Calendar' || draft.date !== today) {
      setSelectedDate(draft.date);
      setPage('Calendar');
    }
    closeSheet();
  }

  function syncButton(className = '') {
    return <button type="button" className={`sync ${className}`} aria-label={`Sync status: ${status}`}
      onClick={() => conflicts.length ? setLibrary({view:'conflicts'}) : openSheet({ view: 'sync', date: today })}>
      <StatusIcon size={19} aria-hidden="true" /><span aria-live="polite">{status}</span>
    </button>;
  }

  const settingsButton = <button type="button" className="iconbtn mobile" aria-label="Settings" onClick={() => setSettings(true)}>
    <SettingsIcon size={23} aria-hidden="true" />
  </button>;

  return <div id="layout">
    <main ref={main} tabIndex={-1}>
      {!today ? null : page === 'Today' ? (
        <div className="page">
          <div className="titlebar">
            <h1>Today</h1>
            <div className="tools mobile">{syncButton()}{settingsButton}</div>
          </div>
          <label className="date-line">
            {dateLabel(today, fullDate)} <ChevronDown size={15} aria-hidden="true" />
            <input aria-label="Choose a date" type="date" value={today} min="0001-01-01" max={today}
              onChange={(event) => {
                if (event.target.value && event.target.validity.valid) {
                  setSelectedDate(event.target.value);
                  setPage('Calendar');
                }
              }} />
          </label>
          <DayRatings day={today} state={ratingState}/>
          <Tiles onSelect={(kind) => openQuick(kind)} />
          {todayEntries.length ? <>
            <DailyLog onEdit={edit} entries={todayEntries} today />
            <Recaps entries={todayEntries} collapse onPhoto={gallery} onEdit={edit} />
          </> : ready ? (
            <div className="blank">
              <img src="/harbour.svg" alt="" />
              <h2>{ratingState.ratings[today]?.rating?'Day rated':'Nothing logged yet'}</h2>
              <p>Tap a button above to start your day.</p>
            </div>
          ) : <p className="empty-day" role="status">Loading your log…</p>}
        </div>
      ) : page === 'Calendar' ? (
        <div className="cal-page">
          <Calendar ratings={ratingState.ratings} online={online} onPhoto={gallery} onPhotos={() => setLibrary({view:'all'})} today={today} selected={activeDate} records={records} onSelect={setSelectedDate} />
          <section className="day-detail" key={activeDate} aria-labelledby="day-heading">
            <div className="section-head">
              <h2 id="day-heading" aria-live="polite">{dateLabel(activeDate)}</h2>
              {activeDate <= today && <button type="button" className="add"
                aria-label={`Add entry for ${dateLabel(activeDate)}`}
                onClick={() => openSheet({ view: 'new', date: activeDate })}><Plus size={19} aria-hidden="true" /> Add</button>}
            </div>
            {activeDate<=today&&<DayRatings day={activeDate} state={ratingState}/>}
            <div className="detail-body">
              {activeEntries.length ? <>
                <Recaps entries={activeEntries} collapse="mobile"
                  onPhoto={gallery} onEdit={edit} />
                <DailyLog onEdit={edit} entries={activeEntries} />
              </> : <p className="empty-day" role="status">{ready ? 'No entries for this day.' : 'Loading your log…'}</p>}
            </div>
            {(!online || pending > 0 || error || conflicts.length > 0) && <div className="mobile">{syncButton()}</div>}
          </section>
        </div>
      ) : (
        <div className="page">
          <div className="titlebar">
            <h1>Money</h1>
            <div className="tools mobile">{syncButton()}{settingsButton}</div>
          </div>
          <Money onEdit={edit} entries={entries} onAdd={() => openQuick('money')} />
        </div>
      )}
    </main>
    <nav aria-label="Life Log">
      <div className="brand desktop"><NotebookText size={29} aria-hidden="true" /> Life Log</div>
      {tabs.map(({ label, icon: Icon }) => <button type="button" className="tab" key={label} aria-label={label}
        aria-current={page === label ? 'page' : undefined} onClick={() => setPage(label)}>
        <Icon size={25} aria-hidden="true" /> {label}
      </button>)}
      <div className="desktop sidebar-status">{syncButton()}</div>
      <button className="desktop tab desktop-settings" type="button" aria-label="Settings" onClick={() => setSettings(true)}>
        <SettingsIcon size={22} aria-hidden="true" /> Settings
      </button>
    </nav>
    {sheet && <LogSheet key={sheet.view === 'edit' ? sheet.entry.id : sheet.view} sheet={sheet} today={today}
      status={{ ready, online, pending, error }} onSelect={view => {
        if (sheet.view === 'new') setSheet({view, date:sheet.date});
      }}
      onChangeEntry={async (entry, action, draft) => {
        await log.change(entry, action, draft);
        if (draft && draft.date !== entry.date && page !== 'Money') {
          setSelectedDate(draft.date);
          setPage('Calendar');
        }
        closeSheet();
      }}
      onClose={closeSheet} onSave={saveEntry} onRefresh={refresh} />}
    {library && <Library initial={library} log={log} onClose={() => setLibrary(null)} onEdit={edit} />}
    {settings && <Settings onClose={() => setSettings(false)} refresh={refresh}
      onTrash={() => {setSettings(false); setLibrary({view:'trash'});}} />}
  </div>;
}
