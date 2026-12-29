'use client';

import { ChevronDown, ChevronLeft, ChevronRight, Images, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Entry } from '@/lib/types';
import { calendarDate, dateLabel, fullDate, isoDate, utcDate } from './log-dates';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const yearsFrom = 2024;
const monthNames = Array.from({ length: 12 }, (_, index) =>
  dateLabel(isoDate(utcDate(2000, index)), { month: 'short' }),
);
const weekDay = (date: Date) => (date.getUTCDay() + 6) % 7;
const monthOf = (date: string) => date.slice(0, 7);

function searchText(entry: Entry) {
  return [
    entry.text, entry.kind, entry.meal, entry.category, entry.direction, entry.currency,
    entry.amount, entry.kcal, entry.kg, entry.photo || entry.photoData ? 'photo' : undefined,
    entry.source?.file, entry.source?.sheet, entry.source?.cells.join(' '),
  ].filter((value) => value !== undefined).join(' ');
}

interface CalendarProps {
  today: string;
  selected: string;
  records: ReadonlyMap<string, Entry[]>;
  onPhotos: () => void;
  onSelect: (date: string) => void;
}

export default function Calendar({ today, selected, records, onSelect, onPhotos }: CalendarProps) {
  const [visibleMonth, setVisibleMonth] = useState(monthOf(selected));
  const [focusDate, setFocusDate] = useState(selected);
  const [popover, setPopover] = useState<'picker' | 'search' | null>(null);
  const [pickerYear, setPickerYear] = useState(Number(selected.slice(0, 4)));
  const [query, setQuery] = useState('');
  const [focusRequest, setFocusRequest] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const monthButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchResults = useRef<HTMLDivElement>(null);
  const yearInput = useRef<HTMLSelectElement>(null);
  const visible = calendarDate(`${visibleMonth}-01`);
  const year = visible.getUTCFullYear();
  const month = visible.getUTCMonth();
  const monthLabel = dateLabel(`${visibleMonth}-01`, { month: 'long', year: 'numeric' });
  const start = weekDay(visible);
  const end = utcDate(year, month + 1, 0).getUTCDate();
  const weeks = Math.ceil((start + end) / 7);
  const dates = useMemo(() => Array.from(records.keys()).sort().reverse(), [records]);
  const searchable = useMemo(() => dates.map((date) => {
    const entries = records.get(date) ?? [];
    const descriptions = entries.map(searchText);
    return {
      date, entries, descriptions,
      haystack: `${date} ${dateLabel(date, fullDate)} ${descriptions.join(' ')}`.toLowerCase(),
    };
  }), [dates, records]);
  const earliest = Math.min(yearsFrom, year, Number(dates.at(-1)?.slice(0, 4) ?? yearsFrom));
  const latest = Math.max(year, Number(today.slice(0, 4)), Number(dates[0]?.slice(0, 4) ?? yearsFrom));
  const recent = dates.flatMap((date) => {
    const recap = records.get(date)?.find((entry) => entry.kind === 'recap' && entry.text);
    return recap ? [{ date, text: recap.text }] : [];
  }).slice(0, 4);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = terms.length ? searchable.flatMap(({ date, entries, descriptions, haystack }) => {
    if (!terms.every((term) => haystack.includes(term))) return [];
    const index = descriptions.findIndex((text) => terms.some((term) => text.toLowerCase().includes(term)));
    const snippet = index >= 0 ? entries[index].text ?? descriptions[index] : entries[0]?.text;
    return [{ date, snippet }];
  }) : [];

  useEffect(() => {
    setVisibleMonth(monthOf(selected));
    setFocusDate(selected);
  }, [selected]);

  useEffect(() => {
    if (focusRequest && monthOf(focusRequest) === visibleMonth) {
      grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focusRequest}"]`)?.focus({
        preventScroll: true,
      });
      setFocusRequest(null);
    }
  }, [focusRequest, visibleMonth]);

  useEffect(() => {
    if (popover === 'picker') yearInput.current?.focus();
    if (popover === 'search') searchInput.current?.focus();
  }, [popover]);

  function focusOn(date: string) {
    setVisibleMonth(monthOf(date));
    setFocusDate(date);
    setFocusRequest(date);
  }

  function select(date: string, focus = true) {
    onSelect(date);
    setVisibleMonth(monthOf(date));
    setFocusDate(date);
    if (focus) setFocusRequest(date);
  }

  function showMonth(monthStart: Date) {
    const monthISO = monthOf(isoDate(monthStart));
    setVisibleMonth(monthISO);
    setFocusDate(monthOf(selected) === monthISO ? selected : isoDate(monthStart));
  }

  function closePopover() {
    if (popover === 'search') searchButton.current?.focus();
    if (popover === 'picker') monthButton.current?.focus();
    setPopover(null);
  }

  function handleDayKey(event: KeyboardEvent<HTMLButtonElement>, iso: string) {
    const date = calendarDate(iso);
    const y = date.getUTCFullYear();
    const m = date.getUTCMonth();
    const d = date.getUTCDate();
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let target: Date;
    if (Object.hasOwn(offsets, event.key)) {
      target = utcDate(y, m, d + offsets[event.key]);
    } else if (event.key === 'Home' || event.key === 'End') {
      const edge = event.key === 'Home' ? 0 : 6;
      target = utcDate(y, m, d + edge - weekDay(date));
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      const offset = (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1);
      target = utcDate(y, m + offset, Math.min(d, utcDate(y, m + offset + 1, 0).getUTCDate()));
    } else {
      return;
    }
    const targetYear = target.getUTCFullYear();
    if (targetYear < 1 || targetYear > 9999) return;
    event.preventDefault();
    focusOn(isoDate(target));
  }

  return (
    <section className="date-panel" onKeyDown={(event) => {
      if (event.key === 'Escape' && popover) {
        event.preventDefault();
        closePopover();
      }
    }}>
      <div className="titlebar">
        <h1>Calendar</h1>
        <div className="tools">
          <button className="iconbtn" aria-label="All photos" onClick={onPhotos}><Images size={22} /></button>
          <button className="textbtn" onClick={() => { setPopover(null); select(today, false); }}>Today</button>
          <button
            ref={searchButton}
            className="iconbtn"
            type="button"
            aria-label="Search records"
            aria-expanded={popover === 'search'}
            aria-controls="calendar-search"
            onClick={() => setPopover(popover === 'search' ? null : 'search')}
          ><Search size={23} aria-hidden="true" /></button>
        </div>
      </div>
      <div id="calendar" className="log-calendar">
        <div className="lc-monthbar">
          <button
            className="lc-month-button"
            type="button"
            ref={monthButton}
            aria-expanded={popover === 'picker'}
            aria-controls="calendar-picker"
            onClick={() => {
              setPickerYear(year);
              setPopover(popover === 'picker' ? null : 'picker');
            }}
          >
            <span id="calendar-month" aria-live="polite">{monthLabel}</span>
            <ChevronDown size={16} className="lc-month-chevron" aria-hidden="true" />
          </button>
          <div className="lc-month-arrows">
            <button className="lc-icon" type="button" aria-label="Previous month"
              disabled={year === 1 && month === 0}
              onClick={() => showMonth(utcDate(year, month - 1))}>
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <button className="lc-icon" type="button" aria-label="Next month"
              disabled={year === 9999 && month === 11}
              onClick={() => showMonth(utcDate(year, month + 1))}>
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div ref={grid} role="grid" aria-labelledby="calendar-month">
          <div className="lc-weekdays" role="row">
            {weekdays.map((day) => <span key={day} role="columnheader" aria-label={day}>{day[0]}</span>)}
          </div>
          <div role="rowgroup">
            {Array.from({ length: weeks }, (_, week) => (
              <div className="lc-week" role="row" key={week}>
                {Array.from({ length: 7 }, (_, column) => {
                  const day = week * 7 + column - start + 1;
                  if (day < 1 || day > end) return <div className="lc-cell" role="gridcell" key={column} />;
                  const iso = isoDate(utcDate(year, month, day));
                  const recorded = records.has(iso);
                  return (
                    <div className="lc-cell" role="gridcell" aria-selected={iso === selected} key={column}>
                      <button
                        type="button"
                        className="lc-day"
                        data-date={iso}
                        tabIndex={focusDate === iso ? 0 : -1}
                        aria-label={`${dateLabel(iso, fullDate)}${recorded ? ', recorded' : ''}`}
                        aria-current={iso === today ? 'date' : undefined}
                        onKeyDown={(event) => handleDayKey(event, iso)}
                        onClick={() => select(iso)}
                      >
                        {day}
                        {recorded && <span className="lc-dot" aria-hidden="true" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div id="calendar-picker" className="lc-popover lc-picker" role="dialog"
          aria-label="Jump to month and year" hidden={popover !== 'picker'}>
          <label className="lc-year-label">
            Year
            <select ref={yearInput} className="lc-year" aria-label="Year" value={pickerYear} onChange={(event) => setPickerYear(Number(event.target.value))}>
              {popover === 'picker' && Array.from({ length: latest - earliest + 1 }, (_, index) => (
                <option key={earliest + index}>{earliest + index}</option>
              ))}
            </select>
          </label>
          <div className="lc-months">
            {monthNames.map((name, index) => <button
              key={name}
              type="button"
              className="lc-month-choice"
              aria-current={year === pickerYear && month === index ? 'true' : undefined}
              onClick={() => { showMonth(utcDate(pickerYear, index)); closePopover(); }}
            >{name}</button>)}
          </div>
        </div>
        <div id="calendar-search" className="lc-popover lc-search" role="dialog"
          aria-label="Search calendar" hidden={popover !== 'search'}>
          <div className="lc-search-bar">
            <input
              type="search"
              className="lc-query"
              ref={searchInput}
              aria-label="Search records"
              placeholder="Search records"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' && results.length) {
                  event.preventDefault();
                  searchResults.current?.querySelector('button')?.focus();
                }
              }}
            />
            <button className="lc-close lc-icon" type="button" aria-label="Close search" onClick={closePopover}><X size={22} aria-hidden="true" /></button>
          </div>
          <div className="lc-results" ref={searchResults} aria-live="polite">
            {terms.length > 0 && results.length === 0 && <p>No matching dates</p>}
            {results.map(({ date, snippet }) => <button
              type="button" className="lc-result" key={date}
              onClick={() => { setPopover(null); select(date); }}
            >
              {dateLabel(date, fullDate)}
              {snippet && <span className="lc-snippet">{snippet}</span>}
            </button>)}
          </div>
        </div>
      </div>
      {recent.length > 0 && <div className="desktop recent">
        <h3>Recent days</h3>
        {recent.map(({ date, text }) => <button type="button" className="recent-row" key={date} onClick={() => select(date, false)}>
          <span><small>{dateLabel(date, { month: 'short' })}</small>{Number(date.slice(-2))}</span>
          <span>{dateLabel(date, { weekday: 'long' })}<small>{text}</small></span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>)}
      </div>}
    </section>
  );
}
