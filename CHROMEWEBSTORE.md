# Margin on the Chrome Web Store

Updated 2026-12-19

## Listing

Margin helps readers turn client briefs, specifications and websites into requirements, summaries and design systems. The store ID is `ghfkibdlonpficihepfjcmbfacgkibhm`. Keep the Developer Tools listing in English and Vietnamese. The localized summaries live in [English](src/_locales/en/messages.json) and [Vietnamese](src/_locales/vi/messages.json). Use the [listing copy](docs/store-listing.md) for the two descriptions and the [store assets](docs/store/) for screenshots. Use the dashboard for current privacy answers.

## Access and privacy

Margin uses the side panel for chat, activeTab and scripting for page interaction, favicon for page icons, and storage and unlimitedStorage for settings and local conversations. Optional permissions support tab groups, provider sign-in, native tools and access to pages or services selected by the user. See the [manifest](src/manifest.json) and [privacy policy](PRIVACY.md). This patch requests no new permissions.

## Version history

- 0.2.3, prepared 2026-12-19 from 85742b4. Keeps each tab's side panel to that tab, so opening or closing Margin on one tab leaves the others alone. Also reads search-result grids as a whole page and shows YouTube timestamp chips as a light pill in the light theme. No new permissions and no listing or asset changes.
- 0.2.2, submitted 2026-12-16 from 24c64f6. Adds a light, dark or system appearance setting. No new permissions and no listing or asset changes.
- 0.2.1, prepared 2026-12-15 from 74a8b36. Keep sidebar actions in the intended window, honor configured shortcuts and preserve the chat when returning to the source fails. No listing or asset changes.
- 0.2.0, submitted 2026-12-14. Added provider setup and local Antigravity support.
