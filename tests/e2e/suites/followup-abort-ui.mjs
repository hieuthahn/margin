import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server } = await setup({ model: 'm-a' });

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-b',
  title: 'Unique Conv B Title',
  url: 'https://conv-b.example/doc',
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { role: 'user', text: 'Question in B', sentAt: now - 500 },
    { role: 'assistant', text: 'Reply in B' },
  ],
}]);

await panel.evaluate(() => {
  window.__failSiteAccess = false;
  window.__gateArmed = false;
  window.__releaseGather = null;
  const rawExec = chrome.scripting.executeScript.bind(chrome.scripting);
  chrome.scripting.executeScript = async (...args) => {
    const result = await rawExec(...args);
    if (window.__gateArmed) {
      window.__gateArmed = false;
      await new Promise((resolve) => { window.__releaseGather = resolve; });
      if (window.__failSiteAccess) {
        throw Object.assign(new Error('No site access'), { siteAccess: 'https://blocked.example/page' });
      }
    }
    return result;
  };
});

// 1. Page chip must not be overwritten after switching to Conv B while gatherMaterial is in flight
await panel.evaluate(() => { window.__gateArmed = true; window.__failSiteAccess = false; });
await panel.fill('#prompt', 'Ask in A');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => typeof window.__releaseGather === 'function', null, { timeout: 10000 });

await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-b"]');
await panel.click('.history-row[data-id="conv-b"] .history-item');
await panel.waitForFunction(() => document.getElementById('page-chip')?.textContent.includes('Unique Conv B Title'), null, { timeout: 10000 });

await panel.evaluate(() => { window.__releaseGather(); window.__releaseGather = null; });
await panel.waitForTimeout(300);

const chipText = await panel.textContent('#page-chip');
ok('aborted sendFollowUp does not overwrite switched conversation page chip', chipText.includes('Unique Conv B Title'), JSON.stringify(chipText));

// 2. Meta note from gatherMaterial error must not be appended into switched Conv B
await panel.click('#new-chat');
await panel.evaluate(() => { window.__gateArmed = true; window.__failSiteAccess = true; });
await panel.fill('#prompt', 'Ask in A that errors');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => typeof window.__releaseGather === 'function', null, { timeout: 10000 });

await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="conv-b"]');
await panel.click('.history-row[data-id="conv-b"] .history-item');
await panel.waitForSelector('.message.assistant');

await panel.evaluate(() => { window.__releaseGather(); window.__releaseGather = null; });
await panel.waitForTimeout(300);

const metaNotes = await panel.$$eval('.message.meta', (nodes) => nodes.map((n) => n.textContent.trim()));
ok('aborted sendFollowUp does not append meta notes into switched conversation', metaNotes.length === 0, JSON.stringify(metaNotes));

await context.close();
server.close();
