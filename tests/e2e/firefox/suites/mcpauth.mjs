import { contextOf } from '../bidi.mjs';
import { oauthState } from '../../mock.mjs';
import { findFrame, ok, setup, sleep } from '../harness.mjs';

const h = await setup();
try {
  await h.bootFrame.evaluate(async () => {
    const { providers } = await browser.storage.local.get('providers');
    await browser.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: 'toolcall' })) });
  });
  const panel = await h.openOverlay();
  await panel.click('#open-options');
  const settingsContext = await (async () => {
    for (let tries = 0; tries < 60; tries += 1) {
      const found = await findFrame(h.send, panel.context, (url) => url.includes('/options.html'));
      if (found) {
        return found;
      }
      await sleep(100);
    }
    throw new Error('the settings frame never loaded');
  })();
  const settings = contextOf(h.send, settingsContext);
  await settings.waitFor(() => Boolean(document.getElementById('app-version')?.textContent));
  await settings.evaluate(() => {
    location.hash = 'tools';
  });
  await settings.waitFor(() => Boolean(document.querySelector('#add-mcp')));
  await settings.click('#add-mcp');
  await settings.waitFor(() => {
    const rows = document.querySelectorAll('#mcp-list .mcp');
    rows[rows.length - 1]?.setAttribute('data-test-row', 'new');

    return rows.length > 0;
  });
  const field = (name) => `[data-test-row=new] [data-mcp-field=${name}]`;
  await settings.click(field('name'));
  await settings.type('secure');
  await settings.click(field('url'));
  await settings.type(`${h.mockBase}/mcpauth`);
  await settings.click(field('readTools'));
  await settings.type('search');
  await settings.click('[data-test-row=new] [data-mcp-action=inspect]');
  const tools = await settings.waitFor(() => document.querySelectorAll('.mcp-tool').length || null, [], 30000).catch(() => 0);
  const hint = await settings.evaluate(() => document.querySelector('.mcp-review .hint')?.textContent ?? '');
  ok('checking the server signs in through Firefox\'s sign-in window and lists its tools', tools === 3, JSON.stringify({ tools, hint }));
  ok('one registration and one token, with the PKCE challenge verified', oauthState.registered === 1 && oauthState.issued === 1, JSON.stringify(oauthState));
  const stored = await h.bootFrame.evaluate(async () => Object.values((await browser.storage.local.get('mcpAuth')).mcpAuth ?? {})[0] ?? null);
  ok('the tokens are stored apart from the server list', stored?.tokens?.access_token === 'at-1', JSON.stringify(stored?.tokens ?? null));
  ok('the redirect address is Firefox\'s own, not Chrome\'s', JSON.stringify(stored?.client?.redirect_uris ?? []).includes('extensions.allizom.org'), JSON.stringify(stored?.client?.redirect_uris ?? null));

  await settings.click('.mcp-review [data-mcp-action=approve]');
  await settings.click('.save');
  await settings.waitFor(() => document.querySelector('.save').disabled);
  await panel.click('#settings-back');
  await sleep(300);
  await panel.click('#prompt');
  await panel.type('Tìm có đăng nhập');
  await panel.press('Enter');
  const reply = await panel.waitFor(() => (document.querySelector('.message.assistant .reply-actions') ? [...document.querySelectorAll('.message.assistant')].at(-1).textContent : null), [], 30000).catch((error) => error.message);
  ok('a chat turn calls the signed-in MCP server with its token', reply.includes('MCP42 search'), reply.slice(0, 200));
} finally {
  await h.close();
}
