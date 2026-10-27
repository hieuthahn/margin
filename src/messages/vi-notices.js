export const VI_NOTICES = Object.freeze({
    'chat.toolLimit': 'Model đã gọi tool {n} vòng trong lượt này, nên Margin dừng gọi tool và yêu cầu model trả lời luôn.',
    'chat.toolAccess': 'Margin chưa có quyền gọi {host} cho tool {name}. Mở Cài đặt và lưu lại tool webhook để cấp quyền.',
    'chat.toolMissing': 'Không tìm thấy {name} trên máy này, nên lượt này không có công cụ đó. Nếu không dùng, hãy tắt nó trong Cài đặt.',
    'chat.toolDenied': 'Bạn chưa cho phép {name} chạy trên máy này, nên lượt này không có công cụ đó. Margin sẽ hỏi lại ở lượt sau.',
    'chat.accountSwitched': 'Tài khoản trước đã gần hết limit, nên Margin chuyển sang {name} và gửi lại đoạn chat cho tài khoản này.',
});
