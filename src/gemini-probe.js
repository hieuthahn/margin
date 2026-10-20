import { buildHeaders, endpoint } from './providers-http.js';
import { pickGeminiModel, stableGeminiFlash } from './providers.js';

const PROBE_MS = 8000;
const PROBED_FLASH = 3;

/**
 * Tell whether a model starts answering a one-word prompt within the probe budget.
 * @param {{ baseUrl: string, apiKey: string, model: string, budgetMs: number }} params
 * @returns {Promise<boolean>}
 */
async function answersInTime ({ baseUrl, apiKey, model, budgetMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budgetMs);
  try {
    const response = await fetch(endpoint(baseUrl, 'chat/completions'), {
      method: 'POST',
      headers: buildHeaders(apiKey),
      signal: controller.signal,
      body: JSON.stringify({ model, stream: true, max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] }),
    });

    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Pick the newest Gemini Flash that answers within the budget, since Google queues its newest models for minutes at busy times.
 * @param {{ baseUrl: string, apiKey: string, models: Array<string>, budgetMs?: number }} params
 * @returns {Promise<{ model: string, probed: boolean }>} probed is false when no candidate answered in time
 */
export async function pickFastGeminiModel ({ baseUrl, apiKey, models, budgetMs = PROBE_MS }) {
  const stable = stableGeminiFlash(models);
  const candidates = [...stable.filter((model) => !/lite/i.test(model)).slice(0, PROBED_FLASH), ...stable.filter((model) => /lite/i.test(model)).slice(0, 1)];
  const probes = candidates.map((model) => answersInTime({ baseUrl, apiKey, model, budgetMs }));
  for (const [index, probe] of probes.entries()) {
    if (await probe) {
      return { model: candidates[index], probed: true };
    }
  }

  return { model: pickGeminiModel(models), probed: false };
}
