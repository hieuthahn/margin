# Testing

The end-to-end suites drive the built extension in Chrome for Testing against a local mock provider.

```sh
npm install
npx playwright-core install chromium
npm run test:e2e
```

`npm run test:e2e` builds `dist`, runs every suite of `tests/e2e/suites`, prints pass and fail counts, and fails if one fails. Name suites to run just those (`-- pagechip suggest`). `--no-build` reuses the build, `--jobs 4` runs four suites in parallel and `--retry` reruns a failure alone. Screenshots go to `tests/e2e/out`.

`npm run test:firefox` builds `dist-firefox` and runs `tests/e2e/firefox/suites` in Firefox Developer Edition and Zen, whichever of the two is installed, through geckodriver and WebDriver BiDi. The suites drive the in-page overlay, the native sidebar on `about:` pages, the toolbar button, the shortcut, the @ menu, settings, the permission window, the MCP sign-in window and the native host. They also read a page's screenshot, its largest frame, its YouTube captions and its WebMCP tools through the background, and attach files by picker and by drop. Add `--browser=zen` or `--browser=deved` to run one browser.

`npm run test:firefox:ported` runs the Chrome suites in `tests/e2e/suites` on Firefox without changing them. It copies them to `tests/e2e/firefox/.ported/` beside `tests/e2e/firefox/compat`, a small layer that answers the Playwright calls the suites make through WebDriver BiDi. Extension pages open inside a page, because BiDi cannot script them as tabs, and a framed Margin page stands in for the service worker. The runner skips suites that only make sense in Chrome and lists the known Firefox failures with their reasons, so it fails only on a new failure. Add `--browser=zen` to run Zen, or name suites to run only those.

`npm run lint` checks the code with ESLint's recommended rules.

Two suites reach past the mock through the native host. `local` lists the skills in `~/.claude/skills`, and `tools` sends one message to Claude Haiku through Claude Code and reads the model list from Codex, so it needs both CLIs signed in and spends a little of the subscription.
