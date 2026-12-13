import { t } from '../i18n.js';
import { providerFetch, responseError } from '../providers-http.js';

const plans = new Map([
  ['https://openrouter.ai/api/v1', {
    preset: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    path: 'key',
    allowed: (body) => Number.isFinite(body?.data?.usage),
    chat: (model) => Boolean(model?.id),
  }],
  ['https://api.poe.com/v1', {
    preset: 'poe',
    baseUrl: 'https://api.poe.com',
    path: 'usage/current_balance',
    allowed: (body) => Number.isSafeInteger(body?.current_point_balance),
    chat: (model) => model?.supported_endpoints?.includes('/v1/chat/completions')
      && model.architecture?.input_modalities?.includes('text')
      && model.architecture?.output_modalities?.includes('text'),
  }],
  ['https://api.venice.ai/api/v1', {
    preset: 'venice',
    baseUrl: 'https://api.venice.ai/api/v1',
    path: 'api_keys/rate_limits',
    allowed: (body) => body?.data?.accessPermitted === true,
    chat: (model) => model?.type === 'text' && !model.model_spec?.offline,
  }],
]);

export function planFor (baseUrl) {
  return URL.canParse(baseUrl) ? plans.get(new URL(baseUrl).href.replace(/\/+$/, '')) : undefined;
}

export async function readPlan (plan, apiKey, signal) {
  if (!apiKey) throw Error(t('onboard.needKey'));
  const response = await providerFetch(plan.baseUrl, plan.path, { apiKey, signal: signal ?? AbortSignal.timeout(10000), cache: 'no-store' });
  if (!response.ok) {
    throw await responseError(response, plan.baseUrl);
  }
  const body = await response.json();
  if (!plan.allowed(body)) {
    throw new Error(t('plan.denied'));
  }

  return body;
}
