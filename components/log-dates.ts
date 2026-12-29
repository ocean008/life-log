const sydneyDate = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayInSydney() {
  const parts = sydneyDate.formatToParts();
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function calendarDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`);
}

export function utcDate(year: number, month: number, day = 1) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

export function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export function dateLabel(
  iso: string,
  options: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' },
) {
  const key = JSON.stringify(options);
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-AU', { ...options, timeZone: 'UTC' });
    dateFormatters.set(key, formatter);
  }
  const date = calendarDate(iso);
  return Number.isNaN(date.getTime()) ? iso : formatter.format(date);
}

export const fullDate = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;
export const shortDate = { day: 'numeric', month: 'short', year: 'numeric' } as const;
