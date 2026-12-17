import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

/** Serve the built site under the repository prefix with byte ranges for WebKit. */
export function serve() {
  return createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = new URL('../../site/dist/' + (path.slice(8) || 'index.html'), import.meta.url);
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!path.startsWith('/margin/') || !stat?.isFile()) return res.writeHead(404).end();
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(range?.[1] || 0);
    const end = Math.min(Number(range?.[2] || stat.size - 1), stat.size - 1);
    if (start > end) return res.writeHead(416).end();
    if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.writeHead(range ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': types[extname(path)] || types['.html'],
    });
    const stream = createReadStream(file, { start, end });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
}
