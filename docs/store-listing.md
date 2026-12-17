# Chrome Web Store listing

Draft answers for the Chrome Web Store developer dashboard. Build the upload with `npm run package`, which writes `margin-<version>.zip` without the manifest `key`, so the store assigns its own extension ID.

## After the first upload

1. Copy the store's extension ID into a new line of `native-host/extension-id.txt`.
2. Ask users of Codex or Claude Code to rerun `bash native-host/install.sh`, so the native host accepts both the unpacked build and the store build.

## Store listing

**Name.** Margin

**Category.** Productivity, or Developer Tools.

**Languages.** English and Vietnamese.

**Summary** (from `extDescription`, 132 characters at most). Turn client briefs, specs and websites into requirements, summaries and design systems with the AI you already use.

**Keywords.** Name no AI providers, tools or skills in a list. On 2026-12-09 the store rejected a description that listed Claude, OpenAI, DeepSeek, Groq, OpenRouter, ChatGPT, Codex and Claude Code as keyword stuffing (violation "Yellow Argon").

**Filling the dashboard.** Fill each description from this file with `AGENT_BROWSER_SESSION="$(ardia browse session)" npm run store:description -- en` (or `vi`) after opening the dashboard with `ardia browse open` and choosing that language in the Ngôn ngữ menu. It refuses a description shorter than 500 characters or one that names a flagged provider, checks the menu shows the same language, and reads the field back; then press Lưu bản nháp. The field is locked while a submission waits for review. On 2026-12-09 a hand-written fill blanked both descriptions in the draft, which this script exists to stop.

**Description, English.**

> Margin is a browser sidebar for developers, business analysts, designers, and freelancers who turn client material into work.
>
> Open it on a brief, a ticket, a spec, or a client's website, and press one button. Margin has 18 skills in five sets by field: Reading, Development, Analysis, Design, and Freelance. Click a set to open its skills in a list, and pin the ones you use most to the top.
>
> - Requirements turns a brief into a list a developer can estimate from, with priorities, open questions, and a quoted source line for each requirement.
> - Summary leads with the main point, groups ideas by theme, and keeps the numbers exact, with timestamps for videos.
> - The other skills work the same way: the conclusion first, the details kept exactly as the source gives them.
> - Design reads a website's styles and writes a DESIGN.md with its palette, type scale, radius, and spacing.
>
> Ask follow-up questions, attach files, add other tabs with @, and write your own skills.
>
> Margin has no server and no account. Use a free Gemini key, Chrome's on-device AI, an API key from the provider you choose, or the AI subscription you already pay for, through a coding agent on your Mac.
>
> Margin asks for no site access at install. It reads the page you open it on, and asks before it reads anything else.
>
> Open source under the Apache License 2.0.

**Description, Vietnamese.**

> Margin là sidebar trình duyệt cho developer, business analyst, designer và freelancer, những người biến tài liệu của khách thành việc cần làm.
>
> Mở Margin trên một brief, ticket, spec hay website của khách, rồi bấm một nút. Margin có 18 tác vụ chia 5 bộ theo ngành: Đọc hiểu, Lập trình, Phân tích, Thiết kế và Freelance. Bấm một bộ để các tác vụ bung ra, rồi ghim những tác vụ hay dùng lên đầu.
>
> - Yêu cầu biến brief thành danh sách developer ước lượng được, kèm độ ưu tiên, câu hỏi mở và câu trích nguồn cho từng yêu cầu.
> - Tóm tắt nêu ý chính trước, gom các ý theo chủ đề và giữ nguyên số liệu, kèm mốc thời gian cho video.
> - Các tác vụ khác viết theo cùng một cách: kết luận trước, chi tiết giữ nguyên từ nguồn.
> - Design đọc style của website và viết DESIGN.md gồm bảng màu, thang chữ, bo góc và khoảng cách.
>
> Hỏi tiếp trong chat, đính kèm file, thêm tab khác bằng @ và tự viết skill riêng.
>
> Margin không có server và không cần tài khoản. Dùng key Gemini miễn phí, AI chạy trên máy của Chrome, API key của provider bạn chọn, hoặc gói AI bạn đang trả phí qua coding agent trên máy Mac.
>
> Margin không xin quyền site nào lúc cài. Nó đọc trang bạn mở nó lên, và hỏi trước khi đọc bất cứ trang nào khác.
>
> Mã nguồn mở theo Apache License 2.0.

**Screenshots** (1280×800, English in `docs/store/en/`, Vietnamese in `docs/store/vi/`). Each one tapes a real page with Margin's answer onto dot-grid paper under a headline, and two handwritten purple notes in the right margin point at lines of the answer. Each set uses sites people in that region know.

| File | English set | Vietnamese set | Margin's answer |
|---|---|---|---|
| `1-youtube.png` | An iPhone 17 review by Marques Brownlee | The same video | A summary that answers a buying question |
| `2-shopping.png` | Amazon earbud results, two picked | Shopee earbud results, two picked | A comparison within a budget |
| `3-meeting.png` | W3C AIVS meeting minutes | The same minutes | Decisions, owners and due dates |
| `4-reply.png` | A W3C scheduling poll email | The same email | A short reply draft |
| `5-github.png` | A VS Code pull request | The same pull request | A review |

The 2026-12-17 set shows the same ChatGPT conversations as the landing page demos. Each still reopens a saved conversation from the history list in the recording browser and frames it with the page beside the side panel, so no new request ran. The script that does this lives with the recordings outside the repository; it writes the same `.png` and `.json` pair as a capture, and `--frame-only` frames them. The shopping answer covers price, rating and sales only, never shipping.

Run `npm run store:shots` to retake them all, or narrow it, as in `npm run store:shots -- 5-github vi`. Each capture runs at 960x612 and three device pixels per CSS pixel, and also records the answer arriving and the scroll back to the question as `tests/e2e/out/store-raw/<lang>/<name>.mp4`, with the panel and note positions measured into `<name>.json`. The pages, headlines and margin notes live in `tests/e2e/store-shots/shots.mjs`; each note's `at` is a CSS selector inside the answer, and a note whose line sits below the visible thread is left out. Each shot sends a real request to Claude through Claude Code, so it must be signed in, and each answer differs from the last. Chrome opens a visible window, because Amazon refuses headless browsers. Shopee and Amazon may still show a bot check to a fresh profile; never pass one for the run, and retake that shot from a browser where the user already passed it. To change only the headlines or notes, run `npm run store:shots -- --frame-only`, which reuses the captures in `tests/e2e/out/store-raw/`. Read every answer before uploading, because the shopping and article ones name real products, prices and people.

**Promo tiles.** The small tile (440x280, `docs/store/promo-small.png`) comes from `tests/e2e/store-shots/tile.html`, and the marquee (1400x560, `docs/store/promo-marquee.png`) from `marquee.html`, which shows the right side of the English GitHub capture `tests/e2e/out/store-raw/en/5-github.png`. Run `node tests/e2e/store-tile.mjs` to render both again, after a capture exists. All three templates share `tests/e2e/store-shots/paper.css` and the fonts in `tests/e2e/store-shots/fonts/` (Bricolage Grotesque and Patrick Hand, SIL Open Font License, with the Vietnamese subset).

**Promo video.** `tests/e2e/store-video/` is a HyperFrames project (`SPEC.md` holds the shot list): three giant lines (review a diff, read a video, pick a product) each land on the real recording, the camera frames the panel at one source pixel per screen pixel while the answer arrives and the thread scrolls back up, and a margin note points at the answer; then the claim and the end card. `node build.mjs en` (or `vi`) copies the recordings from `tests/e2e/out/store-raw/`, squeezes a slow answer's arrival to 3.3 s, and writes `index.html` and `film-data.js` for that language, so run `npm run store:shots` first. The music is not committed: sign in with `npx hyperframes auth login`, then run `node <media-use skill>/audio/scripts/audio.mjs --request audio_request.json --out audio_meta.json --only bgm` from that folder to fetch it into `assets/bgm/track.mp3` (the film starts at 16.015 s of the track). Render with `npx hyperframes render --quality delivery --resolution landscape-1440p -o ../out/promo-video-en.mp4` after `node build.mjs en`, and the same for `vi`. The store takes only a YouTube link, so upload the file to YouTube as public or unlisted and paste its URL, and put the credits from `assets/sfx/CREDITS.md` in the YouTube description, because three of the sounds are CC BY.

**Homepage URL.** https://hieuthahn.github.io/margin/ (the landing page; the source stays at https://github.com/hieuthahn/margin)

**Support URL.** https://github.com/hieuthahn/margin/issues

## Privacy practices

**Single purpose.** Margin reads the page you open it on and answers questions about it with the AI provider you choose.

**Permission justifications.**

| Permission | Justification |
| --- | --- |
| `activeTab` | Reads the page the user opened Margin on with the toolbar icon or the shortcut. |
| `scripting` | Extracts the page text, styles, and selection from that page, and shows the sidebar overlay on it. |
| `sidePanel` | Shows Margin in the browser's side panel in Sidebar mode and on pages that cannot host the overlay. |
| `storage` | Keeps settings, skills, API keys, and chat history on the device. |
| `unlimitedStorage` | Chat history keeps image thumbnails and extracted document text, which can pass the default quota. |
| `favicon` | Reads cached tab icons from the browser's local `/_favicon/` endpoint for the page chip and `@` tab list without contacting the site. |
| Optional host access | Reads another site, calls an AI provider's API, calls the URL of a webhook tool the user added, or connects to an MCP server the user added, only after the user allows that site or turns on Read every site. |
| Optional `nativeMessaging` | Talks to the optional native host that runs Codex and Claude Code, after the user allows it. |
| Optional `identity` | Opens the sign-in page of an MCP server that uses OAuth when the user presses Check tools, and receives the code it sends back. |
| Optional `tabGroups` | Lists the user's tab groups so they can add a whole group to the chat with @, asked together with Read every site. |

**Remote code.** No. Every script ships inside the package.

**Data usage.** Margin handles website content and the user's messages and files, and sends them only to the AI provider the user picks, to answer the user's request, to the URL of a webhook tool the user added, each time the user approves the exact request, and to an MCP server the user added and whose tools the user approved. When the user dictates with the microphone, the browser sends that audio to its own speech recognition service. The developer collects, stores, and receives none of it. Check these certifications:

- Margin does not sell or transfer user data to third parties, apart from the AI provider the user chose for the request, the webhook URLs and MCP servers the user added and approved, and the browser's speech recognition service when the user dictates with the microphone.
- Margin does not use or transfer user data for purposes unrelated to its single purpose.
- Margin does not use or transfer user data to determine creditworthiness or for lending.

**Privacy policy URL.** https://gist.github.com/hieuthahn/a7b295c94ca8f203d561ac92d99acf3b holds `PRIVACY.md` and `PRIVACY.vi.md`. The listing kept this URL after the repository went public. Update the gist whenever either file changes, keeping its links to the other language as `#file-privacy-md` and `#file-privacy-vi-md`.
