# Testing

The end-to-end suites drive the built extension in Chrome for Testing against a local mock provider.

```sh
npm install
npx playwright-core install chromium
npm run test:e2e
```

`npm run test:e2e` builds `dist`, runs every suite of `tests/e2e/suites`, prints pass and fail counts, and fails if one fails. Name suites to run just those (`-- pagechip suggest`). `--no-build` reuses the build, `--jobs 1` runs one suite at a time instead of four and `--retry` reruns a failure alone. Screenshots go to `tests/e2e/out`.

Set `MARGIN_ARDIA` to an Ardia binary (`/Applications/Ardia.app/Contents/MacOS/Ardia`) to run the side panel suites, the ones built on `tests/e2e/sidepanel.mjs`, in a scratch Ardia instead of Chromium. Ardia shows and closes side panels differently from Chrome, and CI cannot run it, so run the side panel suites this way after changing how panels open or close.

`npm run test:firefox` builds `dist-firefox` and runs `tests/e2e/firefox/suites` in Firefox Developer Edition and Zen, whichever of the two is installed, through geckodriver and WebDriver BiDi. The suites drive the in-page overlay, the native sidebar on `about:` pages, the toolbar button, the shortcut, the @ menu, settings, the permission window, the MCP sign-in window and the native host. They also read a page's screenshot, its largest frame, its YouTube captions and its WebMCP tools through the background, and attach files by picker and by drop. Add `--browser=zen` or `--browser=deved` to run one browser.

`npm run test:firefox:ported` runs the Chrome suites in `tests/e2e/suites` on Firefox without changing them. It copies them to `tests/e2e/firefox/.ported/` beside `tests/e2e/firefox/compat`, a small layer that answers the Playwright calls the suites make through WebDriver BiDi. Extension pages open inside a page, because BiDi cannot script them as tabs, and a framed Margin page stands in for the service worker. The runner skips suites that only make sense in Chrome and lists the known Firefox failures with their reasons, so it fails only on a new failure. Add `--browser=zen` to run Zen, or name suites to run only those.

Before calling a change done, follow `.claude/skills/verify-margin/SKILL.md`. It picks the suites and browsers for the changed files and says how to report a browser nobody checked.

`npm run lint` checks the code with ESLint's recommended rules.

Two suites reach past the mock through the native host. `local` lists the skills in `~/.claude/skills`, and `tools` sends one message to Claude Haiku through Claude Code and reads the model list from Codex, so it needs both CLIs signed in and spends a little of the subscription.

## Panel benchmark

Build the base revision in its worktree, then build the candidate and run the benchmark from the candidate worktree.

```sh
npm run build
node tests/e2e/bench-panel.mjs /path/to/base/dist dist
```

The script alternates builds in fresh Chromium profiles for five runs per condition. Each line reports the median, minimum and maximum in milliseconds. Run it separately from other browser tests.

- `load` measures navigation to the first layout of the API key form. `probeToForm` starts at the device availability check. The second condition leaves that check pending.
- History holds 300 synthetic conversations of 20 messages. `first` types `k`. `typing` takes the median of seven further inputs through `keyboard` that keep the same four results. `backspace` removes the last letter.
- `broad` replaces the query with `report` and returns 300 rows. `phrase` extends it to `report covers`. Each input checks result order, snippets and highlights, and reads row heights to force layout. The timings exclude screen painting and network requests.
