import test from 'node:test';
import assert from 'node:assert/strict';

import { buildReport, isBotLogin, weekStartISO } from '../src/lib/report.js';
import { buildChart } from '../src/lib/chart.js';
import { buildDemoDataset } from '../src/lib/demo-data.js';

const REPO = {
  owner: 'acme',
  name: 'project',
  fullName: 'acme/project',
  description: 'A test project',
  htmlUrl: 'https://github.com/acme/project',
  defaultBranch: 'main',
  stars: 1,
  forks: 0,
  avatarUrl: null,
  isDemo: false,
};

function commit(login, date, extra = {}) {
  return {
    sha: 'sha',
    isMerge: false,
    login,
    avatarUrl: null,
    authorName: login ? login[0].toUpperCase() + login.slice(1) : 'Anon',
    authorEmail: login ? `${login}@example.com` : 'anon@example.com',
    date,
    ...extra,
  };
}

function dataset(overrides = {}) {
  return {
    repo: REPO,
    range: { from: null, to: null },
    commits: [],
    stats: [],
    pulls: [],
    reviews: [],
    issues: [],
    comments: [],
    limits: {},
    ...overrides,
  };
}

function byId(report) {
  return Object.fromEntries(report.members.map((member) => [member.id, member]));
}

test('isBotLogin recognises bot accounts only', () => {
  assert.equal(isBotLogin('dependabot[bot]'), true);
  assert.equal(isBotLogin('github-actions[BOT]'), true);
  assert.equal(isBotLogin('alice'), false);
  assert.equal(isBotLogin(null), false);
  assert.equal(isBotLogin('bot'), false);
});

test('aggregates activity per login and excludes bots, merges and self-reviews', () => {
  const data = dataset({
    commits: [
      commit('alice', '2026-09-07T10:00:00.000Z', { authorName: 'Alice Anderson', avatarUrl: 'https://example.test/a.png' }),
      commit('alice', '2026-09-08T10:00:00.000Z', { authorName: 'Alice Anderson' }),
      commit('alice', '2026-09-09T10:00:00.000Z', { authorName: 'Alice Anderson' }),
      commit('bob', '2026-09-08T11:00:00.000Z'),
      commit('alice', '2026-09-10T10:00:00.000Z', { isMerge: true }),
      commit('dependabot[bot]', '2026-09-10T11:00:00.000Z'),
      commit(null, '2026-09-09T12:00:00.000Z', { authorName: 'Ghost Writer', authorEmail: 'Ghost@Example.com' }),
      commit(null, '2026-09-10T12:00:00.000Z', { authorName: 'Ghost Writer', authorEmail: 'ghost@example.com' }),
      commit(null, '2026-09-11T12:00:00.000Z', { authorName: 'No Email', authorEmail: '' }),
    ],
    stats: [
      {
        login: 'alice',
        weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 100, deletions: 10 }],
      },
      {
        login: 'bob',
        weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 50, deletions: 5 }],
      },
      {
        login: null,
        email: 'ghost@example.com',
        weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 30, deletions: 3 }],
      },
      {
        login: 'stranger',
        weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 999, deletions: 999 }],
      },
      {
        login: 'dependabot[bot]',
        weeks: [{ weekStart: '2026-09-06T00:00:00.000Z', additions: 500, deletions: 500 }],
      },
    ],
    pulls: [
      { number: 1, login: 'alice', createdAt: '2026-09-09T09:00:00.000Z', mergedAt: '2026-09-10T09:00:00.000Z' },
      { number: 2, login: 'carol', createdAt: '2026-09-11T09:00:00.000Z', mergedAt: null },
      { number: 3, login: 'dependabot[bot]', isBot: true, createdAt: '2026-09-11T09:00:00.000Z', mergedAt: '2026-09-11T10:00:00.000Z' },
    ],
    reviews: [
      { prNumber: 1, login: 'bob', state: 'APPROVED', submittedAt: '2026-09-09T12:00:00.000Z' },
      { prNumber: 2, login: 'carol', state: 'COMMENTED', submittedAt: '2026-09-11T12:00:00.000Z' },
      { prNumber: 1, login: 'alice', state: 'COMMENTED', submittedAt: '2026-09-10T12:00:00.000Z' },
      { prNumber: 2, login: 'alice', state: 'PENDING', submittedAt: '2026-09-11T13:00:00.000Z' },
      { prNumber: 2, login: 'bob', state: 'CHANGES_REQUESTED', submittedAt: '2026-09-12T10:00:00.000Z' },
    ],
    issues: [
      { number: 10, login: 'carol', createdAt: '2026-09-12T09:00:00.000Z' },
      { number: 11, login: 'dependabot[bot]', isBot: true, createdAt: '2026-09-12T09:00:00.000Z' },
    ],
    comments: [
      { login: 'carol', createdAt: '2026-09-12T10:00:00.000Z' },
      { login: 'carol', createdAt: '2026-09-12T11:00:00.000Z' },
      { login: 'alice', createdAt: '2026-09-12T12:00:00.000Z' },
      { login: 'dependabot[bot]', isBot: true, createdAt: '2026-09-12T13:00:00.000Z' },
    ],
  });

  const report = buildReport(data, { generatedAt: new Date('2026-12-24T12:00:00.000Z') });
  const members = byId(report);

  assert.deepEqual(
    report.members.map((m) => m.id),
    ['login:alice', 'anon:ghost@example.com', 'login:bob', 'login:carol']
  );

  const alice = members['login:alice'];
  assert.equal(alice.displayName, 'Alice Anderson');
  assert.equal(alice.isAnonymous, false);
  assert.equal(alice.avatarUrl, 'https://example.test/a.png');
  assert.equal(alice.commits, 3);
  assert.equal(alice.additions, 100);
  assert.equal(alice.deletions, 10);
  assert.equal(alice.prsOpened, 1);
  assert.equal(alice.prsMerged, 1);
  assert.equal(alice.reviews, 0);
  assert.equal(alice.issuesOpened, 0);
  assert.equal(alice.comments, 1);
  assert.equal(alice.activity, 6);
  assert.equal(alice.firstActivity, '2026-09-07T10:00:00.000Z');
  assert.equal(alice.lastActivity, '2026-09-12T12:00:00.000Z');

  const ghost = members['anon:ghost@example.com'];
  assert.equal(ghost.isAnonymous, true);
  assert.equal(ghost.login, null);
  assert.equal(ghost.displayName, 'Ghost Writer');
  assert.equal(ghost.commits, 2);
  assert.equal(ghost.additions, 30);
  assert.equal(ghost.deletions, 3);

  const bob = members['login:bob'];
  assert.equal(bob.commits, 1);
  assert.equal(bob.reviews, 2);
  assert.equal(bob.displayName, 'Bob');

  const carol = members['login:carol'];
  assert.equal(carol.commits, 0);
  assert.equal(carol.prsOpened, 1);
  assert.equal(carol.prsMerged, 0);
  assert.equal(carol.reviews, 0, 'reviews on her own pull request do not count');
  assert.equal(carol.issuesOpened, 1);
  assert.equal(carol.comments, 2);
  assert.equal(carol.activity, 4);

  assert.deepEqual(report.totals, {
    members: 4,
    commits: 6,
    additions: 180,
    deletions: 18,
    prsOpened: 2,
    prsMerged: 1,
    reviews: 2,
    issuesOpened: 1,
    comments: 3,
  });
  assert.equal(report.lineStatsAvailable, true);
  assert.equal(report.linesApproximate, false);
  assert.deepEqual(report.meta.excludedBots, ['dependabot[bot]']);
  assert.equal(report.meta.mergesExcluded, 1);
  assert.equal(report.meta.unattributedEvents, 1);

  const notes = report.notes.join('\n');
  assert.match(notes, /evidence, not a grade/);
  assert.match(notes, /Bot accounts excluded: dependabot\[bot\]/);
  assert.match(notes, /1 merge commit excluded/);
  assert.match(notes, /1 contributor has commits not linked to a GitHub account/);

  assert.equal(report.insights.length, 3);
  assert.equal(report.insights[0].tone, 'info');
  assert.match(report.insights[0].text, /Alice Anderson made 50% of the commits \(3 of 6\)/);
  assert.match(report.insights[1].text, /Formal reviews: 2 in total, led by Bob \(2\)/);
  assert.match(report.insights[2].text, /1 issue opened and 3 comments written.*carol wrote the most comments \(2\)/);
});

test('date range filters every activity type and flags weekly line stats as approximate', () => {
  const data = dataset({
    range: { from: '2026-09-01T00:00:00.000Z', to: '2026-09-30T23:59:59.999Z' },
    commits: [
      commit('alice', '2026-08-31T23:59:59.999Z'),
      commit('alice', '2026-09-15T10:00:00.000Z'),
      commit('alice', '2026-10-01T00:00:00.000Z'),
    ],
    pulls: [
      { number: 1, login: 'alice', createdAt: '2026-09-02T09:00:00.000Z', mergedAt: '2026-09-20T09:00:00.000Z', state: 'closed' },
      { number: 2, login: 'alice', createdAt: '2026-08-25T09:00:00.000Z', mergedAt: '2026-09-05T09:00:00.000Z', state: 'closed' },
      { number: 3, login: 'alice', createdAt: '2026-09-28T09:00:00.000Z', mergedAt: '2026-10-03T09:00:00.000Z', state: 'closed' },
      { number: 4, login: 'bob', createdAt: '2026-09-29T09:00:00.000Z', mergedAt: '2026-09-29T10:00:00.000Z', state: 'closed' },
    ],
    reviews: [
      { prNumber: 1, login: 'bob', state: 'APPROVED', submittedAt: '2026-09-19T09:00:00.000Z' },
      { prNumber: 4, login: 'bob', state: 'APPROVED', submittedAt: '2026-09-29T11:00:00.000Z' },
      { prNumber: 1, login: 'bob', state: 'COMMENTED', submittedAt: '2026-10-02T09:00:00.000Z' },
      { prNumber: 1, login: 'bob', state: 'PENDING', submittedAt: '2026-09-19T10:00:00.000Z' },
    ],
    issues: [
      { number: 20, login: 'bob', createdAt: '2026-08-20T09:00:00.000Z' },
      { number: 21, login: 'bob', createdAt: '2026-09-10T09:00:00.000Z' },
      { number: 22, login: 'bob', createdAt: '2026-10-05T09:00:00.000Z' },
    ],
    comments: [
      { login: 'bob', createdAt: '2026-09-15T09:00:00.000Z' },
      { login: 'bob', createdAt: '2026-10-01T00:00:00.000Z' },
      { login: 'bob', createdAt: '2026-08-31T23:59:59.999Z' },
    ],
    stats: [
      {
        login: 'alice',
        weeks: [
          { weekStart: '2026-08-23T00:00:00.000Z', additions: 1000, deletions: 100 }, // ends before range
          { weekStart: '2026-08-30T00:00:00.000Z', additions: 10, deletions: 1 }, // overlaps Sep 1
          { weekStart: '2026-09-06T00:00:00.000Z', additions: 0, deletions: 0 },
          { weekStart: '2026-09-27T00:00:00.000Z', additions: 20, deletions: 2 }, // overlaps Sep 30
          { weekStart: '2026-10-04T00:00:00.000Z', additions: 4000, deletions: 400 }, // starts after range
        ],
      },
      {
        login: 'bob',
        weeks: [{ weekStart: '2026-09-13T00:00:00.000Z', additions: 5, deletions: 1 }],
      },
    ],
  });

  const report = buildReport(data, { generatedAt: '2026-12-24T12:00:00.000Z' });
  const members = byId(report);

  assert.deepEqual(report.members.map((m) => m.id), ['login:alice', 'login:bob']);
  assert.equal(members['login:alice'].commits, 1);
  assert.equal(members['login:alice'].prsOpened, 2, 'PRs #1 and #3 were created inside the range');
  assert.equal(members['login:alice'].prsMerged, 2, 'PRs #1 and #2 were merged inside the range');
  assert.equal(members['login:alice'].additions, 30);
  assert.equal(members['login:alice'].deletions, 3);

  assert.equal(members['login:bob'].commits, 0);
  assert.equal(members['login:bob'].prsOpened, 1);
  assert.equal(members['login:bob'].prsMerged, 1);
  assert.equal(members['login:bob'].reviews, 1);
  assert.equal(members['login:bob'].issuesOpened, 1);
  assert.equal(members['login:bob'].comments, 1);
  assert.equal(members['login:bob'].additions, 5);

  assert.equal(report.totals.additions, 35);
  assert.equal(report.totals.deletions, 4);
  assert.equal(report.linesApproximate, true);

  const notes = report.notes.join('\n');
  assert.match(notes, /weekly contributor statistics/);
  assert.match(notes, /included by creation date/);
  assert.doesNotMatch(notes, /not available/);
});

test('handles missing line stats without crashing or inventing zeros', () => {
  const report = buildReport(
    dataset({
      stats: null,
      limits: { statsAvailable: false },
      commits: [commit('alice', '2026-09-07T10:00:00.000Z')],
    })
  );

  assert.equal(report.lineStatsAvailable, false);
  assert.equal(report.members[0].additions, null);
  assert.equal(report.members[0].deletions, null);
  assert.equal(report.totals.additions, null);
  assert.equal(report.totals.deletions, null);
  assert.match(report.notes.join('\n'), /Line additions and deletions were not available/);
  assert.equal(report.insights.length, 1);
});

test('flags fetch limits in notes', () => {
  const report = buildReport(
    dataset({
      commits: [commit('alice', '2026-09-07T10:00:00.000Z')],
      limits: {
        commitsTruncated: true,
        pullsTruncated: true,
        issuesTruncated: true,
        issueCommentsTruncated: false,
        reviewCommentsTruncated: true,
        reviewsTruncated: true,
        reviewsPageTruncated: true,
        reviewsFetchedPrs: 20,
        reviewsTotalPrs: 26,
        statsAvailable: true,
        maxCommits: 500,
        maxPulls: 200,
        maxIssues: 200,
        maxComments: 200,
      },
    })
  );

  const notes = report.notes.join('\n');
  assert.match(notes, /limit: 500 commits/);
  assert.match(notes, /limit: 200\)/);
  assert.match(notes, /limit: 200 per comment type/);
  assert.match(notes, /20 most recent of 26 pull requests in range/);
  assert.match(notes, /more than 100 formal reviews/);
});

test('insights warn when commits are concentrated, but not for solo projects', () => {
  const concentrated = buildReport(
    dataset({
      commits: [
        ...Array.from({ length: 8 }, (_, i) => commit('alice', `2026-09-${String(7 + i).padStart(2, '0')}T10:00:00.000Z`)),
        commit('bob', '2026-09-20T10:00:00.000Z'),
        commit('carol', '2026-09-21T10:00:00.000Z'),
      ],
    })
  );
  assert.equal(concentrated.insights[0].tone, 'warn');
  assert.match(concentrated.insights[0].text, /80% of the commits \(8 of 10\)/);
  assert.match(concentrated.insights[0].text, /concentrated in one person/);

  const solo = buildReport(
    dataset({
      commits: Array.from({ length: 12 }, (_, i) => commit('alice', `2026-09-${String(7 + i).padStart(2, '0')}T10:00:00.000Z`)),
    })
  );
  assert.equal(solo.insights[0].tone, 'info');
  assert.doesNotMatch(solo.insights[0].text, /concentrated/);
});

test('weekly series uses Monday UTC buckets and fills empty weeks', () => {
  assert.equal(weekStartISO('2026-09-07T00:00:00.000Z'), '2026-09-07T00:00:00.000Z');
  assert.equal(weekStartISO('2026-09-13T23:59:59.000Z'), '2026-09-07T00:00:00.000Z');
  assert.equal(weekStartISO('2026-09-23T10:00:00.000Z'), '2026-09-21T00:00:00.000Z');
  assert.equal(weekStartISO('not a date'), null);

  const report = buildReport(
    dataset({
      commits: [
        commit('alice', '2026-09-07T10:00:00.000Z'),
        commit('bob', '2026-09-23T10:00:00.000Z'),
        commit('alice', '2026-09-23T12:00:00.000Z'),
      ],
    })
  );

  assert.equal(report.weekly.length, 3);
  assert.deepEqual(report.weekly[0], {
    start: '2026-09-07T00:00:00.000Z',
    total: 1,
    members: { 'login:alice': 1 },
  });
  assert.deepEqual(report.weekly[1], {
    start: '2026-09-14T00:00:00.000Z',
    total: 0,
    members: {},
  });
  assert.deepEqual(report.weekly[2], {
    start: '2026-09-21T00:00:00.000Z',
    total: 2,
    members: { 'login:alice': 1, 'login:bob': 1 },
  });

  const activity = report.members.reduce((total, member) => total + member.activity, 0);
  assert.equal(report.weekly.reduce((total, week) => total + week.total, 0), activity);
});

test('buildChart keeps the most active people and groups the rest as Other', () => {
  const commits = Array.from({ length: 9 }, (_, i) =>
    commit(`user${i + 1}`, `2026-09-${String(7 + (i % 3)).padStart(2, '0')}T10:00:00.000Z`)
  );
  // Give user9 extra activity so the ranking is not just alphabetical.
  commits.push(commit('user9', '2026-09-09T11:00:00.000Z'), commit('user9', '2026-09-10T11:00:00.000Z'));
  const report = buildReport(dataset({ commits }));
  const chart = buildChart(report);

  assert.equal(report.members.length, 9);
  assert.equal(chart.series.length, 8);
  assert.equal(chart.series.at(-1).id, '__other__');
  assert.equal(chart.series.at(-1).label, 'Other');
  assert.equal(chart.series[0].id, 'login:user9');
  assert.equal(chart.weeks.length, 1);
  assert.equal(chart.weeks[0].total, 11);
  assert.equal(chart.series.reduce((total, s) => total + (chart.weeks[0].segments.find((x) => x.id === s.id)?.value ?? 0), 0), 11);
  assert.equal(chart.weeks[0].segments.at(-1).id, '__other__');
  assert.equal(chart.weeks[0].segments.at(-1).value, 2, 'the two remaining one-commit members are grouped');
  assert.equal(chart.maxTotal, 11);
  assert.equal(chart.totalEvents, 11);
  assert.equal(chart.peak.start, '2026-09-07T00:00:00.000Z');

  const small = buildReport(
    dataset({ commits: [commit('alice', '2026-09-07T10:00:00.000Z'), commit('bob', '2026-09-08T10:00:00.000Z')] })
  );
  const smallChart = buildChart(small);
  assert.equal(smallChart.series.length, 2);
  assert.ok(smallChart.series.every((s) => s.id !== '__other__'));

  const empty = buildChart(buildReport(dataset()));
  assert.deepEqual(empty, { series: [], weeks: [], maxTotal: 0, totalEvents: 0, peak: null });
});

test('the bundled demo dataset produces the documented numbers', () => {
  const report = buildReport(buildDemoDataset(), { generatedAt: new Date('2026-12-24T12:00:00.000Z') });

  assert.equal(report.repo.isDemo, true);
  assert.deepEqual(report.members.map((m) => m.login), ['aishak', 'marcosilva', 'priyanair', null, 'tbecker']);
  assert.equal(byId(report)['anon:sam.okafor@example.edu'].displayName, 'Sam Okafor');
  assert.equal(byId(report)['anon:sam.okafor@example.edu'].isAnonymous, true);

  assert.deepEqual(report.totals, {
    members: 5,
    commits: 44,
    additions: 7570,
    deletions: 1645,
    prsOpened: 10,
    prsMerged: 8,
    reviews: 16,
    issuesOpened: 5,
    comments: 27,
  });

  const expected = {
    aishak: { commits: 14, additions: 2450, deletions: 420, prsOpened: 2, prsMerged: 2, reviews: 6, issuesOpened: 1, comments: 9, activity: 34 },
    marcosilva: { commits: 11, additions: 1980, deletions: 610, prsOpened: 3, prsMerged: 2, reviews: 4, issuesOpened: 1, comments: 7, activity: 28 },
    priyanair: { commits: 9, additions: 1740, deletions: 380, prsOpened: 3, prsMerged: 2, reviews: 5, issuesOpened: 1, comments: 8, activity: 28 },
    tbecker: { commits: 4, additions: 420, deletions: 95, prsOpened: 2, prsMerged: 2, reviews: 1, issuesOpened: 2, comments: 3, activity: 14 },
  };
  const members = byId(report);
  for (const [login, fields] of Object.entries(expected)) {
    const member = members[`login:${login}`];
    for (const [key, value] of Object.entries(fields)) {
      assert.equal(member[key], value, `${login}.${key}`);
    }
  }

  const sam = members['anon:sam.okafor@example.edu'];
  assert.equal(sam.commits, 6);
  assert.equal(sam.additions, 980);
  assert.equal(sam.deletions, 140);
  assert.equal(sam.activity, 6);

  assert.deepEqual(report.meta.excludedBots, ['dependabot[bot]']);
  assert.equal(report.meta.mergesExcluded, 3);
  assert.equal(report.linesApproximate, false);
  assert.equal(report.weekly.length, 6);
  assert.equal(report.weekly[0].start, '2026-09-07T00:00:00.000Z');
  assert.equal(report.weekly.at(-1).start, '2026-10-12T00:00:00.000Z');
  assert.equal(report.weekly.reduce((total, week) => total + week.total, 0), 110);

  assert.match(report.insights[0].text, /Aisha Khan made 32% of the commits \(14 of 44\)/);
  assert.match(report.notes.join('\n'), /Bot accounts excluded: dependabot\[bot\]/);
  assert.match(report.notes.join('\n'), /3 merge commits excluded/);
});
