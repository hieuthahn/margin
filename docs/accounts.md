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

## Use a plan without installing a command-line app

Choose a service during setup or add it in **Settings → Providers**. If the browser shares the open tab's address, Margin can suggest a service from its site. A suggestion does not confirm a sign-in or an active subscription. Margin never reads sign-in cookies for suggestions.

- **Google AI Pro or Ultra**. Choose **Gemini** and open **Google AI Pro / Ultra**. [Claim eligible credits in AI Studio](https://aistudio.google.com/learn/claim-google-ai-plan-credits-in-ai-studio), then use the paid API key for that project. Google may require a deposit. API calls can cost money beyond the credits, including short model checks during setup. The Gemini website has a separate allowance. If the local helper finds Antigravity, it can show this tip without launching the app.
- **Poe**. Choose **Poe** and paste a [Poe key](https://poe.com/api/keys). Each chat spends points. Margin shows the remaining points when Poe reports them.
- **Venice**. Choose **Venice** and paste a [Venice key](https://venice.ai/settings/api). Margin shows a positive balance of included API credits. Further use may draw on your paid balance.
- **OpenRouter**. Choose **OpenRouter** and select **Sign in with OpenRouter**, or paste a key. Set a spending limit before approving. OpenRouter can create a key even if you close Settings without saving or setup fails after approval. Look for **Margin** under your keys. Chats use OpenRouter credits. You can revoke the key in [OpenRouter](https://openrouter.ai/keys).

To use two accounts from the same service, add the service twice, name each entry, connect each account separately and save. Check the order before chatting. If a request fails, Margin can send the conversation to the next enabled entry. Turn off any account that should not receive it.
