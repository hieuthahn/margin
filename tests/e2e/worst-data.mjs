import { DAY, HOUR, conv } from './history-seed.mjs';

const longUrl = 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit?usp=sharing&ouid=118273645501928374650&rtpof=true&sd=true#gid=1749382615';
const longCode = 'const reimbursementApprovalThresholdByDepartmentAndFiscalQuarter = await fetchApprovalPolicy({ organizationId: "northwind-industries-holdings", fiscalYear: 2027, includeArchivedDepartments: true });';
const reply = [
  'Tóm tắt quy trình phê duyệt ngân sách của Tổng công ty Cổ phần Đầu tư và Phát triển Công nghệ Northwind.',
  '',
  `Nguồn: ${longUrl}`,
  '',
  `Liên hệ: bartholomew.fitzgerald@northwind-industries-holdings.example.com, chức danh Donaudampfschifffahrtsgesellschaftskapitän.`,
  '',
  '```js',
  longCode,
  '```',
  '',
  '| Mã | Phòng ban | Ngưỡng phê duyệt | Người duyệt | Thời hạn | Ghi chú |',
  '| --- | --- | --- | --- | --- | --- |',
  '| NS-2027-0001 | Phòng Nghiên cứu và Phát triển Sản phẩm Số | 1.284.000.000 ₫ | Nguyễn Thị Phương Thảo | 14 ngày làm việc | Cần hai chữ ký |',
  '| NS-2027-0002 | 東京支社 営業企画部 | ¥12,840,000 | 田中 一郎 | 7日 | - |',
].join('\n');

/**
 * Build the worst realistic history: long Vietnamese, CJK, RTL and emoji titles, an unbreakable URL, an empty title.
 * @returns {Array<object>}
 */
export function worstHistory () {
  const now = Date.now();
  const titles = [
    'Hướng dẫn chi tiết về quy trình phê duyệt ngân sách năm 2027 cho các phòng ban thuộc Tổng công ty Cổ phần Đầu tư và Phát triển Công nghệ Northwind',
    longUrl,
    'X',
    '🚀👩🏽‍💻 Kế hoạch ra mắt Q3',
    '東京都千代田区丸の内二丁目七番二号の会議室予約システムに関する要件定義書（第三版・最終確認待ち）',
    'دليل المستخدم لنظام إدارة الموارد البشرية',
    '',
    'bartholomew.fitzgerald@northwind-industries-holdings.example.com',
  ];

  return titles.map((title, index) => conv({
    title,
    url: index === 1 ? longUrl : `https://intranet.northwind-industries-holdings.example.com/projects/budget-approval-2027/${index}`,
    at: now - index * (index < 4 ? HOUR : DAY * 3),
    pinned: index === 0 || index === 4,
    question: index === 0 ? `Tóm tắt trang này giúp tôi, đặc biệt là phần ${longUrl} và các ngưỡng phê duyệt theo từng phòng ban.` : `Câu hỏi ${index}`,
    extra: index === 0 ? [{ role: 'assistant', text: reply }] : [],
  }));
}

/**
 * Build a history of a realistic upper bound: the 300 chats the store keeps.
 * @returns {Array<object>}
 */
export function hugeHistory () {
  const now = Date.now();

  return Array.from({ length: 300 }, (_, index) => conv({ title: `Cuộc trò chuyện số ${index + 1} về báo cáo tài chính quý`, at: now - index * HOUR }));
}

/**
 * Build user skills with long Vietnamese, CJK and emoji labels and a long slash name.
 * @returns {Array<object>}
 */
export function worstSkills () {
  const labels = ['Tóm tắt yêu cầu khách hàng thành bảng ưu tiên MoSCoW chi tiết cho buổi họp', '要件を整理する 📋', 'A', 'Supercalifragilisticexpialidocious-requirements-extractor-v2'];

  return labels.map((label, index) => ({ id: `worst-${index}`, label, slash: index === 0 ? 'tom-tat-yeu-cau-khach-hang-thanh-bang-uu-tien-moscow' : `w${index}`, instruction: 'Do it.', needs: 'page', profile: 'chat', enabled: true, source: 'user' }));
}
