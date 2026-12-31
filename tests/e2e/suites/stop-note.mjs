import { ok, setup } from '../harness.mjs';

const { context, panel, server, chats } = await setup({ model: 'slow' });
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.evaluate(() => {
  let step = null;
  let gate = null;
  window.holdAt = (name) => {
    step = name;
    window.isHeld = false;
    gate = new Promise((resolve) => { window.release = resolve; });
  };
  const pass = async (name) => {
    if (step === name) {
      step = null;
      window.isHeld = true;
      await gate;
    }
  };
  const { local } = chrome.storage;
  const get = local.get.bind(local);
  const set = local.set.bind(local);
  local.get = async (keys) => {
    if (keys === 'feedbackLessons') {
      await pass('settings');
    }

    return get(keys);
  };
  local.set = async (values) => {
    if ('conversations' in values) {
      await pass('save');
    }

    return set(values);
  };
});

/**
 * Send a message, stop it while the panel is held at one step, and tell what the chat shows.
 * @param {string} text
 * @param {'settings' | 'save'} step
 * @returns {Promise<{ notes: number, last: string, busy: boolean, asked: number }>}
 */
async function stopAt (text, step) {
  await panel.click('#new-chat');
  await panel.evaluate((name) => window.holdAt(name), step);
  const before = chats().length;
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Escape');
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => window.isHeld, null, { timeout: 15000 });
  await panel.click('#send');
  await panel.evaluate(() => window.release());
  await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
  await panel.waitForTimeout(300);
  const shown = await panel.evaluate(() => {
    const messages = [...document.querySelectorAll('#thread .message')].map((message) => message.textContent);

    return { notes: messages.filter((message) => message === 'Đã dừng.').length, last: messages.at(-1) ?? '', busy: document.body.classList.contains('busy') };
  });

  return { ...shown, asked: chats().length - before };
}
const isStopped = (end) => end.notes === 1 && end.last === 'Đã dừng.' && !end.busy && end.asked === 0;

let end = await stopAt('/summary', 'settings');
ok('a skill stopped while the settings are read says so', isStopped(end), JSON.stringify(end));
end = await stopAt('Câu hỏi', 'settings');
ok('so does a question', isStopped(end), JSON.stringify(end));
end = await stopAt('Câu hỏi', 'save');
ok('a question stopped while it is saved says so', isStopped(end), JSON.stringify(end));

await context.close();
server.close();
