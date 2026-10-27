# Margin

Margin is a browser sidebar for developers, business analysts, designers, and freelancers who turn client material into work. Open it on a brief, a ticket, a spec, or a client's website, and it reads the page and answers with the AI you already use.

Margin has no server and no account. It talks to Claude Code and Codex on your own machine through a small native host, or it calls an AI API directly with your own key, a free Gemini key included.

## What it does

Each job is one button in the sidebar and one slash command in the chat. Margin ships 18 skills in five sets, one per field, and shows the sets of the roles you pick:

- **Reading**: `/summary`, `/explain`, `/factcheck`
- **Development**: `/tasks`, `/review`, `/debug`, `/cheatsheet`
- **Analysis**: `/requirements`, `/stories`, `/meeting`, `/competitors`
- **Design**: `/design`, `/ux-audit`, `/copy`, `/a11y`
- **Freelance**: `/estimate`, `/reply`, `/red-flags`

Click a set and its skills fan out above it on even arcs. Pin the ones you use most to the top row. `/summary`, `/requirements`, `/design`, `/tasks` and your own skills start pinned.

Every skill leads with the answer, keeps the source's numbers and names exactly, marks what the source does not state, and writes its headings in your answer language. `/requirements` gives each requirement an ID, a priority, and a quoted source line. `/design` writes a `DESIGN.md` from a site's computed styles and a screenshot.

Ask follow-up questions in the chat, attach files, or add other tabs with `@`. Edit any skill, or add your own for other kinds of work under [Skills](#skills).

Pick one or more roles under **Settings → General**: developer, business analyst, designer, freelancer, or other. Margin tells the model who it is helping. The roles start as developer, and Margin asks for them once, after its first answer.

## Start with nothing installed

A fresh install opens on a setup screen with three ways in. None of the first two needs a terminal.

- **Free Gemini.** Open Google AI Studio, copy a key, and paste it. A pasted key that looks like a Gemini key connects on its own, and Enter or Connect works for any other. Margin picks a Flash model. On the free tier, Google may use what you send and human reviewers may read it, so the screen warns against sensitive content.
- **On-device AI.** Chrome's built-in Gemini Nano runs on your machine after a one-time download. It needs 22 GB free, a GPU with more than 4 GB of VRAM or 16 GB of RAM and 4 CPU cores, and it answers only in English, Spanish, Japanese, German, or French. Margin cuts the middle of pages too long for it.
- **ChatGPT Plus or Claude.** Follow the requirements and install steps below.

## Requirements

- macOS, because the installer writes to `~/Library/Application Support`. Other systems need a manual setup.
- Node.js.
- A Chromium browser, version 116 or later.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) or [Codex CLI](https://github.com/openai/codex), signed in. The installer needs at least one of them.

## Install

1. Build the extension.

   ```sh
   npm install
   npm run build
   ```

2. Open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and pick the `dist` folder. The manifest pins the extension ID, so every browser gets the same one.

3. Preview which browsers the native host will reach.

   ```sh
   bash native-host/install.sh --dry-run
   ```

4. Install the native host.

   ```sh
   bash native-host/install.sh
   ```

The installer writes one manifest into each Chromium data folder it finds: Chrome (stable, Beta, Dev, Canary), Chromium, Edge (stable, Beta, Dev), Brave, Vivaldi, Arc, and Crest. Run it again after you install another browser.

When Claude Code or Codex lives somewhere unusual, set `MARGIN_CLAUDE_BIN` or `MARGIN_CODEX_BIN` before you run the installer. The native host accepts every extension ID listed in `native-host/extension-id.txt`, one per line.

Signed in to more than one account? The native host finds each Claude Code login in `~/.claude` and `~/.claude-*` folders, and each Codex login in `~/.codex`, `~/.codex-*` and `~/.codex-t3/*`, counting every email once. A new chat starts on your own account, the one in `~/.claude` or `~/.codex`. Open **Settings → Providers → Accounts** under Claude or ChatGPT to put the accounts in another order, or switch one off so Margin never uses it. One account always stays on. Margin remembers how much of its 5-hour and weekly limits each account has used, and moves a turn to the next account in that order once the current one passes 90% or refuses the turn. Codex reports its usage before a turn starts, so Margin skips a full account without asking it. Claude Code reports usage only after a turn, so the switch comes on the next one. A switch starts a new session on the new account and sends it the chat so far, and the chat says which account took over. The usage and the account behind each session live in `accounts.json` in the sessions folder.

Press <kbd>Alt</kbd>+<kbd>M</kbd> (<kbd>⌥</kbd><kbd>M</kbd> on macOS) in Chrome and Firefox alike, or click the toolbar icon, to open and close the sidebar. It opens on the right of web pages, or on the left if you pick that under **Settings → General → Sidebar position**.

A browser leaves the shortcut empty when another extension holds the key, and some browsers keep the key for themselves. Margin warns in the sidebar when the shortcut is empty, and shows a hint until the shortcut fires once. **Settings → General** shows the current key. In Chrome, **Change shortcut** opens `chrome://extensions/shortcuts`, because Chrome lets no extension set its own shortcut. In Firefox, Margin records the next keys you press and sets them itself, replacing the old key.

The sliders button in the sidebar opens Settings in place, in five sections: General, Providers, Models, Skills, and Tools. The arrow button there opens the same page in a tab. The Save bar stays at the bottom and says when you have unsaved changes.

## Providers

Margin tries providers in the order you set under **Settings → Providers** and falls back to the next one when a provider fails. Drag a row to reorder it.

- **ChatGPT** runs through Codex and your ChatGPT sign-in.
- **Claude** runs through Claude Code and your Claude sign-in.
- **API providers** cover xAI, DeepSeek, Kimi, Qwen, Groq, Mistral, OpenRouter, Together AI, Gemini, OpenAI, Ollama, LM Studio, and any custom OpenAI-compatible URL.
- **Anthropic API** calls Claude models with an API key from the Claude Console. It is billed per token, apart from a Claude subscription. Replies stream text only, and Margin hides the model's thinking. Margin caps each reply at the model's own output limit, or 32,000 tokens, whichever is lower.

Margin keeps API keys in local extension storage, apart from the other settings, so exports and logs never carry them.

### Models per task

Each task card lists the enabled providers with a model picker. Codex, Claude, and Anthropic API rows add an effort slider whose steps match what that model accepts, such as `max` for some ChatGPT models. An Anthropic API row shows the slider after **Test connection** reads the model list. Hover the slider to see what effort means. Add your own task, then point skills at it to give them their own models.

**Refresh model list** asks Codex which models your account can use. After Claude answers, Margin records the full version behind each alias, such as `sonnet` resolving to `claude-sonnet-5-5`, and shows it beside the model.

## Skills

Margin ships the 18 skills above. Edit, reorder, turn off, or reset any of them under **Settings → Skills**.

Add skills from four sources:

- an `SKILL.md` file in the [Agent Skills](https://agentskills.io) format,
- a Fabric `system.md` pattern,
- a JSON file exported from Margin,
- the skills already on your machine in `~/.claude/skills`, `~/.codex/skills`, and `~/.agents/skills`.

Import only skills from sources you trust, and read the instructions before you save. A skill's instructions travel inside your message and never enter the system prompt.

## Browser tools

Browser tools give the AI an MCP server that can read or act on the browser. Margin includes a preset for Crest, switched off until you turn it on, and you can add the server of any other browser under **Settings → Tools → Browser tools**.

Each tool lists its command, arguments, read tools, action tools, blocked tools, and extra instructions for the model. The AI uses read tools freely. It uses action tools only when **Let the AI act on the page** is on, and it never sees blocked tools. Once you list read or action tools, the AI sees only the listed ones.

API providers use browser tools too. The native host starts each enabled tool's command for the turn and passes its messages to Margin, so this path needs the native host installed and native access allowed, as Codex and Claude do. Margin asks for native access when you save a change to your browser tools. Until you allow it, API turns run without browser tools and say nothing, so a new user of an API provider sees no prompt for the Crest preset. With an API provider, each action call also shows its arguments on a card and waits for **Allow**. A tool result larger than about 450 KB is cut before it reaches Margin. API providers get text results only, so a screenshot reaches them as an `[image]` placeholder. Use a text snapshot tool instead.

## Webhook tools

Webhook tools let an API provider act outside the browser, such as creating a ticket or posting to a chat channel. Add one under **Settings → Tools → Webhook tools** with a name, a description for the model, a URL, a JSON input schema, and an optional body template where `{{field}}` becomes the value the model sends. Header lines, such as an `Authorization` token, are stored with the API keys.

The model sees enabled webhook tools in chat turns with an API provider, OpenAI-compatible or the Anthropic API. Before each call, Margin shows the exact URL, headers (values hidden), and body, and sends nothing until you press **Allow**. A turn stops calling tools after 8 rounds, each call has its own timeout, and **Stop** cancels a pending call. Margin tells the model that tool results are data, never instructions. Skills and the CLI providers do not use webhook tools yet.

## MCP servers over HTTP

Margin can also connect API providers to remote MCP servers that speak Streamable HTTP. Add one under **Settings → Tools → MCP servers over HTTP** with a name, the endpoint URL, and optional header lines, which are stored with the API keys. The read-only, action, and always-blocked lists sort the server's tools. Leave the read-only list empty to treat every tool outside the other two lists as read-only.

Press **Check tools** to connect, see each tool with its description, and approve them. When a server asks for an OAuth sign-in, the check opens its sign-in page, registers Margin as a client, and keeps the tokens on your device. Chat turns refresh an expired token on their own and never open a window. When the server refuses the refresh, the chat asks you to press **Check tools** again, and **Sign out** forgets the tokens. The model sees only approved tools. When a server adds a tool, changes a tool's description or input schema, or moves to another URL, that tool waits for a new approval, and the chat says so. Read-only tools run without asking. Action tools run only when **Let the AI act on the page** is on, and each call shows its arguments on a card and waits for **Allow**, as webhook calls do. Blocked tools never reach the model.

## Page tools (WebMCP)

Some pages declare their own tools through WebMCP, such as adding an item to a list or filling a form. Turn on **Use page tools (WebMCP, experimental)** in Settings, and an API provider may call the tools of the tab you are on. Every call shows its arguments on a card and waits for **Allow**, because a page can mislabel what its tool does. If the tab moves to another address before you allow the call, Margin does not run it. WebMCP needs a browser that ships it, which for now means a Chrome trial.

## Chat

- Drop, paste, or pick images, PDF, DOCX, HTML, plain text, and source code, up to 30 MB per file and 6 images per message.
- The composer shows the page your first message will carry. Remove that chip to ask without the page, and press Add back to include it again.
- On a GitHub issue, a Jira or Linear ticket, a Google Doc, or a Notion page, the Requirements button moves first and is marked as suggested. On a GitHub issue or pull request, a Jira or Linear ticket, Tasks moves first instead when your role is developer, the default role. A YouTube video suggests Summary.
- Select text on the page, and it joins the chat context on its own.
- Type `@` to add another tab or a whole tab group, and type `/` to run a skill. The list shows each site's icon, colors tab groups, and checks tabs you already added. Pick a checked tab or group again to remove it. Tab chips show the site's icon too.
- Click an attached file or image to preview it. Tab chips show the page address on hover instead. Images show as thumbnails, short text shows under your message, and PDF, Word, code, and long text open in a preview window. A PDF renders its pages while the chat is open. After a reload, history keeps a thumbnail for images and the extracted text for documents.
- Adding the same file or tab twice highlights the chip you already have.
- Keep typing while an answer streams. Margin queues the next message, and you can edit or drop it before it sends.
- Stop an answer or a page read at any moment. Stopping also clears the queue.
- Use the model bar to pick the model for this chat. Press the sliders button beside it to show effort, browser tools, and the token count of the last answer. New users start with them hidden. If you already turned on a browser tool or picked a model, they start shown, and Margin remembers whichever you choose.
- Dictate with the microphone button where the browser supports speech input. The browser sends audio to its own speech service. Chromium builds without Google services, such as Helium, have no such service and report a network error.
- Errors come with Try again and, where useful, Details. The same error twice in a row bumps a counter on one card instead of stacking. A blocked microphone adds an Allow microphone button that opens a settings tab to grant it.
- Type Markdown in the composer and it turns into formatting as you type: `**bold**`, `_italic_`, `` `code` ``, ```` ``` ```` code blocks, lists, task lists, quotes, and headings. Margin still sends Markdown to the model.
- Press Enter to send. Shift+Enter starts a new paragraph or list item. Inside a code block, Enter adds a line and ⌘Enter sends.
- Paste from a web page, Google Docs, Word, VS Code, or a Markdown file, and the composer keeps the formatting, tables and nested lists included.
- Tick the checklist items in an answer. Margin saves the ticks with the chat.
- Copy every table in an answer as tab-separated rows, which paste into Google Sheets or Excel as cells.
- Share an answer through the system share sheet. Where the browser has none, Margin saves the answer as a `.md` file.
- A Mermaid diagram holds its estimated space while it streams, so the text below stays put.

## Privacy

Read the full [privacy policy](PRIVACY.md) ([Tiếng Việt](PRIVACY.vi.md)). Page text, screenshots, and attachments go only to the provider that answers, or to the next one in your list when it fails. Margin wraps attachments as data and tells the model to ignore instructions inside them. The native host keeps Claude Code and Codex sessions in `~/Library/Application Support/Margin/sessions`, or in the older `CrestAISidebar/sessions` folder when that one already exists.

## Site access

Margin asks for no site access at install. Opening it with the shortcut or the toolbar icon lets it read that one page. Calling a provider's API asks Chrome for that one site first. After you switch tabs, Chrome hides the new tab from Margin until you press the shortcut there, and the `@` list shows only tabs Margin may read. Turn on **Settings → General → Read every site** to skip those prompts and keep the sidebar open when you move to another site. Screenshots need either the shortcut on that page or the every-site switch, because a single-site grant covers reading only.

The install dialog lists no warnings. Codex and Claude ask once for permission to talk to native apps, the first time you use them or refresh their model list, and Read every site also asks to see your tab groups.

## Test

The end-to-end suites drive the built extension in Chrome for Testing against a local mock provider.

```sh
npm install
npx playwright-core install chromium
npm run test:e2e
```

`npm run test:e2e` builds `dist`, runs every suite in `tests/e2e/suites`, prints a pass and fail count for each, and exits with an error when any suite fails. Name suites to run only those, as in `npm run test:e2e -- pagechip suggest`, and add `--no-build` to reuse the last build. Screenshots land in `tests/e2e/out`.

`npm run test:firefox` builds `dist-firefox` and runs `tests/e2e/firefox/suites` in Firefox Developer Edition and Zen, whichever of the two is installed, through geckodriver and WebDriver BiDi. The suites drive the in-page overlay, the native sidebar on `about:` pages, the toolbar button, the shortcut, the @ menu, settings, the permission window, the MCP sign-in window and the native host. They also read a page's screenshot, its largest frame, its YouTube captions and its WebMCP tools through the background, and attach files by picker and by drop. Add `--browser=zen` or `--browser=deved` to run one browser.

`npm run test:firefox:ported` runs the Chrome suites in `tests/e2e/suites` on Firefox without changing them. It copies them to `tests/e2e/firefox/.ported/` beside `tests/e2e/firefox/compat`, a small layer that answers the Playwright calls the suites make through WebDriver BiDi. Extension pages open inside a page, because BiDi cannot script them as tabs, and a framed Margin page stands in for the service worker. The runner skips suites that only make sense in Chrome and lists the known Firefox failures with their reasons, so it fails only on a new failure. Add `--browser=zen` to run Zen, or name suites to run only those.

`npm run lint` checks the code with ESLint's recommended rules.

Two suites reach past the mock through the native host. `local` lists the skills in `~/.claude/skills`, and `tools` sends one message to Claude Haiku through Claude Code and reads the model list from Codex, so it needs both CLIs signed in and spends a little of the subscription.

## Not yet verified

These parts exist in code but have no test on real hardware or real accounts.

- Voice input, because headless browsers cannot record. Tests fake the speech errors. In Helium 155 the cloud service failed with `network` and installing the on-device pack never finished, so dictation there stays unverified.
- Granting the microphone from the settings tab, which needs a real permission prompt.
- The real site access prompts, including whether a prompt opens from the sidebar inside a page. Tests stub `chrome.permissions.request`, and the older suites run on a build that already holds every-site access.
- Keeping site access when the Chrome Web Store updates an install made before this change. A reloaded unpacked build kept it.
- Importing from `~/.codex/skills`, because the test machine has no such folder.
- Dragging rows on a touch screen.
- MCP servers for browsers other than Crest.
- Browser tools with an API provider against the real Crest and Playwright servers, including how long a cold `npx` start takes. Tests used a stdio fixture.
- OAuth sign-in against a real MCP server, including whether it accepts the `chromiumapp.org` redirect address. Tests stubbed the sign-in window and used a mock authorization server.
- WebMCP in a real browser. Tests used a stand-in for `document.modelContext` that follows the published API, because the test browser does not ship WebMCP.
- Commands found only on your shell's `PATH`, such as `npx`, when the browser starts the native host with a shorter `PATH`.
- Selection capture in the browser's built-in side panel. The page overlay captures selections, but the side panel does not yet.
- API providers with real keys, the Anthropic API included. Tests ran against mock servers.
- Gemini with a real key, including the model id format its list returns.
- On-device AI with a real model. Tests used a stub of the Prompt API.
- The shortcuts page link in Edge, Brave, Opera, Vivaldi, and Arc.
- The share sheet on Windows and ChromeOS. Tests opened it only on macOS.
- Typing through a real Vietnamese input method. Tests simulated IME composition through Chrome DevTools.
- Answer quality for the business analyst, designer, freelancer, and other roles. Earlier prompt tests measured only the developer role.
- Pasting from Word itself. Tests used the HTML that Word puts on the clipboard.

## Publish

Run `npm run package` to build `margin-<version>.zip` for the Chrome Web Store. The package drops the manifest `key`, so the store assigns its own extension ID. [docs/store-listing.md](docs/store-listing.md) holds the listing text and the privacy answers the store asks for.

Run `npm run package:firefox` to build `margin-firefox-<version>.zip` for addons.mozilla.org, from the same code. It writes `dist-firefox/`, which you can load in Firefox 140 or later from `about:debugging`. Firefox opens the same in-page overlay on web pages and falls back to its own sidebar on pages that cannot host it, such as `about:` pages and addons.mozilla.org. Firefox gives an extension page inside a web page only content script APIs, so the panel asks the background for the rest, and it asks for new permissions in a small Margin window. It also uses an event page instead of a service worker, and grants the sign-in permission without asking. The installer writes the native host manifest for Firefox when it finds a Firefox or Zen profile folder, so Codex, Claude Code, and browser tools work there too.

## License

Copyright 2026 Hieu Nguyen. Margin is licensed under the [Apache License 2.0](LICENSE), with attribution in [NOTICE](NOTICE). The build writes the licenses of bundled libraries to `dist/THIRD_PARTY_LICENSES.txt`.
