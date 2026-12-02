export const VI_ERRORS = Object.freeze({
    'error.badKey': 'API key sai hoặc không thuộc dịch vụ này (HTTP 401).',
    'error.notFound': 'Không tìm thấy (HTTP 404). Kiểm tra base URL (thường kết thúc bằng /v1) và tên model.',
    'error.rateLimited': 'Đã hết hạn mức hoặc gửi quá nhanh (HTTP 429). Đợi một lát, hoặc chọn model hay dịch vụ khác.',
    'error.providerRemoved': 'Dịch vụ AI này đã bị xóa khỏi cài đặt.',
    'error.noProvider': 'Chưa bật dịch vụ AI nào có model cho tác vụ này. Mở Cài đặt để thêm hoặc bật một dịch vụ.',
    'error.noAnswer': 'Không dịch vụ AI nào trả lời.',
    'error.hostMissing': 'Chưa cài native host. Chạy bash native-host/install.sh trong thư mục extension rồi tải lại extension, hoặc thêm một dịch vụ AI qua API trong Cài đặt.',
    'claim.readOnly': 'Panel khác đang ghi cuộc trò chuyện này.',
    'claim.continue': 'Tiếp tục tại đây',
    'claim.waiting': 'Đang chờ panel kia xong…',
    'claim.conflict': 'Cuộc trò chuyện này đã đổi ở nơi khác nên bản ở đây chưa được lưu. Đang hiện bản đã lưu.',
    'error.providerBusy': 'Dịch vụ AI đang quá tải (HTTP {status}). Thử lại sau ít phút, hoặc chọn model khác.',
});
