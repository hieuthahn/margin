import { setup, ok } from '../harness.mjs';
const { context, panel, server } = await setup({ model: 'forbidden' });
await panel.fill('#prompt', 'chào');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.error .error-text', { timeout: 15000 });
const text = await panel.$eval('.message.error .error-text', (e) => e.textContent);
ok('a local 403 names the origin setting to change', text.includes('HTTP 403') && text.includes('OLLAMA_ORIGINS=chrome-extension://*') && text.includes('Enable CORS'), text);
await context.close(); server.close();
