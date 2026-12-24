import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRepoInput, parseDateRange, parseDateInput } from '../src/lib/repo.js';

test('parseRepoInput accepts common repository URL shapes', () => {
  const cases = [
    ['owner/repo', 'owner', 'repo'],
    ['  owner/repo  ', 'owner', 'repo'],
    ['owner/repo/', 'owner', 'repo'],
    ['/owner/repo', 'owner', 'repo'],
    ['https://github.com/Owner/Repo', 'Owner', 'Repo'],
    ['http://github.com/owner/repo', 'owner', 'repo'],
    ['github.com/owner/repo', 'owner', 'repo'],
    ['www.github.com/owner/repo', 'owner', 'repo'],
    ['https://www.github.com/owner/repo/', 'owner', 'repo'],
    ['https://github.com/owner/repo.git', 'owner', 'repo'],
    ['https://github.com/owner/repo/tree/main/src', 'owner', 'repo'],
    ['https://github.com/owner/repo?tab=readme-ov-file#usage', 'owner', 'repo'],
    ['https://github.com/owner/my.repo_name-2', 'owner', 'my.repo_name-2'],
    ['https://github.com/org/.github', 'org', '.github'],
    ['a/b', 'a', 'b'],
  ];
  for (const [input, owner, repo] of cases) {
    assert.deepEqual(parseRepoInput(input), { owner, repo, fullName: `${owner}/${repo}` }, input);
  }
});

test('parseRepoInput rejects things that are not a GitHub repository', () => {
  const invalid = [
    '',
    '   ',
    null,
    undefined,
    'owner',
    'owner/',
    '/',
    'https://gitlab.com/owner/repo',
    'gitlab.com/owner/repo',
    'https://github.com/owner',
    'https://github.com/',
    'https://gist.github.com/owner/123',
    'ftp://github.com/owner/repo',
    'owner/repo/extra',
    'owner//repo',
    'own er/repo',
    'https://github.com/own er/repo',
    '-owner/repo',
    'owner-/repo',
    'owner/..',
    'owner/.',
    `${'a'.repeat(40)}/repo`,
    `owner/${'r'.repeat(101)}`,
  ];
  for (const input of invalid) {
    assert.equal(parseRepoInput(input), null, String(input));
  }
});

test('full GitHub URLs may carry extra path segments, shorthand may not', () => {
  // Copying an issue or pull request URL from the browser bar still works.
  assert.equal(parseRepoInput('https://github.com/owner/repo/issues/1')?.fullName, 'owner/repo');
  assert.equal(parseRepoInput('https://github.com/owner/repo/pulls')?.fullName, 'owner/repo');
  // Shorthand must be exactly owner/repo.
  assert.equal(parseRepoInput('owner/repo/extra'), null);
});

test('parseDateInput reads YYYY-MM-DD as local midnight', () => {
  const date = parseDateInput('2026-09-07');
  assert.equal(date.getFullYear(), 2026);
  assert.equal(date.getMonth(), 8);
  assert.equal(date.getDate(), 7);
  assert.equal(date.getHours(), 0);
  assert.equal(date.getMinutes(), 0);
  assert.equal(date.getSeconds(), 0);
  assert.equal(date.getMilliseconds(), 0);
  assert.equal(parseDateInput(''), null);
  assert.equal(parseDateInput(null), null);
  assert.equal(parseDateInput(undefined), null);
});

test('parseDateInput rejects malformed or impossible dates', () => {
  for (const value of ['2026-2-3', '09/07/2026', '2026-13-01', '2026-02-30', 'tomorrow', '2026-09-07T10:00']) {
    assert.throws(() => parseDateInput(value), RangeError, value);
  }
});

test('parseDateRange returns an inclusive local-day range', () => {
  const { from, to } = parseDateRange('2026-09-07', '2026-10-15');
  assert.equal(from.getHours(), 0);
  assert.equal(from.getMinutes(), 0);
  assert.equal(from.getDate(), 7);
  assert.equal(to.getDate(), 15);
  assert.equal(to.getHours(), 23);
  assert.equal(to.getMinutes(), 59);
  assert.equal(to.getSeconds(), 59);
  assert.equal(to.getMilliseconds(), 999);
  assert.ok(to.getTime() > from.getTime());
});

test('parseDateRange allows open-ended ranges', () => {
  const onlyFrom = parseDateRange('2026-09-07', '');
  assert.ok(onlyFrom.from instanceof Date);
  assert.equal(onlyFrom.to, null);

  const onlyTo = parseDateRange(null, '2026-10-15');
  assert.equal(onlyTo.from, null);
  assert.ok(onlyTo.to instanceof Date);

  const none = parseDateRange(undefined, undefined);
  assert.deepEqual(none, { from: null, to: null });

  const sameDay = parseDateRange('2026-09-07', '2026-09-07');
  assert.ok(sameDay.to.getTime() > sameDay.from.getTime());
});

test('parseDateRange rejects a reversed range with a helpful message', () => {
  assert.throws(() => parseDateRange('2026-10-15', '2026-09-07'), {
    name: 'RangeError',
    message: /start date must be on or before the end date/,
  });
});
