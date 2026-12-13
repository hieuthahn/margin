# Margin privacy policy

Updated on 13 December 2026. [Tiếng Việt](PRIVACY.vi.md)

Margin has no server and no account. Its authors collect nothing: no analytics, no crash reports, no usage counts. Margin sends what you share only to the AI provider you choose.

## What stays on your device

Margin keeps these in the browser's local extension storage:

- your settings, skills, and browser tool definitions,
- your API keys, kept apart from the other settings so exports and logs never carry them,
- your chat history, up to the 300 most recent chats, with thumbnails of images and the text extracted from documents.

Delete a chat from the history list, or remove the extension to delete everything it stored.

When you use ChatGPT or Claude through the native host, Margin keeps a working folder at `~/Library/Application Support/Margin/sessions`. Codex and Claude Code also keep their own session files under their own rules.

During setup, Margin can match the current site's address to a service on your device. It does not read login cookies or send the address to check a subscription. The optional native host can check for Antigravity without running it. Margin contacts a selected API service to check a key, load models and display available balances. Gemini model checks send a short test message that may count toward usage.

## What leaves your device

When you connect to Google Antigravity or refresh its quota, the local `agy` app contacts Google. When you run a task, Margin passes only the text in the task box to `agy`. It adds no page content, attachments or chat history. Margin discards the task and response when you close the dialog. The CLI can keep its own sessions and run your configured hooks and plugins. [Google’s Antigravity terms](https://antigravity.google/terms/) apply.

When you ask Margin something, it sends the AI provider the material that question needs:

- your message and the earlier messages of that chat,
- the text of the page you are on, plus a screenshot and the page's computed styles for skills that need them, such as `/design`,
- text you selected, tabs you added with `@`, and files you attached.

Margin sends it to the first provider in your list. When that provider fails, Margin tries the next enabled one, so the same material can reach a second provider. Turn off any provider you do not want to receive it.

When you turn on a browser tool, Codex, Claude, or the API provider you picked can read your open tabs through that tool's MCP server and send what they read to that provider. They act on pages only when **Let the AI act on the page** is on.

Each provider handles your data under its own terms. The free Gemini tier lets Google use what you send to improve its products, and human reviewers may read it. ChatGPT and Claude through the native host send data to OpenAI and Anthropic under your own sign-in. Chrome's on-device Gemini Nano and local providers such as Ollama and LM Studio keep everything on your machine.

Margin also contacts these, only when you act:

- the browser's speech service, when you dictate with the microphone,
- GitHub, when you import a skill from a GitHub link,
- the URL of a webhook tool you added, each time you press **Allow** on the card that shows the exact request it will send.
- an MCP server you added, when you press **Check tools**, and at each chat turn with an API provider while the server is on. Margin sends it the arguments of the tool calls the model makes: read-only tools you approved run without asking, and action tools wait for **Allow**.

Tab icons in the page chip and `@` list come from the browser's local `/_favicon/` cache, not from each site's server.

When you turn on page tools, the API provider you picked may ask to run a tool that the open page declared through WebMCP. Margin runs it in that page only after you press **Allow**, and sends the page's answer to that provider.

## Permissions

| Permission | Manifest key | What Margin does with it |
| --- | --- | --- |
| Read the current page | `activeTab`, `scripting` | Reads the page you opened Margin on. |
| Site access (optional) | `http://*/*`, `https://*/*` | Reads another site or calls a provider's API only after you allow that site, or after you turn on Read every site. |
| Tab groups (optional) | `tabGroups` | Lists your tab groups for `@`, asked together with Read every site. Margin sees the address and title of a tab only on sites you allowed. |
| Native messaging (optional) | `nativeMessaging` | Talks to the optional native host that runs Codex, Claude Code, Antigravity and your browser tools, only after you allow it. |
| Sign-in window (optional in Chrome) | `identity` | Opens OpenRouter when you choose to sign in. Margin stores the resulting API key locally. Opens the sign-in page of an MCP server that uses OAuth when you press **Check tools**. Firefox grants it at install, because it does not allow it as an optional permission. Margin keeps the tokens on your device, apart from the server list, and sends them only to that server. |
| Storage and side panel | `storage`, `unlimitedStorage`, `sidePanel` (Chrome only) | Stores the data above and shows the sidebar. Firefox shows it through its own sidebar without a permission. |
| Cached tab icons | `favicon` | Reads tab icons from the browser's local `/_favicon/` cache for the page chip and `@` list without contacting the site. |

## Children

Margin is a work tool and is not directed at children.

## Changes

A change to this policy appears in this file with a new date.
