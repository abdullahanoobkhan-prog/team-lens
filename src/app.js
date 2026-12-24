// Browser entry point: reads the form, talks to GitHub through lib/github.js,
// and renders the report with safe DOM APIs (no innerHTML for API data).

import { parseRepoInput, parseDateRange } from './lib/repo.js';
import { fetchReportData, GitHubError } from './lib/github.js';
import { buildReport } from './lib/report.js';
import { buildChart } from './lib/chart.js';
import { buildDemoDataset } from './lib/demo-data.js';
import { toCsv, toMarkdown } from './lib/export.js';
import { FILTER_THRESHOLD, filterMembers, normalizeQuery } from './lib/filter.js';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatPercent,
  formatRangeLabel,
  formatShortDate,
  pluralize,
} from './lib/format.js';

const $ = (id) => document.getElementById(id);

const refs = {
  form: $('report-form'),
  repoInput: $('repo-input'),
  fromInput: $('from-input'),
  toInput: $('to-input'),
  submitBtn: $('submit-button'),
  demoBtn: $('demo-button'),
  repoError: $('repo-error'),
  rangeError: $('range-error'),

  loading: $('loading'),
  progressText: $('progress-text'),

  errorBox: $('error-box'),
  errorTitle: $('error-title'),
  errorMessage: $('error-message'),

  report: $('report'),
  reportKicker: $('report-kicker'),
  reportTitle: $('report-title'),
  reportDescription: $('report-description'),
  repoLink: $('repo-link'),
  rangeBadge: $('range-badge'),
  generatedBadge: $('generated-badge'),
  demoBadge: $('demo-badge'),
  copyMd: $('copy-md'),
  downloadMd: $('download-md'),
  downloadCsv: $('download-csv'),
  printReport: $('print-report'),
  copyStatus: $('copy-status'),

  reportEmpty: $('report-empty'),
  reportEmptyText: $('report-empty-text'),

  summarySection: $('summary-section'),
  summarySub: $('summary-sub'),
  statGrid: $('stat-grid'),

  insightsSection: $('insights-section'),
  insightsList: $('insights-list'),

  membersSection: $('members-section'),
  membersSub: $('members-sub'),
  memberFilter: $('member-filter'),
  memberFilterInput: $('member-filter-input'),
  memberFilterStatus: $('member-filter-status'),
  memberFilterEmpty: $('member-filter-empty'),
  memberGrid: $('member-grid'),

  chartSection: $('chart-section'),
  chartSummary: $('chart-summary'),
  chartLegend: $('chart-legend'),
  chartInner: $('chart-inner'),
  chartPlot: $('chart-plot'),
  chartTableWrap: $('chart-table-wrap'),

  notesList: $('notes-list'),
};

let runId = 0;
let currentReport = null;
let currentMarkdown = '';
let currentCsv = '';
let copyTimer = null;
let memberCards = [];

// ---------------------------------------------------------------------------
// Tiny DOM helpers
// ---------------------------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key === 'dataset' && typeof value === 'object') Object.assign(node.dataset, value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

function setBusy(busy) {
  refs.submitBtn.disabled = busy;
  refs.demoBtn.disabled = busy;
  refs.form.setAttribute('aria-busy', busy ? 'true' : 'false');
  refs.submitBtn.textContent = busy ? 'Building report…' : 'Build report';
}

function showLoading(message) {
  refs.progressText.textContent = message;
  refs.loading.hidden = false;
}

function hideLoading() {
  refs.loading.hidden = true;
}

function hideReport() {
  refs.report.hidden = true;
}

function hideErrorBox() {
  refs.errorBox.hidden = true;
}

function showErrorBox(title, message) {
  refs.errorTitle.textContent = title;
  refs.errorMessage.textContent = message;
  refs.errorBox.hidden = false;
}

function setFieldError(input, node, message) {
  node.textContent = message;
  node.hidden = !message;
  if (message) {
    input.setAttribute('aria-invalid', 'true');
    const details = input.closest('details');
    if (details) details.open = true;
  } else {
    input.removeAttribute('aria-invalid');
  }
}

function clearRangeError() {
  setFieldError(refs.fromInput, refs.rangeError, '');
  refs.toInput.removeAttribute('aria-invalid');
}

function clearCopyStatus() {
  if (copyTimer) {
    clearTimeout(copyTimer);
    copyTimer = null;
  }
  refs.copyStatus.textContent = '';
  refs.copyStatus.classList.remove('error');
}

function setCopyStatus(message, { error = false } = {}) {
  if (copyTimer) clearTimeout(copyTimer);
  refs.copyStatus.textContent = message;
  refs.copyStatus.classList.toggle('error', error);
  copyTimer = setTimeout(() => {
    refs.copyStatus.textContent = '';
    refs.copyStatus.classList.remove('error');
    copyTimer = null;
  }, error ? 7000 : 4500);
}

function updateUrl({ demo = false, repo = '', from = '', to = '' } = {}) {
  try {
    const url = new URL(window.location.href);
    for (const key of ['demo', 'repo', 'from', 'to']) url.searchParams.delete(key);
    if (demo) {
      url.searchParams.set('demo', '1');
    } else if (repo) {
      url.searchParams.set('repo', repo);
      if (from) url.searchParams.set('from', from);
      if (to) url.searchParams.set('to', to);
    }
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // History can be unavailable in some embedded contexts; the app still works.
  }
}

// ---------------------------------------------------------------------------
// Running reports
// ---------------------------------------------------------------------------

function onSubmit(event) {
  event.preventDefault();
  if (refs.submitBtn.disabled) return;

  hideErrorBox();
  clearCopyStatus();

  let valid = true;
  const repo = parseRepoInput(refs.repoInput.value);
  if (!repo) {
    setFieldError(
      refs.repoInput,
      refs.repoError,
      'Enter a public repository as owner/repo, or paste its github.com URL.'
    );
    valid = false;
  } else {
    setFieldError(refs.repoInput, refs.repoError, '');
  }

  let range = { from: null, to: null };
  try {
    range = parseDateRange(refs.fromInput.value, refs.toInput.value);
    clearRangeError();
  } catch (error) {
    setFieldError(
      refs.fromInput,
      refs.rangeError,
      error instanceof RangeError ? error.message : 'Check the date range.'
    );
    valid = false;
  }

  if (!valid) {
    if (!repo) refs.repoInput.focus();
    else refs.fromInput.focus();
    return;
  }

  runReport({
    repo,
    fromValue: refs.fromInput.value,
    toValue: refs.toInput.value,
    range,
    source: 'form',
  });
}

async function runReport({ repo, fromValue, toValue, range, source }) {
  const token = ++runId;
  currentReport = null;
  currentMarkdown = '';
  currentCsv = '';

  hideReport();
  hideErrorBox();
  hideLoading();
  clearCopyStatus();
  setBusy(true);
  showLoading('Reading repository…');
  updateUrl({ repo: repo.fullName, from: fromValue, to: toValue });

  let report;
  try {
    const data = await fetchReportData({
      owner: repo.owner,
      repo: repo.repo,
      from: range.from,
      to: range.to,
      onProgress: (message) => {
        if (token === runId) refs.progressText.textContent = message;
      },
    });
    if (token !== runId) return;
    refs.progressText.textContent = 'Putting the report together…';
    report = buildReport(data, { generatedAt: new Date() });
  } catch (error) {
    if (token !== runId) return;
    setBusy(false);
    hideLoading();
    showApiError(error);
    return;
  }

  if (token !== runId) return;
  setBusy(false);
  hideLoading();
  renderReport(report, { scrollBehavior: source === 'url' ? 'auto' : 'smooth' });
}

function runDemo({ fromUrl = false } = {}) {
  runId += 1; // cancel any in-flight fetch result
  hideErrorBox();
  hideLoading();
  clearCopyStatus();
  setFieldError(refs.repoInput, refs.repoError, '');
  clearRangeError();
  setBusy(false);
  updateUrl({ demo: true });

  const report = buildReport(buildDemoDataset(), { generatedAt: new Date() });
  renderReport(report, { scrollBehavior: fromUrl ? 'auto' : 'smooth' });
}

function showApiError(error) {
  let title = 'Something unexpected went wrong';
  let message = 'The report could not be built. Reload the page and try again.';

  if (error instanceof GitHubError) {
    const titles = {
      'rate-limit': 'GitHub’s anonymous request limit was reached',
      'not-found': 'Repository not found',
      empty: 'This repository has nothing to report yet',
      unavailable: 'Repository unavailable',
      server: 'GitHub had a server problem',
      network: 'Could not reach GitHub',
      timeout: 'GitHub took too long to respond',
    };
    title = titles[error.kind] ?? 'GitHub rejected the request';
    message = error.message;
  } else if (error instanceof RangeError) {
    title = 'Check the date range';
    message = error.message;
  } else {
    console.error(error);
  }

  showErrorBox(title, message);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  refs.errorBox.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  try {
    refs.errorBox.focus({ preventScroll: true });
  } catch {
    refs.errorBox.focus();
  }
}

function revealReport(scrollBehavior) {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  refs.report.scrollIntoView({ behavior: reduce ? 'auto' : scrollBehavior, block: 'start' });
  try {
    refs.reportTitle.focus({ preventScroll: true });
  } catch {
    refs.reportTitle.focus();
  }
}

function renderReport(report, { scrollBehavior = 'smooth' } = {}) {
  currentReport = report;
  currentMarkdown = toMarkdown(report);
  currentCsv = toCsv(report);

  refs.reportKicker.textContent = report.repo.isDemo ? 'Demo contribution report' : 'Contribution report';
  refs.reportTitle.textContent = report.repo.fullName;
  refs.reportDescription.textContent = report.repo.description;
  refs.reportDescription.hidden = !report.repo.description;

  if (report.repo.htmlUrl) {
    refs.repoLink.href = report.repo.htmlUrl;
    refs.repoLink.hidden = false;
  } else {
    refs.repoLink.hidden = true;
    refs.repoLink.removeAttribute('href');
  }

  refs.rangeBadge.textContent = `Range: ${formatRangeLabel(report.range)}`;
  const generatedBits = [`Generated ${formatDateTime(report.generatedAt)}`];
  if (Number.isFinite(report.meta.requests)) {
    generatedBits.push(pluralize(report.meta.requests, 'API request'));
  }
  refs.generatedBadge.textContent = generatedBits.join(' · ');
  refs.demoBadge.hidden = !report.repo.isDemo;
  clearCopyStatus();
  document.title = report.repo.isDemo
    ? 'Demo report · TeamLens'
    : `${report.repo.fullName} · TeamLens`;

  const empty = report.members.length === 0;
  refs.reportEmpty.hidden = !empty;
  refs.summarySection.hidden = empty;
  refs.membersSection.hidden = empty;
  refs.insightsSection.hidden = empty || report.insights.length === 0;

  renderStats(report);
  renderInsights(report);
  renderMembers(report);
  renderChart(report);
  renderNotes(report);

  if (empty) {
    const hasRange = Boolean(report.range.from || report.range.to);
    refs.reportEmptyText.textContent = hasRange
      ? 'No commits, pull requests, reviews, issues or comments were found in this date range. Try widening the dates and building the report again.'
      : 'No commits, pull requests, reviews, issues or comments were found on this repository’s default branch yet.';
  }

  refs.report.hidden = false;
  revealReport(scrollBehavior);
}

// ---------------------------------------------------------------------------
// Report rendering
// ---------------------------------------------------------------------------

function renderStats(report) {
  const { totals } = report;
  const rangeLabel = formatRangeLabel(report.range);
  refs.summarySub.textContent = `${rangeLabel} · tracked public activity`;

  const linesSub = report.lineStatsAvailable
    ? `${report.linesApproximate ? '≈ ' : ''}+${formatNumber(totals.additions)} / −${formatNumber(totals.deletions)} lines`
    : 'Line-change stats unavailable';

  const cards = [
    ['Contributors', formatNumber(totals.members), `${pluralize(totals.members, 'person', 'people')} with tracked activity`],
    ['Commits', formatNumber(totals.commits), linesSub],
    ['Pull requests', formatNumber(totals.prsOpened), `opened · ${formatNumber(totals.prsMerged)} merged`],
    ['Formal reviews', formatNumber(totals.reviews), 'self-reviews & pending excluded'],
    ['Issues opened', formatNumber(totals.issuesOpened), 'pull requests excluded'],
    ['Comments', formatNumber(totals.comments), 'issue + review comments'],
  ];

  refs.statGrid.replaceChildren(
    ...cards.map(([label, value, sub]) =>
      el(
        'article',
        { class: 'stat-card' },
        el('p', { class: 'stat-label', text: label }),
        el('p', { class: 'stat-value', text: value }),
        el('p', { class: 'stat-sub', text: sub })
      )
    )
  );
}

function renderInsights(report) {
  refs.insightsList.replaceChildren(
    ...report.insights.map((insight) =>
      el('p', {
        class: insight.tone === 'warn' ? 'insight warn' : 'insight',
        text: insight.text,
      })
    )
  );
}

function initialsFor(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const firstGlyph = (word) => {
    const cleaned = [...word.replace(/[^\p{L}\p{N}]/gu, '')];
    return cleaned[0] ?? '';
  };
  if (words.length === 1) {
    const glyphs = [...words[0].replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 2).join('');
    return glyphs ? glyphs.toUpperCase() : '?';
  }
  const letters = `${firstGlyph(words[0])}${firstGlyph(words[words.length - 1])}`;
  return letters ? letters.toUpperCase() : '?';
}

function hashString(value) {
  let hash = 0;
  for (const ch of String(value)) {
    hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  }
  return hash;
}

function createAvatar(member) {
  const node = el('span', {
    class: `avatar avatar-${hashString(member.id) % 6}`,
    'aria-hidden': 'true',
  });
  const showFallback = () => {
    node.replaceChildren(
      el('span', { class: 'avatar-fallback', text: initialsFor(member.displayName || member.login) })
    );
  };

  if (member.avatarUrl) {
    const img = el('img', {
      src: member.avatarUrl,
      alt: '',
      width: '44',
      height: '44',
      loading: 'lazy',
      decoding: 'async',
    });
    img.addEventListener('error', showFallback);
    node.appendChild(img);
  } else {
    showFallback();
  }
  return node;
}

function metric(label, value, { zero = false, className = '' } = {}) {
  const ddClass = [className, zero ? 'zero' : ''].filter(Boolean).join(' ');
  return el(
    'div',
    { class: 'metric' },
    el('dt', { text: label }),
    el('dd', { class: ddClass || null, text: value })
  );
}

function applyMemberFilter(query) {
  const members = currentReport?.members ?? [];
  const filtering = normalizeQuery(query).length > 0;
  const visible = filtering ? filterMembers(members, query) : members;
  const visibleSet = new Set(visible);
  for (const { member, card } of memberCards) {
    card.hidden = filtering && !visibleSet.has(member);
  }

  const none = filtering && visible.length === 0;
  const shownQuery = String(query ?? '').trim();
  refs.memberGrid.hidden = none;
  refs.memberFilterEmpty.hidden = !none;
  refs.memberFilterEmpty.textContent = none
    ? `No contributors match “${shownQuery}”. Clear the filter to see all ${formatNumber(members.length)}.`
    : '';

  refs.membersSub.textContent = filtering
    ? `Showing ${formatNumber(visible.length)} of ${formatNumber(members.length)} contributors · sorted by commits, then overall activity`
    : `${pluralize(members.length, 'contributor')} · sorted by commits, then overall activity`;

  refs.memberFilterStatus.textContent = filtering
    ? none
      ? `No contributors match “${shownQuery}”.`
      : `Showing ${formatNumber(visible.length)} of ${formatNumber(members.length)} contributors.`
    : '';
}

function renderMembers(report) {
  const totalActivity = report.members.reduce((total, member) => total + member.activity, 0);
  const showFilter = report.members.length > FILTER_THRESHOLD;
  refs.memberFilter.hidden = !showFilter;
  refs.memberFilterInput.value = '';
  refs.memberFilterEmpty.hidden = true;
  refs.memberFilterEmpty.textContent = '';
  refs.memberFilterStatus.textContent = '';
  refs.memberGrid.hidden = false;

  const cards = report.members.map((member, index) => {
    const nameId = `member-name-${index}`;
    const linesAvailable = report.lineStatsAvailable;
    const linesText = linesAvailable
      ? `${report.linesApproximate ? '≈' : ''}+${formatNumber(member.additions)} / −${formatNumber(member.deletions)}`
      : '—';

    const metrics = el(
      'dl',
      { class: 'metrics' },
      metric('Commits', formatNumber(member.commits), { zero: member.commits === 0 }),
      metric('Lines changed', linesText, {
        className: 'lines',
        zero: !linesAvailable || (member.additions === 0 && member.deletions === 0),
      }),
      metric(
        'PRs opened / merged',
        `${formatNumber(member.prsOpened)} / ${formatNumber(member.prsMerged)}`,
        { zero: member.prsOpened === 0 && member.prsMerged === 0 }
      ),
      metric('Reviews', formatNumber(member.reviews), { zero: member.reviews === 0 }),
      metric('Issues opened', formatNumber(member.issuesOpened), { zero: member.issuesOpened === 0 }),
      metric('Comments', formatNumber(member.comments), { zero: member.comments === 0 })
    );

    const share = totalActivity > 0 ? member.activity / totalActivity : 0;
    const sharePct = formatPercent(share, share > 0 && share < 0.1 ? 1 : 0);
    const shareBlock = el(
      'div',
      { class: 'member-share' },
      el(
        'div',
        {
          class: 'share-label',
          title:
            'Share of all tracked activity events: commits, pull requests opened and merged, formal reviews, issues opened, and comments.',
        },
        el('span', { text: 'Share of tracked activity' }),
        el('span', { text: `${sharePct} · ${formatNumber(member.activity)}` })
      ),
      el(
        'div',
        { class: 'share-track' },
        el('div', {
          class: 'share-fill',
          style: { width: `${Math.max(0, Math.min(100, share * 100)).toFixed(2)}%` },
        })
      )
    );

    return el(
      'article',
      { class: 'member-card', 'aria-labelledby': nameId },
      el(
        'div',
        { class: 'member-head' },
        createAvatar(member),
        el(
          'div',
          { class: 'member-identity' },
          el('h4', { class: 'member-name', id: nameId, text: member.displayName }),
          el('span', {
            class: member.isAnonymous ? 'member-handle unlinked' : 'member-handle',
            text: member.isAnonymous ? 'Not linked to a GitHub account' : `@${member.login}`,
          })
        )
      ),
      metrics,
      shareBlock
    );
  });

  memberCards = report.members.map((member, index) => ({ member, card: cards[index] }));
  refs.memberGrid.replaceChildren(...cards);
  applyMemberFilter('');
}

function renderChart(report) {
  const chart = buildChart(report);
  const show = report.members.length > 0 && chart.weeks.length > 0 && chart.maxTotal > 0;
  refs.chartSection.hidden = !show;
  if (!show) return;

  const peakText = chart.peak
    ? ` · busiest: week of ${formatShortDate(chart.peak.start)} (${formatNumber(chart.peak.total)})`
    : '';
  refs.chartSummary.textContent =
    `${pluralize(chart.totalEvents, 'tracked action')} across ${pluralize(chart.weeks.length, 'week')} · weeks start Monday (UTC)${peakText}`;

  refs.chartLegend.replaceChildren(
    ...chart.series.map((series) =>
      el(
        'span',
        { class: 'legend-item' },
        el('span', { class: `legend-swatch swatch-${series.colorIndex}`, 'aria-hidden': 'true' }),
        el('span', { text: series.label })
      )
    )
  );

  const colorById = new Map(chart.series.map((series) => [series.id, series.colorIndex]));
  const labelStep = Math.max(1, Math.ceil(chart.weeks.length / 10));
  const lastIndex = chart.weeks.length - 1;
  const lastRegular = Math.floor(lastIndex / labelStep) * labelStep;
  const showLast = lastIndex > lastRegular && lastIndex - lastRegular >= Math.ceil(labelStep / 2);

  refs.chartPlot.setAttribute(
    'aria-label',
    `Stacked bar chart of weekly tracked activity from the week of ${formatDate(chart.weeks[0].start)} to the week of ${formatDate(chart.weeks[lastIndex].start)}. The busiest week had ${formatNumber(chart.maxTotal)} tracked actions. Exact weekly totals are available in the table below.`
  );
  refs.chartInner.style.setProperty('--weeks', String(chart.weeks.length));

  const columns = chart.weeks.map((week, index) => {
    const column = el('div', {
      class: 'bar-col',
      title: `Week of ${formatShortDate(week.start)}: ${pluralize(week.total, 'tracked action')}`,
    });
    const area = el('div', { class: 'bar-area' });
    const stack = el('div', { class: 'bar-stack' });

    for (const segment of week.segments) {
      const colorIndex = colorById.get(segment.id);
      const colorClass = colorIndex == null ? 'seg-other' : `seg-${colorIndex}`;
      stack.appendChild(
        el('div', {
          class: `bar-seg ${colorClass}`,
          style: { height: `${((segment.value / chart.maxTotal) * 100).toFixed(3)}%` },
        })
      );
    }

    area.appendChild(stack);
    column.appendChild(area);
    const showLabel = index % labelStep === 0 || (index === lastIndex && showLast);
    column.appendChild(
      el('div', {
        class: 'bar-label',
        text: showLabel ? formatShortDate(week.start) : '',
        'aria-hidden': 'true',
      })
    );
    return column;
  });
  refs.chartPlot.replaceChildren(...columns);

  // Accessible weekly table (also shown in print if someone opens it).
  const table = el('table');
  table.appendChild(el('caption', { class: 'sr-only', text: 'Weekly tracked activity by contributor' }));
  const thead = el('thead');
  const headRow = el('tr');
  headRow.appendChild(el('th', { scope: 'col', text: 'Week of' }));
  for (const series of chart.series) {
    headRow.appendChild(el('th', { scope: 'col', text: series.label }));
  }
  headRow.appendChild(el('th', { scope: 'col', text: 'Total' }));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const totalsBySeries = new Map(chart.series.map((series) => [series.id, 0]));
  const tbody = el('tbody');
  for (const week of chart.weeks) {
    const byId = new Map(week.segments.map((segment) => [segment.id, segment.value]));
    const row = el('tr');
    row.appendChild(el('th', { scope: 'row', text: formatDate(week.start) }));
    for (const series of chart.series) {
      const value = byId.get(series.id) ?? 0;
      totalsBySeries.set(series.id, (totalsBySeries.get(series.id) ?? 0) + value);
      row.appendChild(el('td', { class: value === 0 ? 'zero' : null, text: formatNumber(value) }));
    }
    row.appendChild(el('td', { text: formatNumber(week.total) }));
    tbody.appendChild(row);
  }
  table.appendChild(tbody);

  const tfoot = el('tfoot');
  const totalRow = el('tr');
  totalRow.appendChild(el('th', { scope: 'row', text: 'All weeks' }));
  for (const series of chart.series) {
    const total = totalsBySeries.get(series.id) ?? 0;
    totalRow.appendChild(el('td', { class: total === 0 ? 'zero' : null, text: formatNumber(total) }));
  }
  totalRow.appendChild(el('td', { text: formatNumber(chart.totalEvents) }));
  tfoot.appendChild(totalRow);
  table.appendChild(tfoot);

  refs.chartTableWrap.replaceChildren(table);
}

function renderNotes(report) {
  refs.notesList.replaceChildren(...report.notes.map((note) => el('li', { text: note })));
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

function fileBaseName() {
  const report = currentReport;
  if (!report) return 'team-lens-report';
  if (report.repo.isDemo) return 'team-lens-demo-report';
  const slug = `${report.repo.owner}-${report.repo.name}`
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `team-lens-${slug || 'report'}`;
}

function fallbackCopy(text) {
  const area = el('textarea', {
    style: { position: 'fixed', top: '-1000px', left: '-1000px', opacity: '0' },
  });
  area.value = text;
  area.setAttribute('readonly', '');
  document.body.appendChild(area);
  area.focus();
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

async function copyMarkdown() {
  if (!currentReport) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(currentMarkdown);
      setCopyStatus('Markdown copied to your clipboard.');
      return;
    }
  } catch {
    // Permission denied or insecure context: try the older approach below.
  }
  const copied = fallbackCopy(currentMarkdown);
  if (copied) {
    setCopyStatus('Markdown copied to your clipboard.');
  } else {
    setCopyStatus('Copy did not work in this browser. Use “Download .md” instead.', { error: true });
  }
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Wiring and startup
// ---------------------------------------------------------------------------

function bindEvents() {
  refs.form.addEventListener('submit', onSubmit);

  refs.demoBtn.addEventListener('click', () => {
    if (refs.demoBtn.disabled) return;
    runDemo();
  });

  refs.repoInput.addEventListener('input', () => {
    if (!refs.repoError.hidden) setFieldError(refs.repoInput, refs.repoError, '');
  });
  refs.fromInput.addEventListener('input', () => {
    if (!refs.rangeError.hidden) clearRangeError();
  });
  refs.toInput.addEventListener('input', () => {
    if (!refs.rangeError.hidden) clearRangeError();
  });

  refs.copyMd.addEventListener('click', copyMarkdown);

  refs.memberFilterInput.addEventListener('input', () => {
    applyMemberFilter(refs.memberFilterInput.value);
  });

  refs.downloadMd.addEventListener('click', () => {
    if (!currentReport) return;
    downloadFile(`${fileBaseName()}.md`, currentMarkdown, 'text/markdown;charset=utf-8');
    setCopyStatus('Markdown file downloaded.');
  });

  refs.downloadCsv.addEventListener('click', () => {
    if (!currentReport) return;
    // A UTF-8 BOM helps spreadsheet apps open accented names correctly.
    downloadFile(`${fileBaseName()}.csv`, `\uFEFF${currentCsv}`, 'text/csv;charset=utf-8');
    setCopyStatus('CSV file downloaded.');
  });

  refs.printReport.addEventListener('click', () => window.print());
}

function initFromLocation() {
  let params;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    return;
  }

  if (params.get('demo') === '1') {
    runDemo({ fromUrl: true });
    return;
  }

  const rawRepo = params.get('repo');
  if (!rawRepo) return;

  const repo = parseRepoInput(rawRepo);
  if (!repo) {
    showErrorBox(
      'That report link is incomplete',
      'The “repo” value in this link is not a valid owner/repo. Enter a public repository above to build a new report.'
    );
    return;
  }

  const rawFrom = params.get('from') ?? '';
  const rawTo = params.get('to') ?? '';
  refs.repoInput.value = repo.fullName;
  refs.fromInput.value = rawFrom;
  refs.toInput.value = rawTo;

  let range;
  try {
    range = parseDateRange(rawFrom, rawTo);
  } catch (error) {
    setFieldError(
      refs.fromInput,
      refs.rangeError,
      error instanceof RangeError ? error.message : 'Check the date range.'
    );
    return;
  }

  runReport({
    repo,
    fromValue: rawFrom,
    toValue: rawTo,
    range,
    source: 'url',
  });
}

bindEvents();
initFromLocation();
