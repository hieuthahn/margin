# Chính sách quyền riêng tư của Margin

Cập nhật ngày 13 tháng 12 năm 2026. [English](PRIVACY.md)

Margin không có server và không cần tài khoản. Nhóm tác giả không thu thập gì cả, kể cả số liệu phân tích, báo cáo lỗi hay số lần dùng. Margin chỉ gửi những gì bạn chia sẻ tới provider AI bạn chọn.

## Dữ liệu nằm lại trên máy bạn

Margin lưu những thứ sau trong bộ nhớ cục bộ của extension:

- cài đặt, skill và định nghĩa công cụ trình duyệt,
- API key, lưu tách khỏi cài đặt khác để file xuất và log không bao giờ chứa key,
- lịch sử chat, tối đa 300 cuộc gần nhất, kèm ảnh thu nhỏ và phần chữ trích từ tài liệu.

Xóa một cuộc chat trong danh sách lịch sử, hoặc gỡ extension để xóa toàn bộ dữ liệu nó đã lưu.

Khi bạn dùng ChatGPT hoặc Claude qua native host, Margin giữ một thư mục làm việc ở `~/Library/Application Support/Margin/sessions`. Codex và Claude Code cũng lưu file phiên riêng theo quy định của từng công cụ.

Khi thiết lập, Margin có thể đối chiếu địa chỉ trang đang mở với danh sách dịch vụ ngay trên máy. Margin không đọc cookie đăng nhập hay gửi địa chỉ đó để xác minh gói. Cầu nối có thể kiểm tra máy đã cài Antigravity chưa mà không chạy ứng dụng. Margin liên hệ dịch vụ API đã chọn để kiểm tra mã, tải danh sách model và hiển thị số dư. Việc kiểm tra model Gemini gửi tin nhắn ngắn và có thể tính vào hạn mức.

## Dữ liệu rời khỏi máy bạn

Khi bạn kết nối Google Antigravity hoặc cập nhật hạn mức, ứng dụng `agy` trên máy sẽ liên hệ với Google. Khi bạn bấm chạy, Margin chỉ chuyển nội dung bạn nhập trong ô yêu cầu cho `agy`. Margin không đính kèm trang, tệp hoặc lịch sử chat. Khi bạn đóng hộp thoại, Margin bỏ yêu cầu và câu trả lời. CLI có thể lưu phiên riêng và chạy các lệnh tự động hoặc tiện ích bạn đã cấu hình. [Điều khoản Antigravity của Google](https://antigravity.google/terms/) áp dụng cho các lượt dùng này.

Khi bạn hỏi, Margin gửi cho provider AI những gì câu hỏi đó cần:

- tin nhắn của bạn và các tin trước đó trong cuộc chat,
- chữ của trang đang mở, cùng ảnh chụp màn hình và style tính toán của trang cho skill cần chúng, như `/design`,
- đoạn chữ bạn bôi đen, tab bạn thêm bằng `@` và file bạn đính kèm.

Margin gửi tới provider đầu tiên trong danh sách. Khi provider đó lỗi, Margin thử provider kế tiếp đang bật, nên cùng nội dung có thể tới provider thứ hai. Hãy tắt provider nào bạn không muốn nhận dữ liệu.

Khi bạn bật công cụ trình duyệt, Codex, Claude hoặc provider API bạn chọn có thể đọc các tab đang mở qua MCP server của công cụ đó và gửi nội dung đọc được tới provider đó. Chúng chỉ thao tác trên trang khi bạn bật **Cho phép AI thao tác trang**.

Mỗi provider xử lý dữ liệu theo điều khoản riêng. Gói Gemini miễn phí cho phép Google dùng nội dung bạn gửi để cải thiện sản phẩm, và người đánh giá của Google có thể đọc nó. ChatGPT và Claude qua native host gửi dữ liệu tới OpenAI và Anthropic bằng tài khoản bạn đã đăng nhập. Gemini Nano chạy trên máy của Chrome và các provider cục bộ như Ollama, LM Studio giữ mọi thứ trên máy bạn.

Margin chỉ liên lạc với các bên dưới đây, và chỉ khi bạn thao tác:

- dịch vụ nhận giọng nói của trình duyệt, khi bạn đọc bằng micro,
- GitHub, khi bạn nhập skill từ link GitHub,
- URL của tool webhook bạn đã thêm, mỗi lần bạn bấm **Cho phép** trên thẻ hiện đúng yêu cầu sẽ gửi.
- MCP server bạn đã thêm, khi bạn bấm **Kiểm tra tool**, và ở mỗi lượt chat với provider API khi server đang bật. Margin gửi cho server tham số của các lần model gọi tool. Tool chỉ đọc bạn đã duyệt chạy không cần hỏi, còn tool thao tác chờ bạn bấm **Cho phép**.

Icon của tab trong thẻ trang và danh sách `@` lấy từ bộ nhớ đệm `/_favicon/` cục bộ của trình duyệt, không gọi tới server của từng site.

Khi bạn bật tool của trang, provider API bạn chọn có thể xin chạy một tool mà trang đang mở đã khai báo qua WebMCP. Margin chỉ chạy tool đó trong trang sau khi bạn bấm **Cho phép**, rồi gửi kết quả của trang cho provider đó.

## Quyền truy cập

| Quyền | Khóa trong manifest | Margin dùng để làm gì |
| --- | --- | --- |
| Đọc trang hiện tại | `activeTab`, `scripting` | Đọc trang bạn mở Margin. |
| Quyền site (tùy chọn) | `http://*/*`, `https://*/*` | Chỉ đọc site khác hoặc gọi API của provider sau khi bạn cho phép site đó, hoặc sau khi bạn bật Cho phép đọc mọi trang. |
| Nhóm tab (tùy chọn) | `tabGroups` | Liệt kê nhóm tab cho `@`, được hỏi cùng lúc với Cho phép đọc mọi trang. Margin chỉ thấy địa chỉ và tiêu đề của tab trên các site bạn đã cho phép. |
| Native messaging (tùy chọn) | `nativeMessaging` | Giao tiếp với native host chạy Codex, Claude Code, Antigravity và công cụ trình duyệt của bạn, chỉ sau khi bạn cho phép. |
| Cửa sổ đăng nhập (tùy chọn trên Chrome) | `identity` | Mở OpenRouter khi bạn chọn đăng nhập. Margin lưu mã API nhận được trên máy. Mở trang đăng nhập của MCP server dùng OAuth khi bạn bấm **Kiểm tra tool**. Firefox cấp quyền này ngay lúc cài, vì Firefox không cho xin nó như quyền tùy chọn. Margin giữ token trên máy bạn, tách khỏi danh sách server, và chỉ gửi token cho đúng server đó. |
| Lưu trữ và side panel | `storage`, `unlimitedStorage`, `sidePanel` (chỉ Chrome) | Lưu dữ liệu nêu trên và hiện sidebar. Firefox hiện sidebar bằng thanh bên của chính nó, không cần quyền này. |
| Icon tab đã lưu đệm | `favicon` | Đọc icon của tab từ bộ nhớ đệm `/_favicon/` cục bộ của trình duyệt cho thẻ trang và danh sách `@`, không gọi tới site. |

## Trẻ em

Margin là công cụ làm việc, không hướng tới trẻ em.

## Thay đổi

Mọi thay đổi chính sách sẽ được ghi vào file này kèm ngày mới.
