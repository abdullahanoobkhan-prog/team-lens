# TeamLens

**Clear, honest contribution reports for public GitHub repositories.** Paste a public repo, get a shareable breakdown of who did what — no login, no API keys, no server, no build step.

**Live app:** <https://abdullahanoobkhan-prog.github.io/team-lens/> · **Source:** <https://github.com/abdullahanoobkhan-prog/team-lens>

![TeamLens demo report](docs/screenshot.png)

<p align="center">
  <img src="docs/screenshot-mobile.png" width="320" alt="TeamLens demo report on a phone">
  <br>
  <sub>The bundled demo report is entirely fictional. Works on desktop and phones, in light and dark mode.</sub>
</p>

TeamLens is built for student and small project teams who want a fair record of work without asking everyone to install another tool. It reads public data directly from GitHub’s REST API in your browser, shows its maths in plain English, and ends every report with the caveats you should mention when sharing it.

## What it does

- **One report, many signals** — commits, line changes, pull requests opened and merged, formal reviews, issues opened, and comments (issue + inline review comments).
- **Per-contributor cards** — totals, share of tracked activity, avatar or initials, and an explicit label for commit authors not linked to a GitHub account.
- **Contributor filter for big reports** — reports with more than 12 contributors get a compact filter box that matches display names and `@login` as you type. It only hides cards in the page; Markdown and CSV exports still include everyone.
- **Plain-language highlights** — e.g. commit concentration, top reviewer, most comments — framed as patterns, not a verdict.
- **Weekly activity chart** — a CSS-only stacked bar chart by Monday UTC week, with a legend and an accessible numbers table.
- **Exports** — copy Markdown, download `.md` or `.csv` (with spreadsheet-formula protection), or print to PDF.
- **Shareable links** — reports are reproducible from URL parameters.
- **Honest limits** — every report lists the exclusions and fetch caps that actually applied.
- **Static and private by design** — plain HTML/CSS/ES modules, zero runtime dependencies, no analytics, no cookies, no storage.

## Try it

1. Open the live app at **<https://abdullahanoobkhan-prog.github.io/team-lens/>** (or run it locally: `npm run serve`, then <http://127.0.0.1:4173/>).
2. Paste a public GitHub URL (`https://github.com/owner/repo`) or type `owner/repo`.
3. Optionally open **Limit by date** and pick local start/end dates (either side can be left empty).
4. Choose **Build report**. Or choose **See a demo report** to load the fictional sample data instantly.

Repository URLs copied from a browser tab work too — extra paths like `/issues/12` are trimmed. Private repositories are not supported, because TeamLens never asks for a token.

### URL parameters

| Parameter | Example | Meaning |
| --- | --- | --- |
| `repo` | `repo=octocat/Hello-World` | Build a report for this public repo on load |
| `from` | `from=2026-09-01` | Inclusive start date (`YYYY-MM-DD`, local time) |
| `to` | `to=2026-10-31` | Inclusive end date (`YYYY-MM-DD`, local time) |
| `demo` | `demo=1` | Load the fictional demo report (wins over `repo`) |

Example: `/?repo=octocat/Hello-World&from=2026-01-01&to=2026-12-31`. The page updates the address bar with `history.replaceState`, so you can share the URL without building a backend or storing anything.

### Exports

- **Copy Markdown / Download .md** — a report with summary, contributor table, highlights and notes. Pipes and newlines in names are escaped so the table stays valid.
- **Download .csv** — one row per contributor, UTF-8 with BOM for spreadsheets. Text cells beginning with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'` to reduce CSV formula injection risk; real numbers stay numeric.
- **Print / PDF** — a print stylesheet removes the form and site chrome and prints just the report.

## What gets counted

Every number is computed from GitHub’s public REST API by `src/lib/github.js` and aggregated by `src/lib/report.js`. If you change a definition, update this section, the report notes and the tests together.

| Metric | Definition | Notes |
| --- | --- | --- |
| **Contributors** | Distinct people with at least one counted commit, pull request, review, issue or comment in range | Bots are excluded |
| **Commits** | Commits on the repository’s **default branch** whose author date is inside the range | Merge commits (two or more parents) are excluded; up to 500 most recent commits are fetched |
| **Lines changed** | Additions and deletions per contributor from GitHub’s weekly `/stats/contributors` data | Shown as `+adds / −deletes`; approximate (`≈`) whenever a date range is active (see below) |
| **Pull requests** | Pull requests **created** in the range, in any state (open, closed, merged, draft) | Up to 200 newest are fetched; merged count is how many of those were merged inside the range |
| **Formal reviews** | Submitted reviews on pull requests created in the range | Pending reviews and reviews on your own pull request are excluded; only the 20 newest pull requests in range are checked |
| **Issues opened** | Issues (not pull requests) created in the range | Up to 200 newest are fetched; open and closed both count |
| **Comments** | Conversation comments on issues/PRs plus inline review comments, created in the range | Up to 200 newest per endpoint; comment threads can be on older items |
| **Share of tracked activity** | A member’s activity divided by all tracked activity | Activity = commits + PRs opened + PRs merged + reviews + issues + comments. Lines changed are **not** included |
| **Weekly buckets** | All tracked activity summed by Monday 00:00 UTC week | Empty weeks between the first and last activity are shown as zero |

### How people are identified

- **GitHub account:** the lowercased `login` from the API. The display name is the most common author name seen for that login; `@login` is always shown.
- **Unlinked commits:** commits with no GitHub account are grouped by lowercased commit author email and labelled “Not linked to a GitHub account”. Commits with neither a login nor an email are not attributed to anyone. Treat these as approximate — one person may have several emails, or several people may share one.
- **Bots:** logins ending in `[bot]` (case-insensitive) and accounts whose API `type` is `Bot` are excluded, so automation does not inflate anyone’s numbers.
- **Self-reviews:** a formal review by the same login that opened the pull request is excluded.

### Line changes are approximate with a date range

GitHub only exposes line changes as weekly totals per contributor. When a date range is selected, TeamLens counts any week that overlaps the range in full and marks those totals with `≈`. Commit, PR, review, issue and comment counts are filtered to the exact selected days. If GitHub has not finished computing contributor statistics (it answers `202` while working), TeamLens retries twice, 1.5 seconds apart, then reports line changes as unavailable rather than showing zero.

### Fetch caps and other limits

GitHub’s unauthenticated API is shared per public IP address and allows **60 requests per hour**. TeamLens keeps its usage bounded: up to 1 repo request, 5 commit pages (500 commits), 2 PR pages (200), 2 issue pages (200), 2 comment pages per endpoint (200 each), 20 review requests (one per newest PR), and up to 3 attempts for contributor stats. Most reports use between 7 and 37 requests (an empty-ish repo with one PR is about 7–8; a capped repository with 20 review requests is at most 37). Each request times out after 15 seconds so a stalled connection fails with a message instead of spinning forever.

- **Not a performance review.** Activity is evidence, not a grade. It cannot see code quality, planning, debugging, mentoring, unmerged local work, or work outside GitHub.
- **Default branch only.** Commits on other branches are not counted until merged (and merge commits themselves are excluded).
- **Creation-date inclusion for PRs and issues.** A pull request or issue opened before the start date is not shown, even if it was merged or closed inside the range. Reviews on older pull requests are therefore not counted either.
- **Formal reviews are sampled by PR.** Only the 20 newest pull requests in range are checked for formal reviews, and only the first 100 reviews returned for each of those pull requests are counted. Review comments are counted separately as comments.
- **Caps are explicit.** When a list hits its cap (and GitHub signals another page), the report says so in “Read this before sharing”. Nothing is silently extrapolated.
- **Filters happen after fetching.** For PRs, issues and comments TeamLens stops paging once a page reaches before the start date, but it still filters items client-side to the exact timestamps.
- **Dates are local days.** Date inputs are interpreted as local midnight to local end-of-day and sent to GitHub as UTC instants. Weekly buckets and calendar dates in exports use UTC.
- **Live data only.** Deleted GitHub accounts, deleted comments, history removed by force-push, and edits are whatever GitHub reports at fetch time. Line statistics depend on GitHub’s own background calculation and can lag.
- **Avatars.** If the API returns an avatar URL, the browser loads that image from `avatars.githubusercontent.com`; otherwise initials are drawn locally. Avatars are decorative (`alt=""`).
- **Not affiliated with GitHub.** GitHub and the GitHub logo are trademarks of GitHub, Inc. TeamLens only uses the public REST API.
- **Browser requests skip CORS preflights.** TeamLens sends only the CORS-safelisted `Accept: application/vnd.github+json` header, with no `X-GitHub-Api-Version` header, so the browser does not need an extra `OPTIONS` request before every API call. GitHub defaults to REST API version `2022-11-28` when the version header is omitted, and TeamLens relies on that default.

## Privacy

- TeamLens is a static site. There is no backend, database, analytics, tracking pixel or login.
- The only network requests the app makes are to `api.github.com` (plus avatar images on `avatars.githubusercontent.com` when present in API responses). It never sends your form input anywhere else.
- Reports are built in the current tab and are not stored. Refreshing starts over; exports are created locally as Blob downloads.
- The shared URL only contains the public `repo` name and optional dates.
- The demo dataset is made up: `campus-marketplace/campus-marketplace` and its people, PRs and emails are fictional.

## Run locally

Requires **Node.js 22 or newer** (no `npm install` needed — there are no dependencies).

```bash
npm run serve   # serves the app at http://127.0.0.1:4173/
npm test        # runs the Node built-in test runner
```

Use `PORT=5000 npm run serve` (or `$env:PORT=5000; npm run serve` in PowerShell) to pick another port. Any static file server works just as well, e.g. `python -m http.server 4173`.

### Tests

There are 59 tests using `node:test` and `node:assert/strict` — no test framework dependencies:

- `tests/repo.test.mjs` — repo URL/shorthand parsing, date parsing and validation.
- `tests/format.test.mjs` — number, percent, plural and date-range formatting.
- `tests/filter.test.mjs` — contributor filter query normalisation and case-insensitive matching (display names, logins, optional `@`, extra whitespace, anonymous contributors, empty queries and unsafe inputs).
- `tests/report.test.mjs` — aggregation rules, bot/merge/self-review exclusion, unlinked email grouping, date filtering, honest notes, insights, weekly buckets, concentrated-commit warnings, and the documented demo totals.
- `tests/github.test.mjs` — pagination and `Link: rel="next"` handling, early stop before the start date, PR review caps, 202 stats retries, 204 stats, timeout/network wrapping, and friendly mapping of 404/409/451/5xx/rate-limit errors using a fake `fetch`.
- `tests/export.test.mjs` — RFC 4180 CSV quoting, formula neutralisation, Markdown escaping and export structure.

GitHub Actions runs `npm test` on Node 22 and 24 for every push and pull request (`.github/workflows/ci.yml`). The UI was also smoke-checked in headless Chrome at 1280px, 390px and 320px widths in light and dark mode, including validation errors, downloads and a real public repository; that browser pass is manual, not part of CI.

## Project structure

```text
index.html                 Page shell, form, report containers, How it works, footer
styles.css                 Responsive light/dark styles, chart, print layout
favicon.svg                Local favicon (no external assets)
src/
  app.js                   Browser entry: form/URL state, fetch orchestration, rendering, exports
  lib/
    repo.js                Parse repo URL / owner-repo shorthand and local date ranges
    github.js              GitHub REST client: paged fetching, caps, retries, timeouts, error mapping
    report.js              Pure aggregation, notes, insights, weekly buckets (no DOM, no network)
    chart.js               Pure chart data: top series, Other grouping, week segments, peak
    filter.js              Pure contributor filter: query normalisation and matching for large reports
    export.js              Markdown and CSV generation, CSV formula guarding
    format.js              Number, percent, date and range formatting
    demo-data.js           Fictional demo dataset
tests/                     Node built-in test suite (fake fetch, no real network)
scripts/serve.mjs          Tiny dependency-free static server for local use
docs/                      README screenshots (generated from the demo report)
.github/                   CI workflow, issue forms and PR template
CONTRIBUTING.md            How to help, local workflow and project rules
LICENSE                    MIT
```

### How the parts fit

1. `app.js` validates the form and calls `fetchReportData()` in `github.js`.
2. `github.js` builds URLs for `https://api.github.com/repos/{owner}/{repo}`, follows `Link` headers, filters what the report needs, and returns a plain dataset with `limits` flags.
3. `report.js` turns that dataset (or `demo-data.js`) into members, totals, notes, insights and weekly buckets. It has no DOM or network access, which is why it can be tested directly.
4. `chart.js`, `filter.js` and `export.js` derive chart series, contributor filter matches and Markdown/CSV from the report.
5. `app.js` renders everything with `document.createElement`/`textContent` (never `innerHTML` for API data) so repository descriptions, names and logins cannot inject markup.

## Contributing

Bug reports, accessibility fixes, clearer wording and small focused improvements are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Use the issue forms for bugs and feature ideas; note that this is a small, best-effort project maintained alongside study.

Project rules in short:

- Keep metrics honest and definitions documented; show limits and caps instead of hiding them.
- No tracking, paid APIs, secret keys, fake engagement, or committing personal data/screenshots with real names you should not share.
- Keep the app static with no runtime dependencies and no build step unless discussed in an issue first.
- Run `npm test` and include tests for logic changes.

## License

[MIT](LICENSE) © TeamLens contributors.
