---
name: verify-margin
description: Prove a Margin change in the browsers it affects, Chromium, Ardia and Firefox, and name the ones left unchecked. Use before reporting any change under src/ or native-host/ as done or fixed, before a merge, and when a failure is reported in Ardia, Dia, Firefox, Zen or Safari. Not for docs, store or site changes.
---

# Verify Margin

A green Chromium run proves Chromium only. Margin passed all 86 Chromium suites on 2026-10-21 while the overlay's buttons and `connectNative` were broken in Firefox.

Run everything from the root of the worktree that holds the change. Each command must exit 0.

## 1. Reproduce first

For a reported bug, reproduce it in the browser the report names, on the old code. When no suite can reach it, say so before you edit, and never report a guess as the cause.

## 2. Build and pick suites

```sh
npm run build && npm run lint
ls tests/e2e/suites tests/e2e/firefox/suites
```

Name the suites that cover the changed files. Leave the full run to CI.

| Change | Chromium suites | Also run |
|---|---|---|
| Side panel, background, toolbar, shortcut (`background.js`, `side-panel-registry.js`, `panel-mode.js`, `shortcut.js`) | `sidepanel-*`, `sidebar-click`, `floating-after-sidebar`, `pushmode`, `pushwake` | Ardia, Firefox `sidebar` and `pushmode`, `node --test tests/*.test.mjs` |
| In-page overlay, frame relay (`overlay.js`, `overlay-hosts.js`, `frame-*.js`) | `framerelay`, `overlay-hosts`, `overlay-move-focus`, `overlay-restore`, `overlay-slow-panel`, `overlayfade` | Firefox `overlay` and `relay` |
| Native host, CLI providers (`native-host/`, `host-request.js`, `agy-*.js`) | `hostgate`, `hostgatepanel`, `hostskew`, `native-opt` | Firefox `native`, `npm run test:native` |
| Page reading, attachments, page tools (`page-*.js`, `attachments.js`, `extractors.js`) | `attach*`, `webmcp`, `youtubecomments` | Firefox `attach`, `capture`, `webmcp`, `youtube` |
| Settings, permissions (`options*.js`, `permissions.js`, `grant.js`) | `perms`, `settingsnav` and the changed section's suite | Firefox `settings` |
| Panel UI (`panel*.css`, `panel-*.js`) | the changed control's suite, `mutedcontrast` | Firefox `overlay`, screenshots in light and dark |

## 3. Run

```sh
node tests/e2e/run.mjs --no-build sidepanel-keys sidepanel-per-tab
node tests/e2e/firefox/run.mjs --browser=deved overlay native
```

The runners take exact suite names, not globs. The Firefox runner makes its own build.

For Ardia, first check that every suite you name uses the side panel harness:

```sh
grep -L "sidepanel.mjs'" tests/e2e/suites/sidepanel-keys.mjs tests/e2e/suites/sidepanel-per-tab.mjs
MARGIN_ARDIA=/Applications/Ardia.app/Contents/MacOS/Ardia node tests/e2e/run.mjs --no-build sidepanel-keys sidepanel-per-tab
```

`grep` must print nothing. A suite it prints ignores `MARGIN_ARDIA`, runs in Chromium and still passes, so it proves nothing about Ardia. This run starts a scratch Ardia and leaves the owner's Ardia alone.

`tools` spends the owner's subscription. Run it only when the change touches a real CLI turn.

## 4. Try to break it

Drive the change past its happy path in a scratch suite, `tests/e2e/suites/<name>.tmp.mjs`, modelled on the nearest suite. Pick the cases that fit: the same action twice, close halfway, switch tabs mid-answer, reload the extension, a page that cannot host the overlay, a permission refused, an empty or huge input. Turn a case that fails into a real suite, then delete the scratch file.

Look at the screenshots in `tests/e2e/out` for any visible change.

## 5. Check the installed build

Ardia loads the main checkout's `dist`, so a fix can pass here and stay missing there.

```sh
diff -qr dist "$(git worktree list --porcelain | sed -n '1s/^worktree //p')/dist"
ardia call extensions.list --json
```

No output from `diff` means the files match. In the list, Margin must show `"state": "ENABLED"` and `"errors": []`. Neither proves that the running extension reloaded.

Before the merge a difference is expected, so report it. After the merge, update the main checkout as the project notes say, build there, then run `ardia call extensions.reload -p id=ddagmfenmpnjdoaaanejonjeafdoflka` and repeat both checks. Never put unmerged code in the main `dist` unless the owner asks.

## 6. Report

Give one line per browser, in this shape:

```
Chromium: checked, sidepanel-keys and sidepanel-per-tab, 40 passes
Ardia: checked, the same suites in a scratch profile
Firefox Developer Edition: checked, overlay and native, 10 passes
Zen: not checked, not installed
Dia: not checked, no harness. Try: open the side panel, switch tabs, close it
Safari: not checked, safaridriver cannot reach extension UI
```

Write "checked" only for a browser that ran this change in this session. Give the owner one short manual step for each unchecked browser the change can affect. If a build or a browser did not start, paste the error.
