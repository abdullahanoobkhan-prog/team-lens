// Prepares stacked bar chart data from a report. Pure data, no DOM:
// the app turns this into CSS bars, tests assert on the numbers.

export const MAX_CHART_SERIES = 8;
export const OTHER_SERIES_ID = '__other__';

/**
 * @param {ReturnType<import('./report.js').buildReport>} report
 * @param {{ maxSeries?: number }} [options]
 */
export function buildChart(report, { maxSeries = MAX_CHART_SERIES } = {}) {
  const weekly = Array.isArray(report?.weekly) ? report.weekly : [];
  const members = Array.isArray(report?.members) ? report.members : [];
  const limit = Math.max(1, Math.trunc(maxSeries) || MAX_CHART_SERIES);

  // Pick the most active people for the chart, regardless of table order.
  const ranked = members
    .slice()
    .sort((a, b) => b.activity - a.activity || b.commits - a.commits || a.displayName.localeCompare(b.displayName));
  const grouped = ranked.length > limit;
  const shown = grouped ? ranked.slice(0, limit - 1) : ranked;
  const shownIds = new Set(shown.map((member) => member.id));

  const series = shown.map((member, index) => ({
    id: member.id,
    label: member.displayName,
    colorIndex: index,
  }));
  if (grouped) {
    series.push({ id: OTHER_SERIES_ID, label: 'Other', colorIndex: 'other' });
  }

  const weeks = weekly.map((week) => {
    const segments = [];
    for (const member of shown) {
      const value = week.members?.[member.id] ?? 0;
      if (value > 0) segments.push({ id: member.id, value });
    }
    if (grouped) {
      let other = 0;
      for (const [id, value] of Object.entries(week.members ?? {})) {
        if (!shownIds.has(id)) other += value;
      }
      if (other > 0) segments.push({ id: OTHER_SERIES_ID, value: other });
    }
    return { start: week.start, total: week.total, segments };
  });

  const maxTotal = weeks.reduce((max, week) => Math.max(max, week.total), 0);
  const totalEvents = weeks.reduce((total, week) => total + week.total, 0);
  const peakIndex = weeks.reduce((best, week, index) => (week.total > (weeks[best]?.total ?? 0) ? index : best), 0);
  const peak = weeks.length > 0 ? weeks[peakIndex] : null;

  return { series, weeks, maxTotal, totalEvents, peak };
}
