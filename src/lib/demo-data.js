// A small, entirely fictional dataset used by the "See a demo report" button,
// by the README screenshot and by tests. Shapes match the normalised data
// returned by fetchReportData() in github.js.

const HOUR = 3_600_000;

const PEOPLE = {
  aishak: { login: 'aishak', name: 'Aisha Khan', email: 'aisha@example.edu' },
  marcosilva: { login: 'marcosilva', name: 'Marco Silva', email: 'marco@example.edu' },
  priyanair: { login: 'priyanair', name: 'Priya Nair', email: 'priya@example.edu' },
  tbecker: { login: 'tbecker', name: 'Tom Becker', email: 'tom@example.edu' },
  sam: { login: null, name: 'Sam Okafor', email: 'sam.okafor@example.edu' },
  bot: { login: 'dependabot[bot]', name: 'dependabot[bot]', email: '49699333+dependabot[bot]@users.noreply.github.com', isBot: true },
};

let shaCounter = 0;

function after(startIso, index, stepHours) {
  return new Date(Date.parse(startIso) + index * stepHours * HOUR).toISOString();
}

function actor(key) {
  const person = PEOPLE[key];
  return { login: person.login, avatarUrl: null, isBot: Boolean(person.isBot) };
}

function makeCommits(key, count, first, stepHours, { merge = false } = {}) {
  const person = PEOPLE[key];
  return Array.from({ length: count }, (_, index) => ({
    sha: `demo${(++shaCounter).toString(16).padStart(6, '0')}`,
    isMerge: merge,
    login: person.login,
    avatarUrl: null,
    isBot: Boolean(person.isBot),
    authorName: person.name,
    authorEmail: person.email,
    date: after(first, index, stepHours),
  }));
}

function makeComments(key, count, first, stepHours) {
  return Array.from({ length: count }, (_, index) => ({
    kind: index % 3 === 1 ? 'review' : 'issue',
    ...actor(key),
    createdAt: after(first, index, stepHours),
  }));
}

function pull(number, title, key, createdAt, mergedAt, overrides = {}) {
  return {
    number,
    title,
    ...actor(key),
    createdAt,
    mergedAt,
    closedAt: mergedAt,
    state: mergedAt ? 'closed' : 'open',
    draft: false,
    htmlUrl: null,
    ...overrides,
  };
}

function review(prNumber, key, state, submittedAt) {
  return { prNumber, ...actor(key), state, submittedAt };
}

function issue(number, title, key, createdAt) {
  return { number, title, ...actor(key), createdAt, htmlUrl: null };
}

/** Returns a fresh copy of the demo dataset on every call. */
export function buildDemoDataset() {
  shaCounter = 0;

  const commits = [
    ...makeCommits('aishak', 14, '2026-09-07T09:15:00.000Z', 57),
    ...makeCommits('marcosilva', 11, '2026-09-08T14:30:00.000Z', 82),
    ...makeCommits('priyanair', 9, '2026-09-09T11:00:00.000Z', 100),
    ...makeCommits('tbecker', 4, '2026-09-16T16:00:00.000Z', 168),
    ...makeCommits('sam', 6, '2026-09-12T12:00:00.000Z', 130),
    // Merge commits (excluded from counts by buildReport)
    ...makeCommits('marcosilva', 1, '2026-09-11T15:00:00.000Z', 1, { merge: true }),
    ...makeCommits('aishak', 1, '2026-09-12T18:30:00.000Z', 1, { merge: true }),
    ...makeCommits('aishak', 1, '2026-10-09T17:00:00.000Z', 1, { merge: true }),
    // Automation commits (excluded from counts by buildReport)
    ...makeCommits('bot', 2, '2026-10-10T08:00:00.000Z', 0.1),
  ];

  const weekStarts = [
    '2026-09-06T00:00:00.000Z',
    '2026-09-13T00:00:00.000Z',
    '2026-09-20T00:00:00.000Z',
    '2026-09-27T00:00:00.000Z',
    '2026-10-04T00:00:00.000Z',
    '2026-10-11T00:00:00.000Z',
  ];
  const statsRows = [
    ['aishak', [[320, 40], [410, 70], [380, 55], [520, 90], [480, 85], [340, 80]]],
    ['marcosilva', [[260, 60], [330, 90], [290, 70], [420, 120], [350, 110], [330, 160]]],
    ['priyanair', [[180, 30], [300, 50], [260, 60], [350, 80], [300, 70], [350, 90]]],
    ['tbecker', [[0, 0], [120, 20], [80, 15], [140, 30], [40, 10], [40, 20]]],
    ['sam', [[90, 10], [210, 25], [180, 20], [160, 35], [200, 30], [140, 20]]],
    ['bot', [[0, 0], [0, 0], [0, 0], [0, 0], [60, 40], [0, 0]]],
  ].map(([key, values]) => {
    const person = PEOPLE[key];
    return {
      login: person.login,
      avatarUrl: null,
      name: person.name,
      email: person.email,
      weeks: weekStarts.map((weekStart, index) => ({
        weekStart,
        additions: values[index][0],
        deletions: values[index][1],
      })),
    };
  });

  const pulls = [
    pull(12, 'Add listing search filters', 'aishak', '2026-09-10T10:20:00.000Z', '2026-09-12T18:30:00.000Z'),
    pull(13, 'Set up database schema and seed data', 'marcosilva', '2026-09-09T15:00:00.000Z', '2026-09-11T15:00:00.000Z'),
    pull(14, 'Add email login page', 'priyanair', '2026-09-15T09:40:00.000Z', '2026-09-17T20:10:00.000Z'),
    pull(15, 'Fix image upload for large files', 'tbecker', '2026-09-24T13:05:00.000Z', '2026-09-25T16:45:00.000Z'),
    pull(16, 'Add item detail page', 'tbecker', '2026-09-29T11:30:00.000Z', '2026-10-01T19:00:00.000Z'),
    pull(17, 'Make navbar work on small screens', 'marcosilva', '2026-10-02T14:15:00.000Z', '2026-10-03T12:00:00.000Z'),
    pull(18, 'Write local setup guide', 'priyanair', '2026-10-06T10:00:00.000Z', '2026-10-07T18:20:00.000Z'),
    pull(19, 'Add category filter tests', 'aishak', '2026-10-08T13:45:00.000Z', '2026-10-09T17:00:00.000Z'),
    pull(20, 'Bump vite from 5.2.0 to 5.3.1', 'bot', '2026-10-10T08:00:00.000Z', '2026-10-10T08:12:00.000Z'),
    pull(21, 'Add saved-items wishlist', 'marcosilva', '2026-10-13T11:20:00.000Z', null),
    pull(22, 'Fix price formatting on item cards', 'priyanair', '2026-10-14T09:30:00.000Z', null),
  ];

  const reviews = [
    review(12, 'marcosilva', 'APPROVED', '2026-09-11T09:15:00.000Z'),
    review(12, 'priyanair', 'CHANGES_REQUESTED', '2026-09-11T10:40:00.000Z'),
    review(12, 'priyanair', 'APPROVED', '2026-09-12T14:05:00.000Z'),
    review(13, 'aishak', 'APPROVED', '2026-09-10T12:30:00.000Z'),
    review(14, 'aishak', 'CHANGES_REQUESTED', '2026-09-16T10:10:00.000Z'),
    review(14, 'marcosilva', 'APPROVED', '2026-09-17T13:25:00.000Z'),
    review(15, 'priyanair', 'APPROVED', '2026-09-25T10:05:00.000Z'),
    review(16, 'aishak', 'COMMENTED', '2026-09-30T15:20:00.000Z'),
    review(16, 'marcosilva', 'APPROVED', '2026-10-01T09:45:00.000Z'),
    review(17, 'tbecker', 'COMMENTED', '2026-10-02T16:40:00.000Z'),
    review(17, 'priyanair', 'APPROVED', '2026-10-03T08:30:00.000Z'),
    review(18, 'marcosilva', 'COMMENTED', '2026-10-06T16:00:00.000Z'),
    review(18, 'aishak', 'APPROVED', '2026-10-07T11:15:00.000Z'),
    review(19, 'priyanair', 'APPROVED', '2026-10-09T12:50:00.000Z'),
    review(21, 'aishak', 'CHANGES_REQUESTED', '2026-10-14T15:10:00.000Z'),
    // Self-review on Marco's own pull request: not counted.
    review(21, 'marcosilva', 'COMMENTED', '2026-10-14T16:30:00.000Z'),
    // Pending review: not submitted, so not counted.
    review(21, 'priyanair', 'PENDING', null),
    review(22, 'aishak', 'APPROVED', '2026-10-15T13:35:00.000Z'),
  ];

  const issues = [
    issue(1, 'Search returns nothing for small typos', 'priyanair', '2026-09-18T10:15:00.000Z'),
    issue(2, 'Agree on launch categories', 'aishak', '2026-09-21T09:00:00.000Z'),
    issue(3, 'Image upload fails above 5 MB', 'tbecker', '2026-09-22T17:30:00.000Z'),
    issue(4, 'Add an accessibility checklist to CONTRIBUTING', 'marcosilva', '2026-10-05T12:45:00.000Z'),
    issue(5, 'Mobile nav overlaps the footer', 'tbecker', '2026-10-12T10:20:00.000Z'),
    issue(6, 'Update dependency vite to v5.3.1', 'bot', '2026-10-10T08:02:00.000Z'),
  ];

  const comments = [
    ...makeComments('aishak', 9, '2026-09-09T10:30:00.000Z', 95),
    ...makeComments('marcosilva', 7, '2026-09-10T12:15:00.000Z', 125),
    ...makeComments('priyanair', 8, '2026-09-10T15:40:00.000Z', 105),
    ...makeComments('tbecker', 3, '2026-09-23T13:20:00.000Z', 190),
    ...makeComments('bot', 1, '2026-10-10T08:08:00.000Z', 1),
  ];

  return {
    repo: {
      owner: 'campus-marketplace',
      name: 'campus-marketplace',
      fullName: 'campus-marketplace/campus-marketplace',
      description: 'Student-built marketplace for swapping textbooks and dorm gear. Fictional demo data.',
      htmlUrl: null,
      defaultBranch: 'main',
      stars: 18,
      forks: 4,
      createdAt: '2026-09-01T12:00:00.000Z',
      pushedAt: '2026-10-15T13:35:00.000Z',
      avatarUrl: null,
      isDemo: true,
    },
    range: { from: null, to: null },
    commits,
    stats: statsRows,
    pulls,
    reviews,
    issues,
    comments,
    limits: { statsAvailable: true },
    requests: null,
  };
}
