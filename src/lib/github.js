// Reads public data from the GitHub REST API. No token, no backend.
// Every helper here takes its `fetch` implementation as a parameter so the
// whole module can be tested without touching the network.

import { isBotLogin } from './report.js';

export const DEFAULT_LIMITS = Object.freeze({
  commitPages: 5, // 500 commits
  pullPages: 2, // 200 pull requests
  issuePages: 2, // 200 issues
  commentPages: 2, // 200 comments per comment endpoint
  reviewPullRequests: 20, // formal reviews are fetched per pull request
  statsRetries: 2,
  statsRetryDelayMs: 1500,
  requestTimeoutMs: 15_000,
});

const API_ROOT = 'https://api.github.com';
const PER_PAGE = 100;

export class GitHubError extends Error {
  constructor(message, { kind = 'unknown', status = null, resetAt = null, cause = undefined } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'GitHubError';
    this.kind = kind;
    this.status = status;
    this.resetAt = resetAt;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetches everything a report needs for one public repository.
 *
 * @param {object} params
 * @param {string} params.owner
 * @param {string} params.repo
 * @param {Date | null} [params.from] inclusive start of the range
 * @param {Date | null} [params.to] inclusive end of the range
 * @param {typeof fetch} [params.fetchImpl]
 * @param {(message: string) => void} [params.onProgress]
 * @param {Partial<typeof DEFAULT_LIMITS>} [params.limits]
 * @param {(ms: number) => Promise<void>} [params.sleep]
 */
export async function fetchReportData({
  owner,
  repo,
  from = null,
  to = null,
  fetchImpl = globalThis.fetch,
  onProgress = () => {},
  limits: limitOverrides = {},
  sleep = defaultSleep,
}) {
  const limits = { ...DEFAULT_LIMITS, ...limitOverrides };
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const fromIso = from ? from.toISOString() : undefined;
  const toIso = to ? to.toISOString() : undefined;
  const fromMs = from ? from.getTime() : null;
  const toMs = to ? to.getTime() : null;
  let requests = 0;

  const inRange = (iso) => {
    if (!iso) return false;
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return false;
    return (fromMs == null || t >= fromMs) && (toMs == null || t <= toMs);
  };

  // Once a created-descending list reaches an item older than `from`,
  // every following page is older too, so we can stop asking.
  const stopWhenOlderThanStart = (getCreatedAt) => (lastItem) => {
    if (fromMs == null || !lastItem) return false;
    const t = Date.parse(getCreatedAt(lastItem));
    return !Number.isNaN(t) && t < fromMs;
  };

  async function request(path, params) {
    const url = new URL(API_ROOT + path);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }
    const init = {
      headers: {
        // Only CORS-safelisted headers here. A custom header (such as
        // X-GitHub-Api-Version) would make browsers send an extra OPTIONS
        // preflight before every request. GitHub defaults to REST API version
        // 2022-11-28 when the version header is omitted.
        Accept: 'application/vnd.github+json',
      },
    };
    if (
      limits.requestTimeoutMs > 0 &&
      typeof AbortSignal !== 'undefined' &&
      typeof AbortSignal.timeout === 'function'
    ) {
      init.signal = AbortSignal.timeout(limits.requestTimeoutMs);
    }
    let response;
    try {
      response = await fetchImpl(url.toString(), init);
    } catch (cause) {
      const timedOut = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
      throw new GitHubError(
        timedOut
          ? 'GitHub took too long to respond. Check your connection and try again.'
          : 'Could not reach GitHub. Check your internet connection and try again.',
        { kind: timedOut ? 'timeout' : 'network', cause }
      );
    }
    requests += 1;
    if (!response.ok) throw await toGitHubError(response);
    return response;
  }

  async function fetchPaged(path, { params = {}, maxPages, progressLabel, stopWhen = null }) {
    const items = [];
    let truncated = false;
    for (let page = 1; page <= maxPages; page += 1) {
      onProgress(`${progressLabel} (page ${page})…`);
      const response = await request(path, { ...params, per_page: PER_PAGE, page });
      const batch = await response.json();
      if (!Array.isArray(batch) || batch.length === 0) break;
      items.push(...batch);
      const hasNext = hasNextLink(response) && batch.length === PER_PAGE;
      if (!hasNext) break;
      if (stopWhen && stopWhen(batch[batch.length - 1])) break;
      if (page === maxPages) {
        truncated = true;
        break;
      }
    }
    return { items, truncated };
  }

  // --- Repository metadata -------------------------------------------------
  onProgress('Reading repository…');
  const repoResponse = await request(base);
  const repoJson = await repoResponse.json();
  const repoInfo = normalizeRepo(repoJson, owner, repo);

  // --- Commits on the default branch ---------------------------------------
  const commitData = await fetchPaged(`${base}/commits`, {
    params: { sha: repoInfo.defaultBranch, since: fromIso, until: toIso },
    maxPages: limits.commitPages,
    progressLabel: 'Fetching commits',
  });
  const commits = commitData.items.map(normalizeCommit).filter((c) => c.date);

  // --- Line additions / deletions ------------------------------------------
  // GitHub computes contributor statistics asynchronously and answers 202
  // while it is still working, so retry a couple of times before giving up.
  onProgress('Fetching line-change statistics…');
  let stats = null;
  for (let attempt = 0; attempt <= limits.statsRetries; attempt += 1) {
    const response = await request(`${base}/stats/contributors`);
    if (response.status === 202) {
      if (attempt < limits.statsRetries) {
        await sleep(limits.statsRetryDelayMs);
        continue;
      }
      stats = null;
      break;
    }
    if (response.status === 204) {
      stats = [];
      break;
    }
    const body = await response.json();
    stats = Array.isArray(body) ? body.map(normalizeStatRow) : null;
    break;
  }
  const statsAvailable = Array.isArray(stats);

  // --- Pull requests -------------------------------------------------------
  const pullData = await fetchPaged(`${base}/pulls`, {
    params: { state: 'all', sort: 'created', direction: 'desc' },
    maxPages: limits.pullPages,
    progressLabel: 'Fetching pull requests',
    stopWhen: stopWhenOlderThanStart((p) => p?.created_at),
  });
  const pullsInRange = pullData.items.map(normalizePull).filter((p) => inRange(p.createdAt));

  // --- Issues (the issues endpoint also returns pull requests) -------------
  const issueData = await fetchPaged(`${base}/issues`, {
    params: { state: 'all', sort: 'created', direction: 'desc' },
    maxPages: limits.issuePages,
    progressLabel: 'Fetching issues',
    stopWhen: stopWhenOlderThanStart((i) => i?.created_at),
  });
  const issues = issueData.items
    .filter((item) => !item?.pull_request)
    .map(normalizeIssue)
    .filter((issue) => inRange(issue.createdAt));

  // --- Conversation comments and inline review comments --------------------
  const issueCommentData = await fetchPaged(`${base}/issues/comments`, {
    params: { sort: 'created', direction: 'desc' },
    maxPages: limits.commentPages,
    progressLabel: 'Fetching conversation comments',
    stopWhen: stopWhenOlderThanStart((c) => c?.created_at),
  });
  const issueComments = issueCommentData.items
    .map((comment) => normalizeComment(comment, 'issue'))
    .filter((comment) => inRange(comment.createdAt));

  const reviewCommentData = await fetchPaged(`${base}/pulls/comments`, {
    params: { sort: 'created', direction: 'desc' },
    maxPages: limits.commentPages,
    progressLabel: 'Fetching review comments',
    stopWhen: stopWhenOlderThanStart((c) => c?.created_at),
  });
  const reviewComments = reviewCommentData.items
    .map((comment) => normalizeComment(comment, 'review'))
    .filter((comment) => inRange(comment.createdAt));

  // --- Formal reviews, newest pull requests first --------------------------
  const reviewTargets = pullsInRange
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limits.reviewPullRequests);
  const reviews = [];
  let reviewsPageTruncated = false;
  for (let index = 0; index < reviewTargets.length; index += 1) {
    const pull = reviewTargets[index];
    onProgress(`Fetching reviews for pull request #${pull.number} (${index + 1} of ${reviewTargets.length})…`);
    const response = await request(`${base}/pulls/${pull.number}/reviews`, { per_page: PER_PAGE });
    const list = await response.json();
    if (!Array.isArray(list)) continue;
    // One page per pull request (up to 100 reviews). If GitHub signals more,
    // surface it in the report instead of quietly counting only the first page.
    if (list.length === PER_PAGE && hasNextLink(response)) reviewsPageTruncated = true;
    for (const raw of list) {
      const review = normalizeReview(raw, pull.number);
      if (review.submittedAt) reviews.push(review);
    }
  }

  return {
    repo: repoInfo,
    range: { from: fromIso ?? null, to: toIso ?? null },
    commits,
    stats: statsAvailable ? stats : null,
    pulls: pullsInRange,
    reviews,
    issues,
    comments: [...issueComments, ...reviewComments],
    limits: {
      commitsTruncated: commitData.truncated,
      pullsTruncated: pullData.truncated,
      issuesTruncated: issueData.truncated,
      issueCommentsTruncated: issueCommentData.truncated,
      reviewCommentsTruncated: reviewCommentData.truncated,
      reviewsTruncated: pullsInRange.length > reviewTargets.length,
      reviewsPageTruncated,
      reviewsFetchedPrs: reviewTargets.length,
      reviewsTotalPrs: pullsInRange.length,
      statsAvailable,
      maxCommits: limits.commitPages * PER_PAGE,
      maxPulls: limits.pullPages * PER_PAGE,
      maxIssues: limits.issuePages * PER_PAGE,
      maxComments: limits.commentPages * PER_PAGE,
    },
    requests,
  };
}

// ---------------------------------------------------------------------------
// Normalizers: keep only what the report needs and make shapes predictable.
// ---------------------------------------------------------------------------

function normalizeRepo(repo, owner, name) {
  return {
    owner: repo?.owner?.login ?? owner,
    name: repo?.name ?? name,
    fullName: repo?.full_name ?? `${owner}/${name}`,
    description: typeof repo?.description === 'string' ? repo.description : '',
    htmlUrl: repo?.html_url ?? null,
    defaultBranch: repo?.default_branch ?? 'main',
    stars: Number.isFinite(repo?.stargazers_count) ? repo.stargazers_count : 0,
    forks: Number.isFinite(repo?.forks_count) ? repo.forks_count : 0,
    createdAt: repo?.created_at ?? null,
    pushedAt: repo?.pushed_at ?? null,
    avatarUrl: repo?.owner?.avatar_url ?? null,
    isDemo: false,
  };
}

function normalizeCommit(raw) {
  const parents = Array.isArray(raw?.parents) ? raw.parents.length : 0;
  return {
    sha: raw?.sha ?? '',
    isMerge: parents > 1,
    login: raw?.author?.login ?? null,
    avatarUrl: raw?.author?.avatar_url ?? null,
    authorName: raw?.commit?.author?.name ?? raw?.commit?.committer?.name ?? '',
    authorEmail: raw?.commit?.author?.email ?? '',
    date: raw?.commit?.author?.date ?? raw?.commit?.committer?.date ?? null,
  };
}

function normalizeStatRow(row) {
  const author = row?.author ?? {};
    const weeks = [];
    for (const week of Array.isArray(row?.weeks) ? row.weeks : []) {
      const seconds = Number(week?.w);
      if (!Number.isFinite(seconds) || seconds < 0) continue;
      const weekStart = new Date(seconds * 1000);
      if (Number.isNaN(weekStart.getTime())) continue;
      weeks.push({
        weekStart: weekStart.toISOString(),
        additions: toCount(week?.a),
        deletions: toCount(week?.d),
        commits: toCount(week?.c),
      });
    }
  return {
    login: author.login ?? null,
    avatarUrl: author.avatar_url ?? null,
    name: author.name ?? author.login ?? '',
    email: typeof author.email === 'string' ? author.email : '',
    weeks,
  };
}

function normalizeActor(user) {
  return {
    login: user?.login ?? null,
    avatarUrl: user?.avatar_url ?? null,
    isBot: user?.type === 'Bot' || isBotLogin(user?.login),
  };
}

function normalizePull(raw) {
  return {
    number: raw?.number ?? null,
    title: raw?.title ?? '',
    ...normalizeActor(raw?.user),
    createdAt: raw?.created_at ?? null,
    mergedAt: raw?.merged_at ?? null,
    closedAt: raw?.closed_at ?? null,
    state: raw?.state ?? 'open',
    draft: Boolean(raw?.draft),
    htmlUrl: raw?.html_url ?? null,
  };
}

function normalizeReview(raw, prNumber) {
  return {
    prNumber,
    ...normalizeActor(raw?.user),
    state: String(raw?.state ?? '').toUpperCase(),
    submittedAt: raw?.submitted_at ?? null,
  };
}

function normalizeIssue(raw) {
  return {
    number: raw?.number ?? null,
    title: raw?.title ?? '',
    ...normalizeActor(raw?.user),
    createdAt: raw?.created_at ?? null,
    htmlUrl: raw?.html_url ?? null,
  };
}

function normalizeComment(raw, kind) {
  return {
    kind,
    ...normalizeActor(raw?.user),
    createdAt: raw?.created_at ?? null,
  };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function hasNextLink(response) {
  const link = readHeader(response, 'link');
  return typeof link === 'string' && /rel="next"/.test(link);
}

function readHeader(response, name) {
  const headers = response?.headers;
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return null;
}

async function toGitHubError(response) {
  const status = response.status;
  let message = '';
  try {
    const body = await response.json();
    if (body && typeof body.message === 'string') message = body.message;
  } catch {
    // Body was empty or not JSON; the status code is enough.
  }

  const remaining = readHeader(response, 'x-ratelimit-remaining');
  const retryAfter = readHeader(response, 'retry-after');
  const resetSeconds = Number(readHeader(response, 'x-ratelimit-reset'));
  const resetAt = Number.isFinite(resetSeconds) && resetSeconds > 0 ? new Date(resetSeconds * 1000) : null;
  const looksRateLimited =
    (status === 403 || status === 429) &&
    (remaining === '0' || retryAfter != null || /rate limit|secondary rate/i.test(message));

  if (looksRateLimited) {
    let hint = 'Wait a few minutes and try again.';
    if (retryAfter == null && resetAt) {
      const when = resetAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      hint = `Try again after ${when}.`;
    } else if (retryAfter != null) {
      hint = 'GitHub asked us to slow down — wait about a minute and try again.';
    }
    return new GitHubError(`GitHub’s anonymous request limit was reached. ${hint}`, {
      kind: 'rate-limit',
      status,
      resetAt,
    });
  }
  if (status === 404) {
    return new GitHubError(
      'Repository not found. Check the spelling — only public repositories can be read.',
      { kind: 'not-found', status }
    );
  }
  if (status === 409) {
    return new GitHubError('This repository is empty, so there is nothing to report yet.', {
      kind: 'empty',
      status,
    });
  }
  if (status === 451) {
    return new GitHubError('GitHub has made this repository unavailable for legal reasons.', {
      kind: 'unavailable',
      status,
    });
  }
  if (status >= 500) {
    return new GitHubError(`GitHub had a server problem (HTTP ${status}). Please try again in a moment.`, {
      kind: 'server',
      status,
    });
  }
  const detail = message ? `: ${message}` : '';
  return new GitHubError(`GitHub rejected the request (HTTP ${status}${detail}).`, {
    kind: 'unknown',
    status,
  });
}

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}
