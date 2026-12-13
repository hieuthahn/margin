import { t } from './i18n.js';
import { connectHost, hasNative, requestNative } from './permissions.js';

function exchange (message, signal) {
  return new Promise((resolve, reject) => {
    const port = connectHost();
    let checking = true;
    let done = false;
    let timer;

    function finish (value, error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      port.disconnect();
      if (error) reject(new Error(t(error)));
      else resolve(value);
    }

    const stop = () => finish(null, 'agy.cancelled');
    const timeout = () => finish(null, 'agy.timeout');
    signal.addEventListener('abort', stop, { once: true });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish(null, checking ? 'agy.host' : 'agy.failed');
    });
    port.onMessage.addListener((reply) => {
      if (done) return;
      if (checking) {
        if (reply?.type !== 'pong' || reply.agy !== true) return finish(null, 'agy.host');
        checking = false;
        clearTimeout(timer);
        timer = setTimeout(timeout, message.type === 'agy-run' ? 155000 : 30000);
        try {
          port.postMessage(message);
        } catch {
          finish(null, 'agy.failed');
        }
        return;
      }
      if (reply?.type !== 'agy') return finish(null, 'agy.failed');
      if (reply.error) {
        if (reply.error === 'limit') return finish(null, 'agy.size');
        const known = ['missing', 'usage', 'timeout', 'empty'].includes(reply.error);
        return finish(null, known ? 'agy.' + reply.error : 'agy.failed');
      }
      finish(reply);
    });
    timer = setTimeout(timeout, 8000);
    try {
      port.postMessage({ type: 'ping' });
    } catch {
      finish(null, 'agy.host');
    }
  });
}

export async function askAntigravity (task, signal) {
  const allowed = await (task ? hasNative() : requestNative()).catch(() => false);
  if (signal.aborted) throw Error(t('agy.cancelled'));
  if (!allowed) throw Error(t('agy.permission'));
  const reply = await exchange(task ? { type: 'agy-run', task } : { type: 'agy-usage' }, signal);
  if (task) {
    if (typeof reply.text !== 'string' || !reply.text.trim()) throw Error(t('agy.empty'));
    return reply.text;
  }
  const groups = reply.groups;
  if (!Array.isArray(groups) || !groups.length || !groups.every((group) =>
    typeof group?.name === 'string' && Array.isArray(group.buckets) && group.buckets.length &&
    group.buckets.every((b) => typeof b?.window === 'string' && Number.isFinite(b.remaining) && b.remaining >= 0 && b.remaining <= 1))) {
    throw Error(t('agy.usage'));
  }

  return groups;
}
