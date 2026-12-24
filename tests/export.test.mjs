import test from 'node:test';
import assert from 'node:assert/strict';

import { csvCell, toCsv, toMarkdown } from '../src/lib/export.js';
import { buildReport } from '../src/lib/report.js';
import { buildDemoDataset } from '../src/lib/demo-data.js';

const REPO = {
  owner: 'acme',
  name: 'project',
  fullName: 'acme/project',
  description: '',
  htmlUrl: 'https://github.com/acme/project',
  defaultBranch: 'main',
  stars: 1,
  forks: 0,
  avatarUrl: null,
  isDemo: false,
};

function makeReport(overrides = {}) {
  return buildReport(
    {
      repo: REPO,
      range: { from: null, to: null },
      commits: [
        { sha: '1', isMerge: false, login: 'alice', avatarUrl: null, authorName: 'Alice "AJ" | Anderson', authorEmail: 'alice@example.com', date: '2026-09-07T10:00:00.000Z' },
        { sha: '2', isMerge: false, login: 'alice', avatarUrl: null, authorName: 'Alice "AJ" | Anderson', authorEmail: 'alice@example.com', date: '2026-09-08T10:00:00.000Z' },
        { sha: '3', isMerge: false, login: null, avatarUrl: null, authorName: '=2+2', authorEmail: 'formula@example.com', date: '2026-09-09T10:00:00.000Z' },
      ],
      stats: [
        { login: 'alice', weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 12, deletions: 3 }] },
        { login: null, email: 'formula@example.com', weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 30, deletions: 0 }] },
      ],
      pulls: [
        { number: 1, login: 'alice', createdAt: '2026-09-08T09:00:00.000Z', mergedAt: '2026-09-09T09:00:00.000Z' },
      ],
      reviews: [{ prNumber: 1, login: 'alice', state: 'APPROVED', submittedAt: '2026-09-09T10:00:00.000Z' }],
      issues: [{ number: 2, login: 'alice', createdAt: '2026-09-09T10:00:00.000Z' }],
      comments: [{ login: 'alice', createdAt: '2026-09-09T11:00:00.000Z' }, { login: 'alice', createdAt: '2026-09-09T12:00:00.000Z' }],
      limits: {},
      ...overrides,
    },
    { generatedAt: new Date('2026-12-24T12:00:00.000Z') }
  );
}

test('csvCell follows RFC 4180 quoting', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(csvCell('line1\r\nline2'), '"line1\r\nline2"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell(0), '0');
});

test('csvCell neutralises spreadsheet formulas in text but not numbers', () => {
  assert.equal(csvCell('=SUM(A1:A9)'), "'=SUM(A1:A9)");
  assert.equal(csvCell('+1+1'), "'+1+1");
  assert.equal(csvCell('-cmd'), "'-cmd");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('\t=1'), "'\t=1");
  assert.equal(csvCell('=1+1,2'), `"'=1+1,2"`);
  // Real numbers stay numeric so spreadsheets can still sum columns.
  assert.equal(csvCell(-5), '-5');
  assert.equal(csvCell(12), '12');
});

test('toCsv writes a header and one escaped row per contributor', () => {
  const report = makeReport();
  const csv = toCsv(report);
  const lines = csv.split('\r\n');

  assert.equal(
    lines[0],
    'login,name,commits,additions,deletions,prs_opened,prs_merged,reviews,issues_opened,comments'
  );
  assert.equal(lines[1], 'alice,"Alice ""AJ"" | Anderson",2,12,3,1,1,0,1,2');
  assert.equal(lines[2], ",'=2+2,1,30,0,0,0,0,0,0");
  assert.equal(lines.at(-1), '', 'file ends with a newline');
  assert.ok(csv.endsWith('\r\n'));
});

test('toCsv leaves line columns empty when stats are unavailable', () => {
  const report = makeReport({ stats: null, limits: { statsAvailable: false } });
  const lines = toCsv(report).split('\r\n');
  assert.equal(lines[1], 'alice,"Alice ""AJ"" | Anderson",2,,,1,1,0,1,2');
});

test('toMarkdown includes the summary table, escapable names and notes', () => {
  const report = applyRange(makeReport(), '2026-09-07', '2026-09-30');
  const md = toMarkdown(report);

  assert.match(md, /^# Contribution report: acme\/project\n/);
  assert.match(md, /^- Repository: https:\/\/github\.com\/acme\/project$/m);
  assert.match(md, /^- Date range: Sep 7 – Sep 30, 2026$/m);
  assert.match(md, /^- Generated: 2026-12-24 \(UTC\) with TeamLens$/m);
  assert.match(md, /^- Contributors: 2$/m);
  assert.match(md, /^- Commits analysed: 3 \(~\+42 \/ ~−3 lines changed, approximate\)$/m);
  assert.match(md, /^- Pull requests: 1 opened, 1 merged$/m);
  assert.match(md, /^- Formal reviews: 0$/m);
  assert.match(md, /^- Issues opened: 1$/m);
  assert.match(md, /^- Comments written: 2$/m);

  assert.ok(md.includes('| Contributor | Commits | Lines (+/−) | PRs opened | PRs merged | Reviews | Issues | Comments |'));
  assert.ok(md.includes('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'));
  assert.ok(
    md.includes('| @alice (Alice "AJ" \\| Anderson) | 2 | ~+12 / −3 | 1 | 1 | 0 | 1 | 2 |'),
    'pipe characters are escaped and approximate lines are prefixed with ~'
  );
  assert.ok(md.includes('| =2+2 (unlinked) | 1 | ~+30 / −0 | 0 | 0 | 0 | 0 | 0 |'));

  assert.match(md, /## What stands out/);
  assert.match(md, /## Notes & limitations/);
  assert.match(md, /Activity is evidence, not a grade/);
  assert.match(md, /weekly contributor statistics/);
  assert.doesNotMatch(md, /Demo dataset/);
});

test('toMarkdown handles missing line stats and demo data', () => {
  const noStats = toMarkdown(makeReport({ stats: null, limits: { statsAvailable: false } }));
  assert.match(noStats, /^- Commits analysed: 3 \(line-change statistics unavailable\)$/m);
  assert.ok(noStats.includes('| @alice (Alice "AJ" \\| Anderson) | 2 | — | 1 | 1 | 0 | 1 | 2 |'));
  assert.match(noStats, /Line additions and deletions were not available/);

  const demo = toMarkdown(buildReport(buildDemoDataset(), { generatedAt: new Date('2026-12-24T12:00:00.000Z') }));
  assert.match(demo, /^# Contribution report: campus-marketplace\/campus-marketplace\n\n> Demo dataset/);
  assert.ok(demo.includes('- Date range: All time'));
  assert.ok(demo.includes('| @aishak (Aisha Khan) | 14 | +2,450 / −420 | 2 | 2 | 6 | 1 | 9 |'));
  assert.ok(demo.includes('| Sam Okafor (unlinked) | 6 | +980 / −140 | 0 | 0 | 0 | 0 | 0 |'));
  assert.ok(demo.includes('- Bot accounts excluded: dependabot[bot].'));
  assert.doesNotMatch(demo, /\(UTC\) with TeamLens\n- Date range: All time\n\n## Contributors/);
});

// Re-run buildReport with a local date range so the markdown shows "~" lines.
function applyRange(reportInput, fromDate, toDate) {
  const from = new Date(2026, 8, 7, 0, 0, 0, 0).toISOString();
  const to = new Date(2026, 8, 30, 23, 59, 59, 999).toISOString();
  void fromDate;
  void toDate;
  const dataset = {
    repo: reportInput.repo,
    range: { from, to },
    commits: [
      { sha: '1', isMerge: false, login: 'alice', avatarUrl: null, authorName: 'Alice "AJ" | Anderson', authorEmail: 'alice@example.com', date: '2026-09-07T10:00:00.000Z' },
      { sha: '2', isMerge: false, login: 'alice', avatarUrl: null, authorName: 'Alice "AJ" | Anderson', authorEmail: 'alice@example.com', date: '2026-09-08T10:00:00.000Z' },
      { sha: '3', isMerge: false, login: null, avatarUrl: null, authorName: '=2+2', authorEmail: 'formula@example.com', date: '2026-09-09T10:00:00.000Z' },
    ],
    stats: [
      { login: 'alice', weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 12, deletions: 3 }] },
      { login: null, email: 'formula@example.com', weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 30, deletions: 0 }] },
    ],
    pulls: [{ number: 1, login: 'alice', createdAt: '2026-09-08T09:00:00.000Z', mergedAt: '2026-09-09T09:00:00.000Z' }],
    // Self review on her own pull request: excluded, so the summary shows 0 reviews.
    reviews: [{ prNumber: 1, login: 'alice', state: 'APPROVED', submittedAt: '2026-09-09T10:00:00.000Z' }],
    issues: [{ number: 2, login: 'alice', createdAt: '2026-09-09T10:00:00.000Z' }],
    comments: [
      { login: 'alice', createdAt: '2026-09-09T11:00:00.000Z' },
      { login: 'alice', createdAt: '2026-09-09T12:00:00.000Z' },
    ],
    limits: { statsAvailable: true },
  };
  return buildReport(dataset, { generatedAt: new Date('2026-12-24T12:00:00.000Z') });
}
