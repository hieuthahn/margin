import { readFileSync } from 'node:fs';
import { fixturesDir } from './paths.mjs';

/**
 * Serve the article, feed and comment fixture pages the extraction suites read.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @returns {boolean}
 */
export function servePageFixture (req, res) {
  if (req.url.startsWith('/scroll-comments')) { const paragraphs = Array.from({ length: 30 }, (_, i) => `<p>Đoạn đề xuất số ${i}: thay đổi bước duyệt chi để rút ngắn thời gian chờ của phòng ban.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/scroll-comments.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return true; }
  if (req.url.startsWith('/truncated')) { const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>Mục hướng dẫn số ${i}: nhân viên cần cập nhật lịch trực trên hệ thống nội bộ trước kỳ nghỉ.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/truncated.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return true; }
  if (req.url.startsWith('/md-article')) { const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>Đoạn giới thiệu số ${i}: công cụ này giúp nhóm đọc trang và gửi nội dung cho mô hình ngôn ngữ.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/md-article.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return true; }
  if (req.url.startsWith('/md-feed')) { const cards = Array.from({ length: 30 }, (_, i) => `<div class="card"><h3><a href="/tin/${i}">FEED-ITEM-${i}: tiêu đề tin số ${i} về giao thông và đô thị</a></h3><a href="/tin/${i}">Đọc tiếp</a></div>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/md-feed.html`, 'utf8').replace('__CARDS__', cards)); return true; }
  if (req.url.startsWith('/md-empty')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/md-empty.html`, 'utf8')); return true; }
  if (req.url.startsWith('/fullpage')) { const paragraphs = Array.from({ length: 8 }, (_, i) => `<p>Mô tả yêu cầu số ${i}: người dùng cần xuất báo cáo theo tháng và lọc theo phòng ban.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/fullpage.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs).replaceAll('__PORT__', String(req.socket.localPort))); return true; }
  if (req.url.startsWith('/comments-frame')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/comments-frame.html`, 'utf8')); return true; }
  if (req.url.startsWith('/tiny.gif')) { res.writeHead(200, { 'Content-Type': 'image/gif' }); res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')); return true; }
  if (req.url.startsWith('/shadow-page')) { const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>Đoạn mô tả số ${i}: phương thức này kiểm tra phần tử có thể hiển thị với người dùng hay không.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/shadow-page.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return true; }
  if (req.url.startsWith('/virtual-')) { const name = ['virtual-endless', 'virtual-debounce'].find((page) => req.url.startsWith(`/${page}`)) ?? 'virtual-lists'; const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>Đoạn giới thiệu số ${i}: trang này theo dõi đơn hàng và sự kiện của cửa hàng trong tuần.</p>`).join(''); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(readFileSync(`${fixturesDir}/${name}.html`, 'utf8').replace('__PARAGRAPHS__', paragraphs)); return true; }

  return false;
}
