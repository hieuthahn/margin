# Choose ChatGPT and Claude accounts

[日本語](accounts.ja.md)

1. Sign in to Codex for ChatGPT or Claude Code for Claude. [Install the native host](../README.md#install) and open Margin.
2. If the browser asks, allow Margin to connect to the apps on this device. On the setup screen, expand **Find ChatGPT or Claude** if needed.
3. Check only the accounts that may receive the conversation. Select **Connect**. If you already use Margin, open **Settings → Providers → Accounts**, select **Scan again**, choose accounts, enable the provider and save.

Margin reads local sign-in details. A plan name is a hint. Margin cannot verify billing, remaining access or a browser-only sign-in. If an account is missing, check the app is installed and signed in. If Margin asks for an update, run the installer from the same version as the extension.

## Which account receives my chat?

Drag accounts in **Settings → Providers** to change their order. A new chat starts with the first enabled account that has room. At 90% usage or if a request hits a limit, Margin can switch accounts. Codex can report usage before a turn. Claude Code reports it after a turn. Margin keeps usage and session ownership in the local sessions folder in `accounts.json`.

**A switch sends the chat so far to the next account.** Keep personal and work accounts separate by selecting only the ones you want to use together. For accounts connected through setup, Margin skips new logins until you enable them. Older configurations keep their previous routing.

Margin counts each email once per service. It checks `~/.claude.json` and `~/.claude-*/.claude.json` for Claude Code. For Codex it checks `auth.json` in `~/.codex`, `~/.codex-*` and `~/.codex-t3/*`.
