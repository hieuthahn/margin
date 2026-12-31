import { ok, reloadPanel, setup } from '../harness.mjs';

const { context, sw, panel, server, lastUser } = await setup();
await context.addInitScript(() => {
  const slow = location.pathname.endsWith('/panel.html') && localStorage.getItem('slow');
  if (!slow) {
    return;
  }
  let gate = null;
  window.hold = () => {
    window.isHeld = false;
    gate = new Promise((resolve) => { window.release = resolve; });
  };
  window.hold();
  const pass = async () => {
    window.isHeld = true;
    await gate;
  };
  const request = navigator.locks.request.bind(navigator.locks);
  navigator.locks.request = async (name, ...rest) => {
    if (slow === 'claim' && name.startsWith('margin:claim:')) {
      await pass();
    }

    return request(name, ...rest);
  };
  const fileRead = new Promise((resolve) => { window.finishFile = resolve; });
  for (const method of ['arrayBuffer', 'text']) {
    const read = Blob.prototype[method];
    Blob.prototype[method] = async function () {
      if (this instanceof File) {
        window.isFileHeld = true;
        await fileRead;
      }

      return read.call(this);
    };
  }
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    if (slow === 'read' && keys === 'conversations') {
      await pass();
    }

    return get(keys);
  };
});
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.fill('#prompt', Array.from({ length: 80 }, (_, i) => `Dòng ${i}`).join('\n'));
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.reply-copy');

/**
 * Reload the panel, act while it still reads or claims the last chat, and tell which view shows once the restore is over.
 * @param {() => Promise<void>} act
 * @param {'claim' | 'read'} [slow]
 * @returns {Promise<{ view: string, messages: number, back: boolean }>}
 */
async function duringRestore (act, slow = 'claim') {
  await panel.evaluate((step) => localStorage.setItem('slow', step), slow);
  await reloadPanel(sw, panel);
  await panel.waitForFunction(() => window.isHeld, null, { timeout: 10000 });
  await act();
  await panel.evaluate(() => window.release());
  await panel.waitForTimeout(500);

  return panel.evaluate(() => ({
    view: ['history', 'settings'].find((name) => !document.getElementById(`${name}-view`).hidden) ?? 'chat',
    messages: document.querySelectorAll('#thread .message.user').length,
    back: !document.getElementById('chat-back').hidden,
  }));
}
const openHistory = async () => {
  await panel.click('#toggle-history');
  await panel.waitForSelector('.history-title');
};

let end = await duringRestore(async () => {});
ok('a reload restores the last chat in the chat view', end.view === 'chat' && end.messages === 1, JSON.stringify(end));
end = await duringRestore(openHistory);
ok('history opened while the last chat is restored stays open', end.view === 'history', JSON.stringify(end));
await panel.click('#history-back');
await panel.waitForSelector('.message.assistant', { state: 'visible' });
const left = () => panel.evaluate(() => { const box = [...document.querySelectorAll('#chat-view, #chat-view *')].find((node) => node.scrollHeight > node.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(node).overflowY)); return box ? box.scrollHeight - box.clientHeight - box.scrollTop : null; });
await panel.waitForTimeout(300);
const fromBottom = await left();
ok('going back shows the end of that chat', fromBottom !== null && fromBottom < 40, String(fromBottom));
end = await duringRestore(() => panel.click('#open-options'));
ok('so do the settings', end.view === 'settings', JSON.stringify(end));
end = await duringRestore(async () => { await panel.click('#new-chat'); await openHistory(); });
ok('history opened after New chat stays open too', end.view === 'history', JSON.stringify(end));

await panel.click('.history-title');
await panel.waitForSelector('.message.user');
ok('a chat opened from that list shows', await panel.isVisible('#thread .message.user') && await panel.isVisible('#chat-back'));


await panel.evaluate(() => window.hold());
await panel.click('#new-chat');
await openHistory();
await panel.click('.history-title');
await panel.waitForFunction(() => window.isHeld, null, { timeout: 10000 });
await panel.click('#new-chat');
await panel.evaluate(() => window.release());
await panel.waitForTimeout(500);
ok('New chat pressed while a chat opens stays an empty chat without a back button', await panel.isHidden('#chat-back') && await panel.locator('#thread .message').count() === 0);

await openHistory();
await panel.click('.history-title');
await panel.waitForSelector('.message.user');
end = await duringRestore(() => panel.click('#new-chat'), 'read');
ok('New chat pressed while the last chat is read stays an empty chat', end.view === 'chat' && end.messages === 0, JSON.stringify(end));

await openHistory();
await panel.click('.history-title');
await panel.waitForSelector('.message.user');
end = await duringRestore(async () => { await panel.fill('#prompt', 'Câu gửi ngay'); await panel.press('#prompt', 'Enter'); await panel.waitForSelector('.message.user'); }, 'read');
await panel.waitForSelector('.message.assistant .reply-copy', { timeout: 10000 }).catch(() => {});
const shown = await panel.textContent('#thread');
ok('a question sent while the last chat is read keeps its own chat and gets its answer', shown.includes('Câu gửi ngay') && !shown.includes('Dòng 1') && await panel.locator('.message.assistant .reply-copy').count() === 1, shown.replace(/\s+/g, ' ').slice(-200));

const openLongChat = async () => {
  await openHistory();
  await panel.locator('.history-title').last().click();
  await panel.waitForFunction(() => document.querySelector('#thread .message.user')?.textContent.includes('Dòng 1'));
};
const askWithFile = async (text) => {
  await panel.setInputFiles('input[type=file]', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('FILE-TEXT') });
  await panel.waitForFunction(() => window.isFileHeld);
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => document.body.classList.contains('pending-submit'));
};
await openLongChat();
await duringRestore(() => askWithFile('Câu kèm tệp'), 'read');
await panel.evaluate(() => window.finishFile());
await panel.waitForSelector('.message.assistant .reply-copy', { timeout: 10000 }).catch(() => {});
const withFile = await panel.textContent('#thread');
ok('a question whose file is still read while the last chat is read is sent with the file, in its own chat', withFile.includes('Câu kèm tệp') && !withFile.includes('Dòng 1') && lastUser().includes('FILE-TEXT'), `${withFile.replace(/\s+/g, ' ').slice(-160)} | prompt ${await panel.textContent('#prompt')}`);

await openLongChat();
await duringRestore(async () => { await askWithFile('Câu bị dừng'); await panel.click('#send'); await panel.waitForFunction(() => !document.body.classList.contains('pending-submit')); }, 'read');
ok('a question stopped before that does not keep the last chat from coming back', (await panel.textContent('#thread')).includes('Dòng 1'));

const lastChatShows = () => panel.waitForFunction(() => document.querySelector('#thread .message.user')?.textContent.includes('Dòng 1'), null, { timeout: 5000 }).then(() => true, () => false);
await duringRestore(() => askWithFile('Câu dừng muộn'), 'read');
await panel.click('#send');
ok('a question stopped after the last chat was read lets that chat come back', await lastChatShows(), await panel.textContent('#prompt'));

await duringRestore(() => askWithFile('Câu rồi chat mới'), 'read');
await panel.click('#new-chat');
await panel.waitForTimeout(500);
ok('New chat pressed after that stays an empty chat', await panel.locator('#thread .message').count() === 0);

await panel.evaluate(() => localStorage.removeItem('slow'));
await context.close();
server.close();
