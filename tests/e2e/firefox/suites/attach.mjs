import { fileURLToPath } from 'node:url';
import { log, ok, setup } from '../harness.mjs';

const notes = fileURLToPath(new URL('../../fixtures/notes.md', import.meta.url));
const lastChat = () => JSON.stringify(log.filter((entry) => entry.url.endsWith('/chat/completions')).at(-1)?.json ?? {});
const h = await setup();
try {
  const panel = await h.openOverlay();
  await panel.setFiles('#attach-input', [notes]);
  const chips = await panel.waitFor(() => {
    const ready = [...document.querySelectorAll('#context-chips .context-chip')].filter((chip) => !chip.classList.contains('is-loading'));

    const names = ready.map((chip) => chip.textContent.trim());

    return names.some((name) => name.includes('notes.md')) ? names : null;
  });
  ok('a file picked in the overlay becomes a chip', chips.some((text) => text.includes('notes.md')), JSON.stringify(chips));
  await panel.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['DROP-DELTA dữ liệu kéo vào'], 'dropped.txt', { type: 'text/plain' }));
    const composer = document.getElementById('composer');
    composer.dispatchEvent(new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    composer.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  const both = await panel.waitFor(() => {
    const names = [...document.querySelectorAll('#context-chips .context-chip:not(.is-loading)')].map((chip) => chip.textContent.trim());

    return names.some((name) => name.includes('dropped.txt')) ? names : null;
  });
  ok('a file dropped on the composer becomes a chip beside the picked one', both.some((name) => name.includes('dropped.txt')) && both.some((name) => name.includes('notes.md')), JSON.stringify(both));
  await panel.click('#prompt');
  await panel.type('Đọc file');
  await panel.press('Enter');
  await panel.waitFor(() => Boolean(document.querySelector('.message.assistant .reply-actions')), [], 20000);
  const sent = lastChat();
  ok('both files reach the model', sent.includes('MD-GAMMA') && sent.includes('DROP-DELTA'), sent.slice(0, 200));
} finally {
  await h.close();
}
