# Contributing to TeamLens

Thanks for taking a look! TeamLens is a small static project with a simple goal: make contribution reports from public GitHub data clear, fair and honest about their limits. Contributions of all sizes are welcome — bug reports, wording fixes, accessibility improvements, tests and small features.

This is a best-effort project maintained alongside study, so reviews may take a little time. Please keep changes focused.

## Ground rules

1. **Be honest about numbers.** Every metric must have a plain-language definition and visible caveats. If a change makes a number easier to misread, document it in the report notes and `README.md`, and add tests.
2. **Stay static, free and private.** No backend, accounts, paid APIs, API keys, tracking, analytics or cookies. The only network calls are to GitHub’s public API (and GitHub avatar URLs when returned by the API).
3. **No runtime dependencies or build step** unless an issue has discussed and agreed to it first. The app is plain HTML, CSS and ES modules.
4. **Protect people’s data.** Never commit tokens, `.env` files, private repository data, or personal information (including in screenshots). When sharing a report link or screenshot, use public repositories or the fictional demo data.
5. **No fake engagement.** Please don’t ask for stars, follows or inflated metrics. Bug reports and honest feedback are much more useful.
6. **MIT license.** By contributing, you agree your contribution is provided under the repository’s [MIT License](LICENSE). Only submit code or assets you have the right to share.

## Development setup

You need **Node.js 22 or newer**. There is nothing to install.

```bash
npm test        # built-in Node test runner, all offline with a fake fetch
npm run serve   # local server at http://127.0.0.1:4173/
```

Other checks that are useful before opening a pull request:

```bash
node --check src/app.js
node --check src/lib/github.js
```

Then open <http://127.0.0.1:4173/?demo=1> in a browser and try:

- `?demo=1` (demo report) on a narrow window and in light/dark mode.
- A real public repository you are allowed to share.
- An invalid repo, a reversed date range, and a repo that does not exist (friendly error states).
- Copy Markdown, Download `.md`, Download `.csv`, and Print/PDF.

The test suite runs with `node --test`; there is no test framework or lint config to install. Tests should not make real network requests — pass a fake `fetchImpl` to `fetchReportData()`, as `tests/github.test.mjs` does.

## Project conventions

- **`src/lib/` is pure logic.** `report.js`, `chart.js`, `filter.js`, `export.js`, `repo.js` and `format.js` must not touch the DOM or the network. `github.js` only fetches through the injected `fetchImpl` (default `globalThis.fetch`). This keeps unit tests fast and deterministic.
- **`src/app.js` renders safely.** Build DOM nodes with `document.createElement`/`textContent` helpers. Never interpolate API strings (repo names, descriptions, logins, names) into `innerHTML` or attributes that execute code.
- **No external fonts, scripts, CDNs or images** in the page shell. Styles use system fonts and CSS custom properties for light/dark themes.
- **Accessibility matters.** Keep labels tied to inputs, errors announced, focus handled sensibly, headings in order, chart numbers available in the table, and colour contrast readable in both themes.
- **Respect the request budget.** GitHub allows 60 anonymous requests per hour per IP. If you add a GitHub call, account for it in `DEFAULT_LIMITS`, keep pages capped, update the loading estimate and README, and expose any truncation in the report notes. Send only CORS-safelisted headers (like `Accept`): a custom header such as `X-GitHub-Api-Version` makes the browser send an extra `OPTIONS` preflight before every request.
- **Update docs and tests with behaviour changes.** When a metric definition, exclusion, cap or error message changes, update `README.md`, the affected tests and `src/lib/report.js` notes in the same pull request.
- **Screenshots.** `docs/screenshot.png` and `docs/screenshot-mobile.png` are generated from the fictional demo report. If a UI change makes them stale, refresh them from `?demo=1` (never with a real repo’s personal data).

## Reporting bugs and suggesting features

- Use the issue forms: **Bug report** or **Feature or improvement**. They ask for the details needed to reproduce or evaluate an idea.
- For bugs, include what you expected, what happened, and the public repo or demo report you used. Do not paste tokens or private information.
- For features, describe the problem first. New metrics are easiest to accept when they have a clear definition, a visible caveat and a way to test them.

## Pull requests

1. Open an issue first for anything beyond a small fix, so the approach can be agreed.
2. Create a branch from `main` with a descriptive name (for example `fix/csv-formula-guard` or `feature/weekly-table`).
3. Keep the change focused and include tests for logic changes.
4. Run `npm test` locally and check the UI in a browser for visual changes.
5. Fill in the pull request template: what changed, why, how you tested it, and screenshots for UI changes.
6. Link the issue the pull request resolves. Maintainers will review and may ask for changes before merging.

## Releasing

There is no build or package to publish. Releases are git tags on `main` after meaningful changes, with notes summarising user-visible changes and any limits or fixes. GitHub Pages serves the repository root from `main`.
