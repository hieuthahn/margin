# Margin on the Chrome Web Store

Updated 2026-12-31

## Listing

Margin helps readers turn client briefs, specifications and websites into requirements, summaries and design systems. The store ID is `ghfkibdlonpficihepfjcmbfacgkibhm`. Keep the Developer Tools listing in English and Vietnamese. The localized summaries live in [English](src/_locales/en/messages.json) and [Vietnamese](src/_locales/vi/messages.json). Use the [listing copy](docs/store-listing.md) for the two descriptions and the [store assets](docs/store/) for screenshots. Use the dashboard for current privacy answers.

## Access and privacy

Margin uses the side panel for chat, activeTab and scripting for page interaction, favicon for page icons, and storage and unlimitedStorage for settings and local conversations. Optional permissions support tab groups, provider sign-in, native tools and access to pages or services selected by the user. See the [manifest](src/manifest.json) and [privacy policy](PRIVACY.md). This patch requests no new permissions.

## Version history

- 0.2.6, prepared 2026-12-31 from 5e85ae6. Answers questions about YouTube videos with comments turned off without waiting for them, and imports local skills faster. Lets the reader go on while the last chat is restored, and keeps a question sent with a file during that time. Keeps the newest MCP sign-in or sign-out, and always shows that a reply was stopped. No new permissions and no listing or asset changes.
- 0.2.5, prepared 2026-12-30 from 4b1c800. Offers the next provider after a minute without a reply, and asks a provider that was slow and then failed last for a short while. Restores the panel on a page sooner. A running turn follows the settings: a provider, tool or MCP sign-in that was removed or changed gets no further request, and a CLI that fails after an allowed action ends the turn. No new permissions and no listing or asset changes.
- 0.2.4, prepared 2026-12-29 from f34a1d7. Opens long chats, reads comment-heavy pages and streams long code blocks faster, and no longer waits without limit for slow frames. Keeps MCP server connections between turns and runs read-only tools at the same time. Keeps the reader's place while a reply streams, and hardens how the panel connects to the page and how tool answers reach the model. No new permissions and no listing or asset changes.
- 0.2.3, prepared 2026-12-19 from 85742b4. Keeps each tab's side panel to that tab, so opening or closing Margin on one tab leaves the others alone. Also reads search-result grids as a whole page and shows YouTube timestamp chips as a light pill in the light theme. No new permissions and no listing or asset changes.
- 0.2.2, submitted 2026-12-16 from 24c64f6. Adds a light, dark or system appearance setting. No new permissions and no listing or asset changes.
- 0.2.1, prepared 2026-12-15 from 74a8b36. Keep sidebar actions in the intended window, honor configured shortcuts and preserve the chat when returning to the source fails. No listing or asset changes.
- 0.2.0, submitted 2026-12-14. Added provider setup and local Antigravity support.
