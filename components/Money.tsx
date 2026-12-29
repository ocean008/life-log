'use client';

import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Entry } from '@/lib/types';
import { cash, currencies, RecordLine } from './Records';
import { dateLabel, shortDate } from './log-dates';

export default function Money({ entries, onAdd, onEdit }: { onEdit: (entry: Entry) => void; entries: Entry[]; onAdd: () => void }) {
  const [currency, setCurrency] = useState('');
  const [category, setCategory] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const records = useMemo(() => entries.filter((entry) => entry.kind === 'money' || entry.kind === 'balance')
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
  [entries]);
  const categories = [...new Set(records.flatMap((entry) => entry.category ? [entry.category] : []))]
    .sort((a, b) => a.localeCompare(b));
  const filtered = records.filter((entry) =>
    (!currency || (entry.currency ?? 'unknown') === currency) &&
    (!category || (entry.category ?? '') === category) &&
    (!from || entry.date >= from) && (!to || entry.date <= to));
  const badRange = Boolean(from && to && from > to);

  return <>
    <section className="money-balances" aria-labelledby="balances-heading">
      <div className="section-head"><h2 id="balances-heading">Balances</h2><span className="meta">All time</span></div>
      <div className="balance-grid">
        {currencies.map((code) => {
          const transactions = records.filter((entry) => entry.kind === 'money' && entry.currency === code
            && entry.direction !== undefined && entry.amount !== undefined);
          const recorded = records.find((entry) => entry.kind === 'balance' && entry.currency === code && entry.amount !== undefined);
          // Each workbook closing balance includes the source transactions through that day.
          const later = transactions.filter(e => !recorded || e.date > recorded.date || (e.date === recorded.date && !e.source));
          const balance = later.reduce((sum, entry) =>
            sum + (entry.direction === 'expense' ? -1 : 1) * Math.round((entry.amount ?? 0) * 100), Math.round((recorded?.amount ?? 0) * 100)) / 100;
          return <div className="balance-card" key={code}>
            <h3>{code}</h3>
            <span className="balance-value">{recorded || transactions.length ? cash(balance) : '—'}</span>
            <small>{recorded ? 'Balance since last close' : 'Net logged'}</small>
            {recorded && <p className="recorded-balance">
              Recorded {cash(recorded.amount!)} on {dateLabel(recorded.date, shortDate)}
            </p>}
          </div>;
        })}
      </div>
    </section>
    <section className="transactions">
      <div className="section-head">
        <h2>Transactions</h2>
        <button className="add" type="button" onClick={onAdd}><Plus size={19} aria-hidden="true" /> Add<span className="sr-only"> money</span></button>
      </div>
      <div className="money-filters">
        <label>Currency
          <select aria-label="Currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>
            <option value="">All currencies</option>
            {currencies.map((code) => <option key={code}>{code}</option>)}
            <option value="unknown">Unknown currency</option>
          </select>
        </label>
        <label>Category
          <select aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {categories.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      </div>
      {badRange ? <p className="empty-day" role="status">Choose a start date on or before the end date.</p>
        : filtered.length ? <div className="money-list">{filtered.map((entry) => <RecordLine onEdit={onEdit} entry={entry} showDate key={entry.id} />)}</div>
          : <p className="empty-day">{records.length ? 'No matching entries.' : 'Nothing logged yet.'}</p>}
    </section>
  </>;
}
