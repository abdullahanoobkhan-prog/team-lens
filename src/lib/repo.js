// Parsing and validation for user input. No DOM and no network access here,
// so everything in this file can be unit tested with plain Node.

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Accepts a GitHub repository URL (with or without protocol, .git suffix,
 * query string or extra path) or the "owner/repo" shorthand.
 *
 * @param {string} input
 * @returns {{ owner: string, repo: string, fullName: string } | null}
 */
export function parseRepoInput(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  let owner;
  let repo;

  const looksLikeUrl = /^(https?:\/\/)?(www\.)?github\.com\//i.test(raw);
  if (looksLikeUrl) {
    let normalized = raw;
    if (!/^https?:\/\//i.test(normalized)) normalized = `https://${normalized}`;
    let url;
    try {
      url = new URL(normalized);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return null;
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    owner = segments[0];
    repo = stripGitSuffix(segments[1]);
  } else {
    // Anything with a scheme or a host-looking first segment is not shorthand.
    if (raw.includes('://')) return null;
    const withoutQuery = raw.replace(/[?#].*$/, '');
    const trimmed = withoutQuery.replace(/^\/+|\/+$/g, '');
    const segments = trimmed.split('/');
    if (segments.length !== 2 || segments.some((segment) => !segment)) return null;
    owner = segments[0];
    repo = stripGitSuffix(segments[1]);
  }

  if (!OWNER_RE.test(owner)) return null;
  if (!repo || repo === '.' || repo === '..' || !REPO_RE.test(repo)) return null;

  return { owner, repo, fullName: `${owner}/${repo}` };
}

function stripGitSuffix(value) {
  return value.endsWith('.git') ? value.slice(0, -4) : value;
}

/**
 * Parses a "YYYY-MM-DD" value from an <input type="date">.
 * Returns local midnight of that day, or null when empty.
 *
 * @param {string | null | undefined} value
 * @returns {Date | null}
 */
export function parseDateInput(value) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) throw new RangeError('Dates must use the YYYY-MM-DD format.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new RangeError('That date does not exist.');
  }
  return date;
}

/**
 * Turns the two date inputs into an inclusive local-day range.
 * `from` is local 00:00:00.000, `to` is local 23:59:59.999.
 *
 * @param {string | null | undefined} fromValue
 * @param {string | null | undefined} toValue
 * @returns {{ from: Date | null, to: Date | null }}
 */
export function parseDateRange(fromValue, toValue) {
  const from = parseDateInput(fromValue);
  const toStart = parseDateInput(toValue);
  if (from && toStart && from.getTime() > toStart.getTime()) {
    throw new RangeError('The start date must be on or before the end date.');
  }
  const to = toStart
    ? new Date(toStart.getFullYear(), toStart.getMonth(), toStart.getDate(), 23, 59, 59, 999)
    : null;
  return { from, to };
}
