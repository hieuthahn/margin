import { t } from '../i18n.js';
import { queryPageTab } from '../source-tab.js';
import { element } from './elements.js';

const sites = new Map([
  ['https://gemini.google.com', 'gemini'],
  ['https://aistudio.google.com', 'gemini'],
  ['https://one.google.com', 'gemini'],
  ['https://poe.com', 'poe'],
  ['https://venice.ai', 'venice'],
  ['https://openrouter.ai', 'openrouter'],
  ['https://chatgpt.com', 'ChatGPT'],
  ['https://claude.ai', 'Claude'],
]);

export async function suggestFromTab (card, picker, presets, input) {
  const tab = await queryPageTab().catch(() => undefined);
  if (!tab?.url || !URL.canParse(tab.url) || input.value || !card.isConnected) return;
  const site = sites.get(new URL(tab.url).origin);
  if (!site || picker.value !== 'gemini') return;
  if (site === 'gemini') {
    card.querySelector('.plan-info').open = true;
    return;
  }
  const preset = presets.find((item) => item.preset === site);
  const local = card.parentElement.querySelector('.onboard-advanced');
  if (!preset && !local) return;
  const button = element('button', 'onboard-secondary plan-suggestion', t(preset ? 'plan.suggest' : 'plan.local', { name: preset?.label ?? site }));
  button.type = 'button';
  button.addEventListener('click', () => {
    button.remove();
    if (preset) {
      picker.value = site;
      picker.dispatchEvent(new CustomEvent('pick', { detail: site }));
      picker.querySelector('button').focus();
    } else {
      local.open = true;
      local.querySelector('summary').focus();
    }
  });
  input.addEventListener('input', () => button.remove(), { once: true });
  picker.addEventListener('pick', () => button.remove(), { once: true });
  card.prepend(button);
}
