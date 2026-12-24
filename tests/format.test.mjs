import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatNumber,
  formatPercent,
  pluralize,
  formatDateUTC,
  formatRangeLabel,
  formatShortDate,
} from '../src/lib/format.js';

test('formatNumber adds thousands separators and handles junk', () => {
  assert.equal(formatNumber(0), '0');
  assert.equal(formatNumber(1234), '1,234');
  assert.equal(formatNumber(1234567), '1,234,567');
  assert.equal(formatNumber(Number.NaN), '0');
  assert.equal(formatNumber(undefined), '0');
});

test('formatPercent converts ratios', () => {
  assert.equal(formatPercent(0.426), '43%');
  assert.equal(formatPercent(1), '100%');
  assert.equal(formatPercent(0.125, 1), '12.5%');
  assert.equal(formatPercent(Number.NaN), '0%');
});

test('pluralize picks the right word', () => {
  assert.equal(pluralize(1, 'commit'), '1 commit');
  assert.equal(pluralize(0, 'commit'), '0 commits');
  assert.equal(pluralize(1234, 'review'), '1,234 reviews');
  assert.equal(pluralize(2, 'entry', 'entries'), '2 entries');
});

test('formatDateUTC prints a stable calendar date', () => {
  assert.equal(formatDateUTC('2026-12-24T18:30:00.000Z'), '2026-12-24');
  assert.equal(formatDateUTC('2026-01-01T00:00:00.000Z'), '2026-01-01');
  assert.equal(formatDateUTC(null), '—');
});

test('formatRangeLabel describes all-time, one-sided and two-sided ranges', () => {
  const from = new Date(2026, 8, 1, 0, 0, 0, 0).toISOString();
  const to = new Date(2026, 9, 15, 23, 59, 59, 999).toISOString();
  const sameYearOnlyFrom = new Date(2026, 8, 1, 0, 0, 0, 0).toISOString();

  assert.equal(formatRangeLabel({ from: null, to: null }), 'All time');
  assert.equal(formatRangeLabel({}), 'All time');
  assert.equal(formatRangeLabel({ from: null, to }), 'Until Oct 15, 2026');
  assert.equal(formatRangeLabel({ from: sameYearOnlyFrom, to: null }), 'From Sep 1, 2026');
  assert.equal(formatRangeLabel({ from, to }), 'Sep 1 – Oct 15, 2026');
  assert.equal(formatRangeLabel({ from, to: from }), 'Sep 1, 2026');

  const start2025 = new Date(2025, 8, 1, 0, 0, 0, 0).toISOString();
  assert.equal(formatRangeLabel({ from: start2025, to }), 'Sep 1, 2025 – Oct 15, 2026');
});

test('formatShortDate omits the year', () => {
  const local = new Date(2026, 8, 7, 12, 0, 0, 0).toISOString();
  assert.equal(formatShortDate(local), 'Sep 7');
  assert.equal(formatShortDate(null), '');
});
