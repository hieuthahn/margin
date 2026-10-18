# Kịch bản test người dùng

Buổi test trả lời một câu hỏi. Người mới có tự bắt đầu được một việc thật với Margin, không cần ai hướng dẫn, và có quay lại dùng tiếp không?

Mỗi buổi kéo dài 30 phút, một người một buổi, trên máy của chính họ. Người điều phối chỉ quan sát và ghi chép, không giải thích cách dùng.

## Chọn người

Mời 5 đến 8 người làm việc với khách hàng, chia đều:

| Nhóm | Số người | Tài liệu họ mang theo |
| --- | --- | --- |
| Developer | 2 | Một issue, ticket hoặc spec đang làm |
| Business analyst | 2 | Một brief, biên bản họp hoặc tài liệu yêu cầu |
| Designer | 2 | Website của khách hoặc một trang tham khảo |
| Freelancer | 1 đến 2 | Một brief khách vừa gửi |

Nhờ họ mang tài liệu thật của công việc đang làm. Tài liệu mẫu cho kết quả đẹp hơn nhưng không cho biết họ có cần Margin không.

## Chuẩn bị

1. Gửi trước file `margin-<version>.zip` và cách nạp extension unpacked, hoặc cài giúp họ ngay đầu buổi.
2. Không cấu hình gì sẵn. Màn chào và việc chọn AI là một phần của bài test.
3. Nếu họ có tài khoản ChatGPT hoặc Claude, để họ tự chọn. Nếu không, màn chào sẽ dẫn họ tới key Gemini miễn phí.
4. Chuẩn bị đồng hồ bấm giờ và bảng ghi ở cuối file này.

## Diễn biến 30 phút

**Phút 0 đến 2, mở đầu.** Nói đúng câu sau rồi im lặng: "Đây là một sidebar AI cho trình duyệt. Mình muốn xem bạn dùng nó thế nào, không có đúng sai. Bạn cứ nói to điều bạn đang nghĩ."

**Phút 2 đến 12, việc đầu tiên.** Giao nhiệm vụ: "Mở tài liệu bạn mang theo và dùng Margin để lấy ra những gì bạn cần từ nó." Bấm giờ từ lúc họ nhìn thấy Margin.

- Ghi lúc họ bấm vào hành động có ích đầu tiên. Đó là thời gian tới hành động đầu.
- Ghi mỗi lần họ hỏi "bấm vào đâu?" hoặc dừng quá 10 giây mà không làm gì.
- Không gợi ý. Nếu sau 5 phút họ vẫn kẹt, ghi "cần trợ giúp" rồi chỉ đúng một bước.

**Phút 12 đến 22, việc theo nghề.** Giao nhiệm vụ đúng với nhóm của họ:

| Nhóm | Nhiệm vụ |
| --- | --- |
| Developer | "Từ issue này, liệt kê việc cần làm và câu hỏi cần hỏi lại." |
| Business analyst | "Từ tài liệu này, lập danh sách yêu cầu để gửi cho dev ước lượng." |
| Designer | "Từ website này, rút ra bảng màu, font và khoảng cách." |
| Freelancer | "Từ brief này, liệt kê những gì cần hỏi khách trước khi báo giá." |

Sau khi có kết quả, hỏi: "Kết quả này bạn dùng được ngay, phải sửa, hay bỏ?"

**Phút 22 đến 26, tự do.** "Bạn còn muốn thử gì nữa không?" Ghi những gì họ tự tìm ra mà không ai chỉ.

**Phút 26 đến 30, phỏng vấn ngắn.** Hỏi đúng 5 câu, không dẫn dắt:

1. Việc vừa rồi bình thường bạn làm thế nào, mất bao lâu?
2. Chỗ nào làm bạn khựng lại hoặc khó chịu nhất?
3. Có thứ gì trên màn hình bạn thấy thừa hoặc không hiểu không?
4. Tuần tới, bạn sẽ dùng nó cho việc gì, nếu có?
5. Nếu Margin biến mất ngày mai, bạn thấy tiếc hay không quan tâm?

## Sáu chỉ số

| Chỉ số | Cách đo | Đạt khi |
| --- | --- | --- |
| Thời gian tới hành động đầu | Bấm giờ từ lúc thấy Margin tới cú bấm có ích đầu tiên | Dưới 60 giây, kể cả bước chọn AI thì dưới 3 phút |
| Hoàn thành việc đầu tiên | Họ có nhận được kết quả dùng được ngay hoặc sửa nhẹ không | Có |
| Cần trợ giúp | Số lần hỏi "bấm vào đâu" hoặc kẹt quá 10 giây | Tối đa 1 lần |
| Mức quá tải | Câu 3 phỏng vấn và những chỗ họ bỏ qua | Không nêu quá 1 thứ thừa |
| Tự khám phá | Số tính năng họ tự tìm ra ở phút 22 đến 26 | Ít nhất 1 |
| Quay lại | Hỏi lại sau 2 tuần, mục bên dưới | Còn dùng cho việc thật |

## Sau 2 tuần

Nhắn từng người: "Hai tuần qua bạn có mở Margin cho việc thật không? Việc gì?" Chỉ tính là còn dùng khi họ kể được một việc cụ thể.

Ngưỡng quyết định đã chốt từ trước:

- **Từ 3 trên 8 người trở lên còn dùng** thì giữ hướng hiện tại và bắt đầu nghĩ tới bộ skill theo ngành.
- **Dưới 3 trên 8** thì dừng thêm tính năng, xem lại nhóm người dùng và việc chính trước.

## Bảng ghi cho mỗi người

| Mục | Ghi chép |
| --- | --- |
| Tên, nhóm | |
| AI đã chọn | |
| Thời gian tới hành động đầu | |
| Hoàn thành việc đầu tiên | Có / Sửa nhẹ / Không |
| Số lần cần trợ giúp | |
| Chỗ khựng lại | |
| Thứ thừa họ nêu | |
| Tính năng tự tìm ra | |
| Kết quả việc theo nghề | Dùng ngay / Phải sửa / Bỏ |
| Câu 5: tiếc hay không | |
| Sau 2 tuần còn dùng | Có, việc gì / Không |
