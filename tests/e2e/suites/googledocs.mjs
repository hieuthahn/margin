import { setup, ok, panelUrl } from '../harness.mjs';

const editorPage = (title) => `<!doctype html><title>${title}</title><body><div class="kix-appview-editor"><canvas width="800" height="600"></canvas><p>CANVAS-CHROME: thanh công cụ của trình soạn thảo.</p></div></body>`;

/**
 * Open a Google editor address served by route stubs, send a prompt and return what was sent and which exports were fetched.
 * @param {string} address
 * @returns {Promise<{ sent: string, exports: Array<string> }>}
 */
async function ask (address) {
  const { context, sw, page, server, chats } = await setup();
  const exports = [];
  await context.route('https://docs.google.com/**', (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.includes('/export')) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: editorPage('Kế hoạch quý - Google Docs') });
    }
    exports.push(`${url.pathname}${url.search}`);
    if (url.pathname.includes('STALL')) {
      return;
    }
    if (url.pathname.includes('NOACCESS')) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Sign in</title><p>LOGIN-PAGE</p>' });
    }
    if (url.pathname.includes('/document/')) {
      return route.fulfill({ contentType: 'text/x-markdown; charset=utf-8', body: '﻿# Kế hoạch DOC-MD-ALPHA\n\n- Việc DOC-ITEM-ONE\n- Việc DOC-ITEM-TWO\n' });
    }
    if (url.pathname.includes('/spreadsheets/')) {
      return route.fulfill({ contentType: 'text/csv; charset=utf-8', body: `Mã,Trạng thái\nSHEET-ROW-${url.searchParams.get('gid')},Xong\n` });
    }

    return route.fulfill({ contentType: 'text/plain; charset=utf-8', body: 'SLIDE-TEXT-ALPHA: trang chiếu đầu tiên.' });
  });
  await page.goto(address);
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('.preset');
  const count = chats().length;
  await panel.fill('#prompt', 'Tóm tắt tài liệu');
  await panel.press('#prompt', 'Enter');
  for (let wait = 0; chats().length === count && wait < 200; wait++) await panel.waitForTimeout(100);
  const sent = chats().length > count ? JSON.stringify(chats().at(-1).json.messages) : '';
  await context.close();
  server.close();

  return { sent, exports };
}

const doc = await ask('https://docs.google.com/document/d/DOC123abc/edit?tab=t.0');
ok('a Google Doc arrives as its Markdown export', doc.sent.includes('# Kế hoạch DOC-MD-ALPHA') && doc.sent.includes('- Việc DOC-ITEM-TWO'), doc.sent.slice(-400));
ok('the doc is fetched once through the Markdown export', doc.exports.length === 1 && doc.exports[0] === '/document/d/DOC123abc/export?format=md', JSON.stringify(doc.exports));
ok('the editor chrome stays out when the export works', !doc.sent.includes('CANVAS-CHROME'));
ok('the export byte order mark is dropped', !doc.sent.includes('\\ufeff') && !doc.sent.includes('﻿'));

const sheet = await ask('https://docs.google.com/spreadsheets/u/1/d/SHEET42/edit#gid=777');
ok('a Google Sheet arrives as the CSV of the open tab', sheet.sent.includes('SHEET-ROW-777,Xong'), JSON.stringify(sheet.exports));
ok('the account in the address is kept for the export', sheet.exports[0]?.startsWith('/spreadsheets/u/1/d/SHEET42/export'));

const slides = await ask('https://docs.google.com/presentation/d/SLIDES9/edit#slide=id.p');
ok('Google Slides arrive as their text export', slides.sent.includes('SLIDE-TEXT-ALPHA'));

const denied = await ask('https://docs.google.com/document/d/NOACCESS/edit');
ok('an export that answers with a sign-in page falls back to reading the page', denied.sent.includes('CANVAS-CHROME') && !denied.sent.includes('LOGIN-PAGE'), denied.sent.slice(-300));

const stalled = await ask('https://docs.google.com/document/d/STALL/edit');
ok('an export that never answers falls back to reading the page', stalled.sent.includes('CANVAS-CHROME'), stalled.sent.slice(-200));
