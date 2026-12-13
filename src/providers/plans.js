import { t } from '../i18n.js';
import { requestOrigins } from '../permissions.js';
import { declaresPermission } from '../platform.js';
import { planFor } from './plan-access.js';
import { PROVIDER_PRESETS } from './catalog.js';
import { authorizeOpenRouter } from './openrouter-auth.js';

const router = PROVIDER_PRESETS.find(({ preset }) => preset === 'openrouter');

export function creditsLink () {
  const link = document.createElement('a');
  link.className = 'plan-credits';
  link.href = 'https://aistudio.google.com/learn/claim-google-ai-plan-credits-in-ai-studio';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = t('plan.credits');

  return link;
}

export function canSignIn (provider) {
  return provider.preset === 'openrouter' && planFor(provider.baseUrl)?.preset === router.preset && declaresPermission('identity');
}

export async function signIn (current) {
  const optional = chrome.runtime.getManifest().optional_permissions ?? [];
  const access = await requestOrigins([router.baseUrl], optional.includes('identity') ? ['identity'] : []).catch(() => false);
  if (!access) throw Error(t('onboard.denied', { host: 'openrouter.ai' }));

  try {
    return await authorizeOpenRouter(current);
  } catch {
    throw Error(t('plan.failed'));
  }
}
