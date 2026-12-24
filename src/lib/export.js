// Markdown and CSV exports for a finished report.

import { formatDateUTC, formatNumber, formatRangeLabel } from './format.js';

/**
 * Escapes one CSV cell (RFC 4180) and neutralises spreadsheet formulas in
 * text fields: a name such as "=HYPERLINK(...)" is prefixed with an apostrophe.
 */
export function csvCell(value) {
  if (value == null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(report) {
  const header = [
    'login',
    'name',
    'commits',
    'additions',
    'deletions',
    'prs_opened',
    'prs_merged',
    'reviews',
    'issues_opened',
    'comments',
  ];
  const rows = report.members.map((member) =>
    [
      member.login ?? '',
      member.name,
      member.commits,
      member.additions,
      member.deletions,
      member.prsOpened,
      member.prsMerged,
      member.reviews,
      member.issuesOpened,
      member.comments,
    ]
      .map(csvCell)
      .join(',')
  );
  return [header.join(','), ...rows].join('\r\n') + '\r\n';
}

export function toMarkdown(report) {
  const { repo, totals } = report;
  const lines = [];
  const add = (...items) => lines.push(...items);

  add(`# Contribution report: ${mdText(repo.fullName)}`, '');
  if (repo.isDemo) add('> Demo dataset — this repository and its people are fictional.', '');
  if (repo.htmlUrl) add(`- Repository: ${repo.htmlUrl}`);
  add(`- Date range: ${mdText(formatRangeLabel(report.range))}`);
  add(`- Generated: ${formatDateUTC(report.generatedAt)} (UTC) with TeamLens`);
  add('');

  add('## Summary', '');
  add(`- Contributors: ${formatNumber(totals.members)}`);
  add(
    `- Commits analysed: ${formatNumber(totals.commits)}` +
      (report.lineStatsAvailable
        ? ` (~+${formatNumber(totals.additions)} / ~−${formatNumber(totals.deletions)} lines changed${report.linesApproximate ? ', approximate' : ''})`
        : ' (line-change statistics unavailable)')
  );
  add(`- Pull requests: ${formatNumber(totals.prsOpened)} opened, ${formatNumber(totals.prsMerged)} merged`);
  add(`- Formal reviews: ${formatNumber(totals.reviews)}`);
  add(`- Issues opened: ${formatNumber(totals.issuesOpened)}`);
  add(`- Comments written: ${formatNumber(totals.comments)}`);
  add('');

  add('## Contributors', '');
  add(
    '| Contributor | Commits | Lines (+/−) | PRs opened | PRs merged | Reviews | Issues | Comments |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
  );
  for (const member of report.members) {
    const who = member.isAnonymous
      ? `${mdText(member.displayName)} (unlinked)`
      : `@${mdText(member.login)}${member.name && member.name !== member.login ? ` (${mdText(member.name)})` : ''}`;
    const linesCell = report.lineStatsAvailable
      ? `${report.linesApproximate ? '~' : ''}+${formatNumber(member.additions)} / −${formatNumber(member.deletions)}`
      : '—';
    add(
      `| ${who} | ${formatNumber(member.commits)} | ${linesCell} | ${formatNumber(member.prsOpened)} | ${formatNumber(member.prsMerged)} | ${formatNumber(member.reviews)} | ${formatNumber(member.issuesOpened)} | ${formatNumber(member.comments)} |`
    );
  }
  add('');

  if (report.insights.length > 0) {
    add('## What stands out', '');
    for (const insight of report.insights) add(`- ${mdText(insight.text)}`);
    add('');
  }

  add('## Notes & limitations', '');
  for (const note of report.notes) add(`- ${mdText(note)}`);
  add('');

  return lines.join('\n');
}

function mdText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, ' ')
    .trim();
}
