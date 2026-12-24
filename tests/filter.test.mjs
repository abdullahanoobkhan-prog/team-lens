import test from 'node:test';
import assert from 'node:assert/strict';

import { FILTER_THRESHOLD, filterMembers, normalizeQuery } from '../src/lib/filter.js';

const members = [
  { id: 'login:alice', login: 'alice', displayName: 'Alice Rivera' },
  { id: 'login:bob', login: 'bob', displayName: 'Bob Chen' },
  { id: 'login:bobby', login: 'bobby', displayName: 'Robert Smith' },
  { id: 'anon:anon@example.com', login: null, displayName: 'Unlinked contributor' },
];

test('threshold keeps small reports clean', () => {
  assert.equal(FILTER_THRESHOLD, 12);
});

test('normalizeQuery trims, collapses spaces, drops leading @ and lowercases', () => {
  assert.equal(normalizeQuery('  @Alice   Rivera  '), 'alice rivera');
  assert.equal(normalizeQuery('@@Bob'), 'bob');
  assert.equal(normalizeQuery('   '), '');
  assert.equal(normalizeQuery('@'), '');
  assert.equal(normalizeQuery(null), '');
  assert.equal(normalizeQuery(undefined), '');
});

test('blank queries return every member unchanged', () => {
  assert.deepEqual(filterMembers(members, ''), members);
  assert.deepEqual(filterMembers(members, '   '), members);
  assert.notEqual(filterMembers(members, ''), members, 'returns a fresh array');
});

test('matches display names case-insensitively by partial text', () => {
  assert.deepEqual(
    filterMembers(members, 'RIVERA').map((m) => m.login),
    ['alice']
  );
  assert.deepEqual(
    filterMembers(members, 'r').map((m) => m.login),
    ['alice', 'bobby', null]
  );
  assert.deepEqual(
    filterMembers(members, 'chen').map((m) => m.login),
    ['bob']
  );
});

test('matches logins with or without a leading @', () => {
  assert.deepEqual(
    filterMembers(members, 'bob').map((m) => m.login),
    ['bob', 'bobby']
  );
  assert.deepEqual(
    filterMembers(members, '@bob').map((m) => m.login),
    ['bob', 'bobby']
  );
  assert.deepEqual(
    filterMembers(members, '  @ALICE ').map((m) => m.login),
    ['alice']
  );
});

test('extra spaces in name queries are ignored', () => {
  assert.deepEqual(
    filterMembers(members, '  alice    rivera  ').map((m) => m.login),
    ['alice']
  );
});

test('anonymous contributors match by display name even without a login', () => {
  assert.deepEqual(
    filterMembers(members, 'unlinked').map((m) => m.id),
    ['anon:anon@example.com']
  );
  assert.equal(filterMembers(members, '@').length, members.length);
});

test('returns an empty list when nothing matches', () => {
  assert.deepEqual(filterMembers(members, 'zzz'), []);
  assert.deepEqual(filterMembers(members, '@nobody'), []);
});

test('non-array input is handled safely', () => {
  assert.deepEqual(filterMembers(null, 'alice'), []);
  assert.deepEqual(filterMembers(undefined, 'alice'), []);
  assert.deepEqual(filterMembers('nope', 'alice'), []);
  assert.deepEqual(filterMembers({ length: 1 }, 'alice'), []);
});

test('malformed member entries are skipped instead of throwing', () => {
  const odd = [null, 'x', { login: 42 }, { displayName: 'Alice', login: 'alice' }];
  assert.deepEqual(filterMembers(odd, 'alice'), [{ displayName: 'Alice', login: 'alice' }]);
  assert.deepEqual(filterMembers(odd, '').length, 4);
});
