// Small, deterministic formatting helpers used by the UI and by exports.

const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

export function formatNumber(value) {
  const n = Number(value);
  return NUMBER_FORMAT.format(Number.isFinite(n) ? n : 0);
}

export function formatPercent(ratio, digits = 0) {
  const n = Number(ratio);
  if (!Number.isFinite(n)) return '0%';
  return `${(n * 100).toFixed(digits)}%`;
}

export function pluralize(count, singular, plural = `${singular}s`) {
  // Works for both "5 commits" and "1 commit".
  const word = Number(count) === 1 ? singular : plural;
  return `${formatNumber(count)} ${word}`;
}

/** Local short date, e.g. "Sep 8, 2026". */
export function formatDate(iso, options = {}) {
  const date = toDate(iso);
  if (!date) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...options });
}

/** Local date without the year, e.g. "Sep 8". Used for chart axes. */
export function formatShortDate(iso) {
  const date = toDate(iso);
  if (!date) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** UTC calendar date, e.g. "2026-12-24". Stable across time zones. */
export function formatDateUTC(iso) {
  const date = toDate(iso);
  if (!date) return '—';
  return date.toISOString().slice(0, 10);
}

/** Local date and time, e.g. "Dec 24, 2026, 2:05 PM". */
export function formatDateTime(iso) {
  const date = toDate(iso);
  if (!date) return '—';
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Human label for a report's date range. `from` and `to` are ISO instants
 * created from local day boundaries, so they are shown in local time.
 */
export function formatRangeLabel(range) {
  const from = toDate(range?.from);
  const to = toDate(range?.to);
  if (!from && !to) return 'All time';
  const day = { month: 'short', day: 'numeric' };
  const dayYear = { month: 'short', day: 'numeric', year: 'numeric' };
  if (from && !to) return `From ${from.toLocaleDateString('en-US', dayYear)}`;
  if (!from && to) return `Until ${to.toLocaleDateString('en-US', dayYear)}`;
  const sameYear = from.getFullYear() === to.getFullYear();
  const sameDay = sameYear && from.getMonth() === to.getMonth() && from.getDate() === to.getDate();
  if (sameDay) return from.toLocaleDateString('en-US', dayYear);
  const left = from.toLocaleDateString('en-US', sameYear ? day : dayYear);
  const right = to.toLocaleDateString('en-US', dayYear);
  return `${left} – ${right}`;
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
