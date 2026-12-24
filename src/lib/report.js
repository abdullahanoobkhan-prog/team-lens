// Pure aggregation: turns raw GitHub data into the numbers shown in the UI
// and exported to Markdown / CSV. Nothing here touches the DOM or the network.

import { formatNumber } from './format.js';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** GitHub Apps and similar automation accounts end in "[bot]". */
export function isBotLogin(login) {
  return typeof login === 'string' && /\[bot\]$/i.test(login);
}

/**
 * Builds a contribution report from a dataset shaped like the one returned
 * by `fetchReportData()` (or by the bundled demo data).
 *
 * @param {object} dataset
 * @param {{ generatedAt?: Date | string | number }} [options]
 */
export function buildReport(dataset, options = {}) {
  const generatedAt = toValidDate(options.generatedAt) ?? new Date();
  const fromMs = parseTime(dataset?.range?.from);
  const toMs = parseTime(dataset?.range?.to);
  const rangeActive = fromMs != null || toMs != null;
  const limits = dataset?.limits ?? {};

  const inRange = (iso) => {
    const t = parseTime(iso);
    if (t == null) return false;
    return (fromMs == null || t >= fromMs) && (toMs == null || t <= toMs);
  };

  const members = new Map();
  const excludedBots = new Set();
  const events = [];
  let unnamedEvents = 0;

  function register(login, { name = '', email = '', avatarUrl = null, isBot = false } = {}) {
    if (isBot || isBotLogin(login)) {
      if (login) excludedBots.add(login);
      return null;
    }
    const key = actorKey(login, email);
    if (!key) {
      unnamedEvents += 1;
      return null;
    }
    let member = members.get(key);
    if (!member) {
      member = {
        id: key,
        login: login ?? null,
        isAnonymous: !login,
        avatarUrl: avatarUrl ?? null,
        commits: 0,
        additions: 0,
        deletions: 0,
        prsOpened: 0,
        prsMerged: 0,
        reviews: 0,
        issuesOpened: 0,
        comments: 0,
        firstActivity: null,
        lastActivity: null,
        names: new Map(),
      };
      members.set(key, member);
    }
    if (name) member.names.set(name, (member.names.get(name) ?? 0) + 1);
    if (!member.avatarUrl && avatarUrl) member.avatarUrl = avatarUrl;
    return member;
  }

  function record(member, field, iso) {
    if (!member) return false;
    const t = parseTime(iso);
    if (t == null) return false;
    member[field] += 1;
    member.firstActivity = member.firstActivity == null ? t : Math.min(member.firstActivity, t);
    member.lastActivity = member.lastActivity == null ? t : Math.max(member.lastActivity, t);
    events.push({ key: member.id, ts: t });
    return true;
  }

  // --- Commits (default branch, merge commits excluded) -------------------
  let mergeCommitsExcluded = 0;
  for (const commit of asArray(dataset?.commits)) {
    if (!inRange(commit?.date)) continue;
    if (commit?.isMerge) {
      mergeCommitsExcluded += 1;
      continue;
    }
    const member = register(commit?.login, {
      name: commit?.authorName,
      email: commit?.authorEmail,
      avatarUrl: commit?.avatarUrl,
    });
    record(member, 'commits', commit?.date);
  }

  // --- Pull requests ------------------------------------------------------
  const pullsByNumber = new Map();
  for (const pull of asArray(dataset?.pulls)) {
    if (pull?.number != null) pullsByNumber.set(pull.number, pull);
    const createdInRange = inRange(pull?.createdAt);
    const mergedInRange = Boolean(pull?.mergedAt) && inRange(pull.mergedAt);
    if (!createdInRange && !mergedInRange) continue;
    const member = register(pull?.login, { avatarUrl: pull?.avatarUrl, isBot: pull?.isBot });
    if (!member) continue;
    if (createdInRange) record(member, 'prsOpened', pull.createdAt);
    if (mergedInRange) record(member, 'prsMerged', pull.mergedAt);
  }

  // --- Formal reviews (own pull requests and pending reviews do not count) -
  for (const review of asArray(dataset?.reviews)) {
    const state = String(review?.state ?? '').toUpperCase();
    if (state === 'PENDING') continue;
    if (!inRange(review?.submittedAt)) continue;
    const pull = pullsByNumber.get(review?.prNumber);
    if (pull && pull.login && review?.login && sameLogin(pull.login, review.login)) continue;
    const member = register(review?.login, { avatarUrl: review?.avatarUrl, isBot: review?.isBot });
    record(member, 'reviews', review?.submittedAt);
  }

  // --- Issues (pull requests are excluded by the fetch layer) -------------
  for (const issue of asArray(dataset?.issues)) {
    if (!inRange(issue?.createdAt)) continue;
    const member = register(issue?.login, { avatarUrl: issue?.avatarUrl, isBot: issue?.isBot });
    record(member, 'issuesOpened', issue?.createdAt);
  }

  // --- Conversation comments and inline review comments -------------------
  for (const comment of asArray(dataset?.comments)) {
    if (!inRange(comment?.createdAt)) continue;
    const member = register(comment?.login, { avatarUrl: comment?.avatarUrl, isBot: comment?.isBot });
    record(member, 'comments', comment?.createdAt);
  }

  // --- Line additions / deletions from GitHub's weekly contributor stats --
  const lineStatsAvailable = Array.isArray(dataset?.stats);
  if (lineStatsAvailable) {
    const byKey = new Map();
    for (const row of dataset.stats) {
      const key = actorKey(row?.login, row?.email);
      if (!key) continue;
      const bucket = byKey.get(key) ?? { additions: 0, deletions: 0 };
      for (const week of asArray(row?.weeks)) {
        const weekStart = parseTime(week?.weekStart);
        if (weekStart == null || !weekOverlaps(weekStart, fromMs, toMs)) continue;
        bucket.additions += toCount(week?.additions);
        bucket.deletions += toCount(week?.deletions);
      }
      byKey.set(key, bucket);
    }
    for (const member of members.values()) {
      const stats = byKey.get(member.id);
      if (stats) {
        member.additions = stats.additions;
        member.deletions = stats.deletions;
      }
    }
  }
  const linesApproximate = lineStatsAvailable && rangeActive;

  // --- Final list, sorted by commits then overall activity ----------------
  const list = [...members.values()].map((member) => finalizeMember(member, lineStatsAvailable)).sort(compareMembers);
  const totals = {
    members: list.length,
    commits: sum(list, 'commits'),
    additions: lineStatsAvailable ? sum(list, 'additions') : null,
    deletions: lineStatsAvailable ? sum(list, 'deletions') : null,
    prsOpened: sum(list, 'prsOpened'),
    prsMerged: sum(list, 'prsMerged'),
    reviews: sum(list, 'reviews'),
    issuesOpened: sum(list, 'issuesOpened'),
    comments: sum(list, 'comments'),
  };

  const insights = buildInsights(list, totals);
  const notes = buildNotes({
    limits,
    rangeActive,
    linesApproximate,
    lineStatsAvailable,
    mergeCommitsExcluded,
    excludedBots,
    anonymousMembers: list.filter((m) => m.isAnonymous).length,
  });
  const weekly = buildWeekly(events, list);

  return {
    repo: normalizeRepo(dataset?.repo),
    range: { from: dataset?.range?.from ?? null, to: dataset?.range?.to ?? null },
    generatedAt: generatedAt.toISOString(),
    members: list,
    totals,
    insights,
    notes,
    weekly,
    lineStatsAvailable,
    linesApproximate,
    meta: {
      commitsAnalysed: totals.commits,
      mergesExcluded: mergeCommitsExcluded,
      unattributedEvents: unnamedEvents,
      excludedBots: [...excludedBots],
      requests: Number.isFinite(dataset?.requests) ? dataset.requests : null,
      isDemo: Boolean(dataset?.repo?.isDemo),
    },
  };
}

/** Monday 00:00 UTC of the week that contains `iso`. */
export function weekStartISO(iso) {
  const ms = parseTime(iso);
  if (ms == null) return null;
  return new Date(mondayUtc(ms)).toISOString();
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function actorKey(login, email) {
  if (login) return `login:${String(login).toLowerCase()}`;
  const normalized = (email || '').trim().toLowerCase();
  return normalized ? `anon:${normalized}` : null;
}

function finalizeMember(member, lineStatsAvailable) {
  const names = [...member.names.entries()].sort((a, b) => b[1] - a[1]);
  const name = names.length ? names[0][0] : member.login ?? 'Unlinked contributor';
  const displayName = name || member.login || 'Unlinked contributor';
  return {
    id: member.id,
    login: member.login,
    name,
    displayName,
    isAnonymous: member.isAnonymous,
    avatarUrl: member.avatarUrl,
    commits: member.commits,
    additions: lineStatsAvailable ? member.additions : null,
    deletions: lineStatsAvailable ? member.deletions : null,
    prsOpened: member.prsOpened,
    prsMerged: member.prsMerged,
    reviews: member.reviews,
    issuesOpened: member.issuesOpened,
    comments: member.comments,
    activity:
      member.commits +
      member.prsOpened +
      member.prsMerged +
      member.reviews +
      member.issuesOpened +
      member.comments,
    firstActivity: member.firstActivity != null ? new Date(member.firstActivity).toISOString() : null,
    lastActivity: member.lastActivity != null ? new Date(member.lastActivity).toISOString() : null,
  };
}

function compareMembers(a, b) {
  return (
    b.commits - a.commits ||
    b.activity - a.activity ||
    a.displayName.localeCompare(b.displayName)
  );
}

function buildInsights(members, totals) {
  const insights = [];
  const committers = members.filter((m) => m.commits > 0);
  if (totals.commits > 0 && committers.length > 0) {
    const top = [...committers].sort((a, b) => b.commits - a.commits)[0];
    const share = Math.round((top.commits / totals.commits) * 100);
    const concentrated = committers.length > 1 && share >= 70 && totals.commits >= 10;
    insights.push({
      tone: concentrated ? 'warn' : 'info',
      text:
        `${top.displayName} made ${share}% of the commits (${formatNumber(top.commits)} of ${formatNumber(totals.commits)}).` +
        (concentrated ? ' Commit work is concentrated in one person — check the full picture before drawing conclusions.' : ''),
    });
  }
  if (totals.reviews > 0) {
    const top = topBy(members, 'reviews');
    insights.push({
      tone: 'info',
      text: `Formal reviews: ${formatNumber(totals.reviews)} in total, led by ${top.displayName} (${formatNumber(top.reviews)}).`,
    });
  }
  if (totals.issuesOpened + totals.comments > 0) {
    const top = topBy(members, 'comments');
    const commenter = top && top.comments > 0 ? `; ${top.displayName} wrote the most comments (${formatNumber(top.comments)})` : '';
    insights.push({
      tone: 'info',
      text: `${formatNumber(totals.issuesOpened)} issue${totals.issuesOpened === 1 ? '' : 's'} opened and ${formatNumber(totals.comments)} comment${totals.comments === 1 ? '' : 's'} written in this period${commenter}.`,
    });
  }
  return insights;
}

function buildNotes({
  limits,
  rangeActive,
  linesApproximate,
  lineStatsAvailable,
  mergeCommitsExcluded,
  excludedBots,
  anonymousMembers,
}) {
  const notes = [];
  notes.push(
    'Activity is evidence, not a grade. These numbers cannot measure code quality, planning, debugging or helping teammates — read them alongside the team’s own context.'
  );
  if (limits.commitsTruncated) {
    notes.push(
      `Only the most recent commits in range were fetched (limit: ${formatNumber(limits.maxCommits ?? 0)} commits); earlier commits are not included.`
    );
  }
  if (limits.pullsTruncated) {
    notes.push(
      `Only the most recent pull requests were fetched (limit: ${formatNumber(limits.maxPulls ?? 0)}); older pull requests are not included.`
    );
  }
  if (limits.issuesTruncated) {
    notes.push(
      `Only the most recent issues were fetched (limit: ${formatNumber(limits.maxIssues ?? 0)}); older issues are not included.`
    );
  }
  if (limits.issueCommentsTruncated || limits.reviewCommentsTruncated) {
    notes.push(
      `Only the most recent comments were fetched (limit: ${formatNumber(limits.maxComments ?? 0)} per comment type); older comments are not included.`
    );
  }
  if (limits.reviewsTruncated) {
    notes.push(
      `Formal reviews were counted for the ${formatNumber(limits.reviewsFetchedPrs ?? 0)} most recent of ${formatNumber(limits.reviewsTotalPrs ?? 0)} pull requests in range; reviews on older pull requests are not included.`
    );
  }
  if (limits.reviewsPageTruncated) {
    notes.push(
      'At least one pull request had more than 100 formal reviews; only the first 100 reviews returned for that pull request were counted.'
    );
  }
  if (limits.statsAvailable === false || !lineStatsAvailable) {
    notes.push(
      'Line additions and deletions were not available (GitHub had not finished computing the repository’s contributor statistics). Commits and other activity are unaffected — try again in a minute for line counts.'
    );
  }
  if (linesApproximate) {
    notes.push(
      'Line additions and deletions come from GitHub’s weekly contributor statistics, so any week that overlaps your date range is counted in full.'
    );
  }
  if (rangeActive) {
    notes.push(
      'Pull requests, issues and comments are included by creation date; formal reviews by submission date. A pull request opened before the start date is not shown even if it was merged inside the range.'
    );
  }
  if (mergeCommitsExcluded > 0) {
    notes.push(
      `${formatNumber(mergeCommitsExcluded)} merge commit${mergeCommitsExcluded === 1 ? '' : 's'} excluded from commit counts.`
    );
  }
  if (excludedBots.size > 0) {
    const bots = [...excludedBots];
    const shown = bots.slice(0, 4).join(', ');
    const more = bots.length > 4 ? ` and ${bots.length - 4} more` : '';
    notes.push(`Bot accounts excluded: ${shown}${more}.`);
  }
  if (anonymousMembers > 0) {
    notes.push(
      `${formatNumber(anonymousMembers)} contributor${anonymousMembers === 1 ? ' has' : 's have'} commits not linked to a GitHub account; they appear under the commit author’s name.`
    );
  }
  return notes;
}

function buildWeekly(events, members) {
  if (events.length === 0) return [];
  const known = new Set(members.map((m) => m.id));
  const buckets = new Map();
  let min = Infinity;
  let max = -Infinity;
  for (const event of events) {
    if (!known.has(event.key)) continue;
    const start = mondayUtc(event.ts);
    min = Math.min(min, start);
    max = Math.max(max, start);
    let bucket = buckets.get(start);
    if (!bucket) {
      bucket = { total: 0, members: {} };
      buckets.set(start, bucket);
    }
    bucket.total += 1;
    bucket.members[event.key] = (bucket.members[event.key] ?? 0) + 1;
  }
  if (min === Infinity) return [];
  const weeks = [];
  for (let start = min; start <= max; start += WEEK_MS) {
    const bucket = buckets.get(start);
    weeks.push({
      start: new Date(start).toISOString(),
      total: bucket ? bucket.total : 0,
      members: bucket ? bucket.members : {},
    });
  }
  return weeks;
}

function mondayUtc(ms) {
  const d = new Date(ms);
  const daysSinceMonday = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday);
}

function weekOverlaps(weekStartMs, fromMs, toMs) {
  const weekEnd = weekStartMs + WEEK_MS;
  if (fromMs != null && weekEnd <= fromMs) return false;
  if (toMs != null && weekStartMs > toMs) return false;
  return true;
}

function normalizeRepo(repo) {
  const owner = repo?.owner ?? '';
  const name = repo?.name ?? '';
  return {
    owner,
    name,
    fullName: repo?.fullName ?? (owner && name ? `${owner}/${name}` : 'Unknown repository'),
    description: typeof repo?.description === 'string' ? repo.description : '',
    htmlUrl: repo?.htmlUrl ?? null,
    defaultBranch: repo?.defaultBranch ?? '',
    stars: Number.isFinite(repo?.stars) ? repo.stars : 0,
    forks: Number.isFinite(repo?.forks) ? repo.forks : 0,
    avatarUrl: repo?.avatarUrl ?? null,
    isDemo: Boolean(repo?.isDemo),
  };
}

function topBy(list, field) {
  let best = null;
  for (const item of list) {
    if (!best || item[field] > best[field]) best = item;
  }
  return best;
}

function sum(list, field) {
  return list.reduce((total, item) => total + (Number.isFinite(item[field]) ? item[field] : 0), 0);
}

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

function parseTime(value) {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function toValidDate(value) {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function sameLogin(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}
