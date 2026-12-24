// Pure contributor filtering for large reports. No DOM and no network access,
// so the matching rules can be unit tested with plain Node.

/** Reports with more contributors than this get the filter box. */
export const FILTER_THRESHOLD = 12;

/**
 * Normalises a search query: trims and collapses whitespace, drops an optional
 * leading "@" and lowercases the rest. Returns an empty string for blanks.
 *
 * @param {unknown} query
 * @returns {string}
 */
export function normalizeQuery(query) {
  if (query == null) return '';
  return String(query)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^@+/, '')
    .trim()
    .toLowerCase();
}

/**
 * Returns the members whose display name or login contain the query.
 * A blank query returns a shallow copy of the list unchanged.
 *
 * @param {Array<{ displayName?: string, login?: string | null }>} members
 * @param {unknown} query
 * @returns {Array<{ displayName?: string, login?: string | null }>}
 */
export function filterMembers(members, query) {
  const list = Array.isArray(members) ? members : [];
  const needle = normalizeQuery(query);
  if (!needle) return list.slice();

  return list.filter((member) => {
    if (!member || typeof member !== 'object') return false;
    const name = typeof member.displayName === 'string' ? member.displayName.toLowerCase() : '';
    const login = typeof member.login === 'string' ? member.login.toLowerCase() : '';
    return name.includes(needle) || login.includes(needle);
  });
}
