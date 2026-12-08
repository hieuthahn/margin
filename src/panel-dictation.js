import { currentLocale, t } from './i18n.js';
import { updateSendState } from './panel-session.js';
import { showError } from './panel-errors.js';
import { micButton } from './panel-dom.js';
import { state } from './panel-state.js';

/**
 * Pick the speech recognition language from the interface language.
 * @returns {string}
 */
export function speechLanguage () {
  return currentLocale() === 'vi' ? 'vi-VN' : navigator.language || 'en-US';
}

/**
 * Start or stop dictation into the composer.
 */
export function toggleDictation () {
  if (state.recognition) {
    state.recognition.stop();

    return;
  }
  const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  const session = new Recognition();
  state.recognition = session;
  session.lang = speechLanguage();
  session.interimResults = true;
  session.continuous = true;
  const base = state.promptInput.value.trimEnd();
  session.addEventListener('result', (event) => {
    const spoken = [...event.results].map((result) => result[0].transcript).join('');
    state.promptInput.value = [base, spoken.trim()].filter(Boolean).join(' ');
    updateSendState();
    state.voiceErrorCard?.remove();
    state.voiceErrorCard = null;
  });
  session.addEventListener('error', (event) => {
    if (event.error !== 'aborted' && event.error !== 'no-speech') {
      const denied = event.error === 'not-allowed' || event.error === 'service-not-allowed';
      const reason = denied ? 'voice.deniedDetail' : event.error === 'network' ? 'voice.networkDetail' : '';
      state.voiceErrorCard = showError(t(denied ? 'voice.denied' : event.error === 'network' ? 'voice.network' : 'voice.failed'), {
        detail: [reason && t(reason), t('error.code', { code: event.error })].filter(Boolean).join('\n\n'),
        retry: () => toggleDictation(),
        ...(denied ? { action: { permission: true, label: t('voice.grant'), run: () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#microphone') }) } } : {}),
      });
    }
  });
  session.addEventListener('end', () => {
    if (state.recognition === session) {
      state.recognition = null;
    }
    micButton.classList.remove('is-listening');
    micButton.setAttribute('aria-pressed', 'false');
    state.promptInput.focus();
  });
  session.start();
  micButton.classList.add('is-listening');
  micButton.setAttribute('aria-pressed', 'true');
}
