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

**Description, English.**

> Margin is a browser sidebar for developers, business analysts, designers, and freelancers who turn client material into work.
>
> Open it on a brief, a ticket, a spec, or a client's website, and press one button:
>
> - Requirements turns a brief into a list a developer can estimate from, with priorities, open questions, and a quoted source line for each requirement.
> - Summary condenses an article, a doc, or a video transcript into a TL;DR and one key point per section.
> - Design reads a website's styles and writes a DESIGN.md with its palette, type scale, radius, and spacing.
> - Tasks breaks an issue, a pull request, or a spec into sized tasks, with the tests that prove the work.
>
> Ask follow-up questions, attach files, add other tabs with @, and write your own skills.
>
> Margin has no server and no account. Use a free Gemini key, Chrome's on-device AI, your own API key for Claude, OpenAI, DeepSeek, Groq, OpenRouter and others, or your ChatGPT and Claude subscriptions through Codex and Claude Code on your Mac.
>
> Margin asks for no site access at install. It reads the page you open it on, and asks before it reads anything else.
>
> Open source under the Apache License 2.0.

**Description, Vietnamese.**

> Margin là sidebar trình duyệt cho developer, business analyst, designer và freelancer, những người biến tài liệu của khách thành việc cần làm.
>
> Mở Margin trên một brief, ticket, spec hay website của khách, rồi bấm một nút:
>
> - Yêu cầu biến brief thành danh sách developer ước lượng được, kèm độ ưu tiên, câu hỏi mở và câu trích nguồn cho từng yêu cầu.
> - Tóm tắt rút gọn bài viết, tài liệu hay transcript video thành TL;DR và một ý chính cho mỗi phần.
> - Design đọc style của website và viết DESIGN.md gồm bảng màu, thang chữ, bo góc và khoảng cách.
> - Chia việc tách issue, pull request hay spec thành các task có ước lượng, kèm phần kiểm thử chứng minh việc đã xong.
>
> Hỏi tiếp trong chat, đính kèm file, thêm tab khác bằng @ và tự viết skill riêng.
>
> Margin không có server và không cần tài khoản. Dùng key Gemini miễn phí, AI chạy trên máy của Chrome, API key của bạn cho Claude, OpenAI, DeepSeek, Groq, OpenRouter và nhiều provider khác, hoặc gói ChatGPT và Claude qua Codex và Claude Code trên máy Mac.
>
> Margin không xin quyền site nào lúc cài. Nó đọc trang bạn mở nó lên, và hỏi trước khi đọc bất cứ trang nào khác.
>
> Mã nguồn mở theo Apache License 2.0.

**Screenshots** (1280×800, in `docs/store/`).

1. `1-requirements.png`, a client brief with the requirements table in the sidebar.
2. `2-summary.png`, an article with its key points and takeaways.
3. `3-design.png`, a website with its palette tokens.
4. `4-setup.png`, the setup screen with the free Gemini door.

Run `npm run store:shots` to retake them, or name one, as in `npm run store:shots -- 2-summary`. The pages are synthetic and live in `tests/e2e/store-pages/`. The first three send real requests to Claude through Claude Code, so it must be signed in, and each answer differs from the last.

## Privacy practices

**Single purpose.** Margin reads the page you open it on and answers questions about it with the AI provider you choose.

**Permission justifications.**

| Permission | Justification |
| --- | --- |
| `activeTab` | Reads the page the user opened Margin on with the toolbar icon or the shortcut. |
| `scripting` | Extracts the page text, styles, and selection from that page, and shows the sidebar overlay on it. |
| `sidePanel` | Shows Margin in the browser's side panel on pages that cannot host the overlay. |
| `storage` | Keeps settings, skills, API keys, and chat history on the device. |
| `unlimitedStorage` | Chat history keeps image thumbnails and extracted document text, which can pass the default quota. |
| Optional host access | Reads another site, calls an AI provider's API, calls the URL of a webhook tool the user added, or connects to an MCP server the user added, only after the user allows that site or turns on Read every site. |
| Optional `nativeMessaging` | Talks to the optional native host that runs Codex and Claude Code, after the user allows it. |
| Optional `identity` | Opens the sign-in page of an MCP server that uses OAuth when the user presses Check tools, and receives the code it sends back. |
| Optional `tabGroups` | Lists the user's tab groups so they can add a whole group to the chat with @, asked together with Read every site. |

**Remote code.** No. Every script ships inside the package.

**Data usage.** Margin handles website content and the user's messages and files, and sends them only to the AI provider the user picks, to answer the user's request, to the URL of a webhook tool the user added, each time the user approves the exact request, and to an MCP server the user added and whose tools the user approved. The developer collects, stores, and receives none of it. Check these certifications:

- Margin does not sell or transfer user data to third parties, apart from the AI provider the user chose for the request and the webhook URLs and MCP servers the user added and approved.
- Margin does not use or transfer user data for purposes unrelated to its single purpose.
- Margin does not use or transfer user data to determine creditworthiness or for lending.

**Privacy policy URL.** https://gist.github.com/hieuthahn/a7b295c94ca8f203d561ac92d99acf3b holds `PRIVACY.md` and `PRIVACY.vi.md`, because the repository is private. Update the gist whenever either file changes, keeping its links to the other language as `#file-privacy-md` and `#file-privacy-vi-md`.
