import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchReportData, GitHubError, DEFAULT_LIMITS } from '../src/lib/github.js';
import { buildReport } from '../src/lib/report.js';

function json(data, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function empty(status = 204, headers = {}) {
  return new Response(null, { status, headers });
}

/** Tiny fake router: `routes` maps a pathname to (url, callIndex) => Response. */
function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    calls.push({ url, init });
    const handler = routes[url.pathname];
    if (!handler) throw new Error(`Unexpected request: ${url.pathname}${url.search}`);
    const result = typeof handler === 'function' ? await handler(url, calls.length) : handler;
    if (result instanceof Error) throw result;
    return result;
  };
  return { fetchImpl, calls };
}

const REPO_ROUTE = {
  owner: { login: 'acme', avatar_url: 'https://avatars.example/acme.png' },
  name: 'widgets',
  full_name: 'acme/widgets',
  description: 'Widgets for testing',
  html_url: 'https://github.com/acme/widgets',
  default_branch: 'main',
  stargazers_count: 7,
  forks_count: 2,
  created_at: '2026-01-01T00:00:00.000Z',
  pushed_at: '2026-09-21T00:00:00.000Z',
};

function commit(login, date, { merge = false, email = `${login ?? 'anon'}@example.com`, name = login ?? 'Anon' } = {}) {
  return {
    sha: `sha-${date}`,
    author: login ? { login, avatar_url: `https://avatars.example/${login}.png` } : null,
    commit: {
      author: { name, email, date },
      committer: { name, email, date },
    },
    parents: merge ? [{}, {}] : [{}],
  };
}

function pull(number, login, created_at, merged_at = null) {
  return {
    number,
    title: `Pull ${number}`,
    user: { login, avatar_url: null, type: 'User' },
    created_at,
    merged_at,
    closed_at: merged_at,
    state: merged_at ? 'closed' : 'open',
    draft: false,
    html_url: `https://github.com/acme/widgets/pull/${number}`,
  };
}

function issue(number, login, created_at, { isPull = false } = {}) {
  return {
    number,
    title: `Issue ${number}`,
    user: { login, avatar_url: null, type: 'User' },
    created_at,
    html_url: `https://github.com/acme/widgets/issues/${number}`,
    ...(isPull ? { pull_request: { url: 'https://api.github.com/…' } } : {}),
  };
}

function comment(login, created_at) {
  return { user: { login, avatar_url: null, type: 'User' }, created_at };
}

function review(login, state, submitted_at, type = 'User') {
  return { user: { login, avatar_url: null, type }, state, submitted_at };
}

const linkNext = '<https://api.github.com/repositories/1/pulls?page=2>; rel="next", <https://api.github.com/repositories/1/pulls?page=9>; rel="last"';

test('DEFAULT_LIMITS documents the request budget', () => {
  assert.equal(DEFAULT_LIMITS.commitPages, 5);
  assert.equal(DEFAULT_LIMITS.pullPages, 2);
  assert.equal(DEFAULT_LIMITS.issuePages, 2);
  assert.equal(DEFAULT_LIMITS.commentPages, 2);
  assert.equal(DEFAULT_LIMITS.reviewPullRequests, 20);
  assert.equal(DEFAULT_LIMITS.statsRetries, 2);
  assert.equal(DEFAULT_LIMITS.requestTimeoutMs, 15000);
});

test('fetchReportData collects, normalises and filters all activity types', async () => {
  const from = new Date('2026-09-01T00:00:00.000Z');
  const to = new Date('2026-09-30T23:59:59.999Z');
  const progress = [];
  const sleeps = [];
  let statsCalls = 0;

  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([
      commit('alice', '2026-09-05T10:00:00.000Z'),
      commit('bob', '2026-09-10T10:00:00.000Z', { merge: true }),
      commit('alice', '2026-08-20T10:00:00.000Z'),
    ]),
    '/repos/acme/widgets/stats/contributors': () => {
      statsCalls += 1;
      if (statsCalls === 1) return json({ message: 'Computing' }, { status: 202 });
      return json([
        {
          author: { login: 'alice', avatar_url: null, name: 'Alice A', email: 'alice@example.com' },
          weeks: [
            { w: Date.parse('2026-08-31T00:00:00.000Z') / 1000, a: 10, d: 1, c: 1 },
            { w: Date.parse('2026-09-07T00:00:00.000Z') / 1000, a: 20, d: 2, c: 1 },
            { w: Date.parse('2026-10-05T00:00:00.000Z') / 1000, a: 999, d: 99, c: 1 },
          ],
        },
        {
          author: { login: null, email: 'anon@example.com', name: 'Anon' },
          weeks: [{ w: Date.parse('2026-09-07T00:00:00.000Z') / 1000, a: 5, d: 0, c: 1 }],
        },
      ]);
    },
    '/repos/acme/widgets/pulls': json([
      pull(1, 'alice', '2026-09-05T09:00:00.000Z', '2026-09-12T09:00:00.000Z'),
      pull(2, 'alice', '2026-08-25T09:00:00.000Z', '2026-09-05T09:00:00.000Z'),
      pull(3, 'carol', '2026-09-20T09:00:00.000Z'),
    ]),
    '/repos/acme/widgets/issues': json([
      issue(10, 'carol', '2026-09-06T09:00:00.000Z'),
      issue(11, 'carol', '2026-09-21T09:00:00.000Z', { isPull: true }),
      issue(12, 'carol', '2026-08-20T09:00:00.000Z'),
      issue(13, 'dependabot[bot]', '2026-09-22T09:00:00.000Z'),
    ]),
    '/repos/acme/widgets/issues/comments': json([
      comment('carol', '2026-09-07T09:00:00.000Z'),
      comment('carol', '2026-08-21T09:00:00.000Z'),
    ]),
    '/repos/acme/widgets/pulls/comments': json([comment('bob', '2026-09-22T09:00:00.000Z')]),
    '/repos/acme/widgets/pulls/3/reviews': json([
      review('carol', 'COMMENTED', '2026-09-21T10:00:00.000Z'),
      review('bob', 'APPROVED', '2026-09-21T11:00:00.000Z'),
      review('bob', 'PENDING', null),
    ]),
    '/repos/acme/widgets/pulls/1/reviews': json([
      review('bob', 'APPROVED', '2026-09-12T10:00:00.000Z'),
    ]),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    from,
    to,
    fetchImpl,
    onProgress: (message) => progress.push(message),
    sleep: async (ms) => sleeps.push(ms),
    limits: { statsRetryDelayMs: 7 },
  });

  assert.deepEqual(sleeps, [7]);
  assert.equal(statsCalls, 2);

  // Progress messages are shown to the user while fetching.
  assert.ok(progress[0].includes('Reading repository'));
  assert.ok(progress.some((m) => m.includes('Fetching commits')));
  assert.ok(progress.some((m) => m.includes('Fetching pull requests')));
  assert.ok(progress.some((m) => m.includes('Fetching issues')));
  assert.ok(progress.some((m) => m.includes('pull request #3 (1 of 2)')));
  assert.ok(progress.some((m) => m.includes('pull request #1 (2 of 2)')));

  // Requests carry the expected filters and pagination params. Only the
  // CORS-safelisted Accept header is sent so browsers skip preflight requests.
  const paths = calls.map((c) => c.url.pathname);
  assert.equal(calls.length, 10);
  for (const call of calls) {
    assert.deepEqual(call.init.headers, { Accept: 'application/vnd.github+json' });
  }
  const commitCall = calls.find((c) => c.url.pathname.endsWith('/commits'));
  assert.equal(commitCall.url.searchParams.get('sha'), 'main');
  assert.equal(commitCall.url.searchParams.get('since'), from.toISOString());
  assert.equal(commitCall.url.searchParams.get('until'), to.toISOString());
  assert.equal(commitCall.url.searchParams.get('per_page'), '100');
  assert.equal(commitCall.url.searchParams.get('page'), '1');
  const pullsCall = calls.find((c) => c.url.pathname.endsWith('/pulls'));
  assert.equal(pullsCall.url.searchParams.get('state'), 'all');
  assert.equal(pullsCall.url.searchParams.get('sort'), 'created');
  assert.equal(pullsCall.url.searchParams.get('direction'), 'desc');
  assert.ok(paths.includes('/repos/acme/widgets/pulls/3/reviews'));
  assert.ok(paths.includes('/repos/acme/widgets/pulls/1/reviews'));

  // Normalised shapes keep only what the report needs.
  assert.equal(data.repo.fullName, 'acme/widgets');
  assert.equal(data.repo.defaultBranch, 'main');
  assert.equal(data.repo.owner, 'acme');
  assert.equal(data.repo.description, 'Widgets for testing');
  assert.equal(data.repo.avatarUrl, 'https://avatars.example/acme.png');
  assert.equal(data.repo.isDemo, false);
  assert.equal(data.commits.length, 3);
  assert.equal(data.commits[1].isMerge, true);
  assert.equal(data.commits[0].authorName, 'alice');
  assert.equal(data.commits[0].date, '2026-09-05T10:00:00.000Z');
  assert.equal(data.stats.length, 2);
  assert.equal(data.stats[0].weeks[0].weekStart, '2026-08-31T00:00:00.000Z');
  assert.equal(data.stats[0].weeks[0].additions, 10);
  assert.deepEqual(data.pulls.map((p) => p.number), [1, 3], 'pull request #2 was created before the range');
  assert.equal(data.pulls[0].mergedAt, '2026-09-12T09:00:00.000Z');
  assert.deepEqual(data.issues.map((i) => i.number), [10, 13], 'pull requests are removed from the issues endpoint');
  assert.equal(data.comments.length, 2);
  assert.deepEqual(data.comments.map((c) => c.kind), ['issue', 'review']);
  assert.equal(data.reviews.length, 3, 'pending reviews without submitted_at are dropped');
  assert.equal(data.requests, 10);
  assert.equal(data.limits.statsAvailable, true);
  assert.equal(data.limits.reviewsTruncated, false);
  assert.equal(data.limits.commitsTruncated, false);

  // The two modules compose into a report with the documented numbers.
  const report = buildReport(data, { generatedAt: new Date('2026-12-24T12:00:00.000Z') });
  assert.deepEqual(
    report.members.map((m) => m.id),
    ['login:alice', 'login:bob', 'login:carol']
  );
  assert.deepEqual(report.totals, {
    members: 3,
    commits: 1,
    additions: 30,
    deletions: 3,
    prsOpened: 2,
    prsMerged: 1,
    reviews: 2,
    issuesOpened: 1,
    comments: 2,
  });
  assert.equal(report.linesApproximate, true);
  assert.equal(report.meta.requests, 10);
  assert.deepEqual(report.meta.excludedBots, ['dependabot[bot]']);
});

test('fetchReportData paginates, honours Link rel=next and reports truncation', async () => {
  const manyPulls = (page) =>
    Array.from({ length: 100 }, (_, i) => pull(page * 100 + i, 'alice', '2026-09-05T09:00:00.000Z'));
  const manyIssues = Array.from({ length: 100 }, (_, i) => issue(i, 'alice', '2026-09-06T09:00:00.000Z'));
  const manyComments = Array.from({ length: 100 }, (_, i) => comment('alice', '2026-09-07T09:00:00.000Z'));
  const manyCommits = Array.from({ length: 100 }, (_, i) => commit('alice', `2026-09-${String((i % 28) + 1).padStart(2, '0')}T10:00:00.000Z`));
  const headers = { link: linkNext };

  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': (url) => json(manyCommits, { headers }),
    '/repos/acme/widgets/stats/contributors': empty(204),
    '/repos/acme/widgets/pulls': (url, callIndex) => json(manyPulls(Number(url.searchParams.get('page'))), { headers }),
    '/repos/acme/widgets/issues': json(manyIssues, { headers }),
    '/repos/acme/widgets/issues/comments': json(manyComments, { headers }),
    '/repos/acme/widgets/pulls/comments': json(manyComments, { headers }),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    fetchImpl,
    limits: { commitPages: 2, pullPages: 2, issuePages: 1, commentPages: 1, reviewPullRequests: 0 },
  });

  const count = (suffix) => calls.filter((c) => c.url.pathname === `/repos/acme/widgets/${suffix}`).length;
  assert.equal(count('commits'), 2);
  assert.equal(count('pulls'), 2);
  assert.equal(count('issues'), 1);
  assert.equal(count('issues/comments'), 1);
  assert.equal(count('pulls/comments'), 1);
  assert.equal(calls.length, 1 + 2 + 1 + 2 + 1 + 1 + 1);

  const commitPages = calls.filter((c) => c.url.pathname.endsWith('/commits')).map((c) => c.url.searchParams.get('page'));
  assert.deepEqual(commitPages, ['1', '2']);

  assert.equal(data.commits.length, 200);
  assert.equal(data.pulls.length, 200);
  assert.equal(data.issues.length, 100);
  assert.equal(data.comments.length, 200);
  assert.equal(data.requests, calls.length);
  assert.equal(data.limits.commitsTruncated, true);
  assert.equal(data.limits.pullsTruncated, true);
  assert.equal(data.limits.issuesTruncated, true);
  assert.equal(data.limits.issueCommentsTruncated, true);
  assert.equal(data.limits.reviewCommentsTruncated, true);
  assert.equal(data.limits.reviewsTruncated, true);
  assert.equal(data.limits.reviewsFetchedPrs, 0);
  assert.equal(data.limits.reviewsTotalPrs, 200);
  assert.deepEqual(data.stats, []);
  assert.equal(data.limits.statsAvailable, true);
});

test('fetchReportData does not claim truncation without rel=next', async () => {
  const manyCommits = Array.from({ length: 100 }, () => commit('alice', '2026-09-05T10:00:00.000Z'));
  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json(manyCommits, { headers: { link: '<https://api.github.com/x?page=1>; rel="prev"' } }),
    '/repos/acme/widgets/stats/contributors': empty(204),
    '/repos/acme/widgets/pulls': json([]),
    '/repos/acme/widgets/issues': json([]),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    fetchImpl,
    limits: { commitPages: 5, reviewPullRequests: 0 },
  });

  assert.equal(calls.filter((c) => c.url.pathname.endsWith('/commits')).length, 1);
  assert.equal(data.limits.commitsTruncated, false);
  assert.equal(data.commits.length, 100);
});

test('created-descending endpoints stop paging once a page reaches before the start date', async () => {
  const from = new Date('2026-09-15T00:00:00.000Z');
  const headers = { link: linkNext };
  const pullsPage1 = [
    ...Array.from({ length: 99 }, (_, i) => pull(i + 1, 'alice', '2026-09-20T09:00:00.000Z')),
    pull(500, 'alice', '2026-09-10T09:00:00.000Z'), // last item is older than `from`
  ];
  let pullsPage2Requested = false;
  const issuesPage1 = [
    ...Array.from({ length: 99 }, (_, i) => issue(i + 1, 'carol', '2026-09-20T09:00:00.000Z')),
    issue(500, 'carol', '2026-09-01T09:00:00.000Z'),
  ];

  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([]),
    '/repos/acme/widgets/stats/contributors': empty(204),
    '/repos/acme/widgets/pulls': (url) => {
      const page = Number(url.searchParams.get('page'));
      if (page > 1) {
        pullsPage2Requested = true;
        throw new Error('page 2 should not be requested');
      }
      return json(pullsPage1, { headers });
    },
    '/repos/acme/widgets/issues': json(issuesPage1, { headers }),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    from,
    fetchImpl,
    limits: { pullPages: 2, issuePages: 2, reviewPullRequests: 0 },
  });

  assert.equal(pullsPage2Requested, false);
  assert.equal(calls.filter((c) => c.url.pathname.endsWith('/pulls')).length, 1);
  assert.equal(calls.filter((c) => c.url.pathname.endsWith('/issues')).length, 1);
  assert.equal(data.pulls.length, 99);
  assert.equal(data.issues.length, 99);
  assert.equal(data.limits.pullsTruncated, false);
  assert.equal(data.limits.issuesTruncated, false);
});

test('fetchReportData fetches formal reviews for the newest pull requests only when capped', async () => {
  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([]),
    '/repos/acme/widgets/stats/contributors': empty(204),
    '/repos/acme/widgets/pulls': json([
      pull(1, 'alice', '2026-09-05T09:00:00.000Z'),
      pull(2, 'bob', '2026-09-20T09:00:00.000Z'),
      pull(3, 'carol', '2026-09-10T09:00:00.000Z'),
    ]),
    '/repos/acme/widgets/issues': json([]),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
    '/repos/acme/widgets/pulls/2/reviews': json([review('alice', 'APPROVED', '2026-09-21T09:00:00.000Z')]),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    fetchImpl,
    limits: { reviewPullRequests: 1 },
  });

  const reviewCalls = calls.filter((c) => /\/pulls\/\d+\/reviews$/.test(c.url.pathname));
  assert.deepEqual(reviewCalls.map((c) => c.url.pathname), ['/repos/acme/widgets/pulls/2/reviews']);
  assert.equal(data.reviews.length, 1);
  assert.equal(data.reviews[0].prNumber, 2);
  assert.equal(data.limits.reviewsTruncated, true);
  assert.equal(data.limits.reviewsFetchedPrs, 1);
  assert.equal(data.limits.reviewsTotalPrs, 3);
});

test('flags a pull request whose formal reviews continue past the first 100', async () => {
  const manyReviews = Array.from({ length: 100 }, () =>
    review('alice', 'COMMENTED', '2026-09-12T10:00:00.000Z')
  );
  const { fetchImpl } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([]),
    '/repos/acme/widgets/stats/contributors': empty(204),
    '/repos/acme/widgets/pulls': json([pull(1, 'bob', '2026-09-10T09:00:00.000Z')]),
    '/repos/acme/widgets/issues': json([]),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
    '/repos/acme/widgets/pulls/1/reviews': json(manyReviews, { headers: { link: linkNext } }),
  });

  const data = await fetchReportData({ owner: 'acme', repo: 'widgets', fetchImpl });
  assert.equal(data.limits.reviewsPageTruncated, true);
  assert.equal(data.reviews.length, 100);
  assert.equal(data.limits.reviewsTruncated, false);

  const report = buildReport(data);
  assert.match(report.notes.join('\n'), /more than 100 formal reviews/);
});

test('contributor stats retry on 202 and give up honestly after the retry budget', async () => {
  let statsCalls = 0;
  const sleeps = [];
  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([commit('alice', '2026-09-05T10:00:00.000Z')]),
    '/repos/acme/widgets/stats/contributors': () => {
      statsCalls += 1;
      return json({ message: 'Computing', documentation_url: 'https://docs.github.com' }, { status: 202 });
    },
    '/repos/acme/widgets/pulls': json([]),
    '/repos/acme/widgets/issues': json([]),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    fetchImpl,
    sleep: async (ms) => sleeps.push(ms),
    limits: { statsRetries: 2, statsRetryDelayMs: 25, reviewPullRequests: 0 },
  });

  assert.equal(statsCalls, 3, 'one initial attempt plus two retries');
  assert.deepEqual(sleeps, [25, 25]);
  assert.equal(data.stats, null);
  assert.equal(data.limits.statsAvailable, false);
  assert.equal(data.requests, 1 + 1 + 3 + 1 + 1 + 1 + 1);

  const report = buildReport(data);
  assert.equal(report.lineStatsAvailable, false);
  assert.equal(report.members[0].additions, null);
  assert.match(report.notes.join('\n'), /Line additions and deletions were not available/);
});

test('contributor stats accept 202 followed by 204 as an empty repository history', async () => {
  let statsCalls = 0;
  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([]),
    '/repos/acme/widgets/stats/contributors': () => {
      statsCalls += 1;
      return statsCalls === 1 ? empty(202) : empty(204);
    },
    '/repos/acme/widgets/pulls': json([]),
    '/repos/acme/widgets/issues': json([]),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
  });

  const data = await fetchReportData({
    owner: 'acme',
    repo: 'widgets',
    fetchImpl,
    sleep: async () => {},
    limits: { reviewPullRequests: 0 },
  });

  assert.equal(statsCalls, 2);
  assert.deepEqual(data.stats, []);
  assert.equal(data.limits.statsAvailable, true);
  assert.equal(calls.filter((c) => c.url.pathname.endsWith('/stats/contributors')).length, 2);
});

test('rate limits and HTTP errors become helpful GitHubError instances', async (t) => {
  const cases = [
    {
      name: '404 not found',
      response: json({ message: 'Not Found' }, { status: 404 }),
      kind: 'not-found',
      status: 404,
      message: /Repository not found\. Check the spelling/,
    },
    {
      name: '409 empty repository',
      response: json({ message: 'Git Repository is empty.' }, { status: 409 }),
      kind: 'empty',
      status: 409,
      message: /repository is empty/,
    },
    {
      name: '451 unavailable for legal reasons',
      response: json({ message: 'Repository access blocked' }, { status: 451 }),
      kind: 'unavailable',
      status: 451,
      message: /unavailable for legal reasons/,
    },
    {
      name: '500 server error',
      response: json({ message: 'boom' }, { status: 502 }),
      kind: 'server',
      status: 502,
      message: /server problem \(HTTP 502\)/,
    },
    {
      name: '403 rate limit with reset time',
      response: json(
        { message: 'API rate limit exceeded for 203.0.113.5.' },
        { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1900000000' } }
      ),
      kind: 'rate-limit',
      status: 403,
      message: /anonymous request limit was reached\. Try again after/,
      resetAt: 1900000000 * 1000,
    },
    {
      name: '429 secondary rate limit with Retry-After',
      response: json(
        { message: 'You have exceeded a secondary rate limit.' },
        { status: 429, headers: { 'retry-after': '60' } }
      ),
      kind: 'rate-limit',
      status: 429,
      message: /wait about a minute/,
    },
    {
      name: '403 without rate-limit hints stays unknown',
      response: json({ message: 'Forbidden' }, { status: 403, headers: { 'x-ratelimit-remaining': '55' } }),
      kind: 'unknown',
      status: 403,
      message: /HTTP 403: Forbidden/,
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, async () => {
      const { fetchImpl } = fakeFetch({ '/repos/acme/widgets': testCase.response });
      await assert.rejects(
        fetchReportData({ owner: 'acme', repo: 'widgets', fetchImpl }),
        (error) => {
          assert.ok(error instanceof GitHubError, 'is a GitHubError');
          assert.ok(error instanceof Error);
          assert.equal(error.name, 'GitHubError');
          assert.equal(error.kind, testCase.kind);
          assert.equal(error.status, testCase.status);
          assert.match(error.message, testCase.message);
          if (testCase.resetAt != null) assert.equal(error.resetAt.getTime(), testCase.resetAt);
          return true;
        }
      );
    });
  }
});

test('network failures are wrapped with a friendly message', async () => {
  const fetchImpl = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(fetchReportData({ owner: 'acme', repo: 'widgets', fetchImpl }), (error) => {
    assert.ok(error instanceof GitHubError);
    assert.equal(error.kind, 'network');
    assert.equal(error.status, null);
    assert.match(error.message, /Could not reach GitHub/);
    assert.ok(error.cause instanceof TypeError);
    return true;
  });
});

test('a stalled request times out with a clear timeout error', async () => {
  const fetchImpl = (_url, init) =>
    new Promise((_resolve, reject) => {
      assert.ok(init.signal, 'a timeout signal is attached to the request');
      // AbortSignal.timeout() uses an unref'd timer, so keep the event loop
      // alive until the abort fires (Node 22 would otherwise exit early and
      // cancel the test). If the request is never aborted, fail explicitly.
      const keepAlive = setTimeout(() => reject(new Error('request was never aborted')), 2000);
      init.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(keepAlive);
          reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError'));
        },
        { once: true }
      );
    });

  await assert.rejects(
    fetchReportData({
      owner: 'acme',
      repo: 'widgets',
      fetchImpl,
      limits: { requestTimeoutMs: 25 },
    }),
    (error) => {
      assert.ok(error instanceof GitHubError);
      assert.equal(error.kind, 'timeout');
      assert.equal(error.status, null);
      assert.match(error.message, /took too long to respond/);
      assert.equal(error.cause?.name, 'TimeoutError');
      return true;
    }
  );
});

test('request URLs are built from the API root and never include credentials', async () => {
  const { fetchImpl, calls } = fakeFetch({
    '/repos/acme/widgets': json(REPO_ROUTE),
    '/repos/acme/widgets/commits': json([]),
    '/repos/acme/widgets/stats/contributors': empty(204),
    '/repos/acme/widgets/pulls': json([]),
    '/repos/acme/widgets/issues': json([]),
    '/repos/acme/widgets/issues/comments': json([]),
    '/repos/acme/widgets/pulls/comments': json([]),
  });
  await fetchReportData({ owner: 'acme', repo: 'widgets', fetchImpl, limits: { reviewPullRequests: 0 } });

  for (const call of calls) {
    assert.equal(call.url.origin, 'https://api.github.com');
    assert.equal(call.url.username, '');
    assert.equal(call.init.headers.Authorization, undefined);
    assert.equal(Object.keys(call.init).includes('credentials'), false);
  }
});
