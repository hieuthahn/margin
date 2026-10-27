import { t } from './i18n.js';
import { buildChain, loadProviderKeys, loadSettings } from './settings.js';
import { streamReply } from './llm.js';
import { learnFromFeedback } from './feedback-lessons.js';

const CLOSE_AFTER_MS = 4000;

/**
 * Ask the chat chain one question with no tools and no history, and return the whole reply.
 * @param {{ system: string, content: string }} request
 * @returns {Promise<string>}
 */
async function askQuietly ({ system, content }) {
  const [settings, providerKeys] = await Promise.all([loadSettings(), loadProviderKeys()]);
  let text = '';
  await streamReply({
    chain: buildChain(settings, 'chat'),
    language: settings.language,
    providers: settings.providers,
    providerKeys,
    system,
    content,
    sessions: {},
    accountOrder: settings.accountOrder,
    accountsOff: settings.accountsOff,
    transcript: [],
    allowActions: false,
    browserTools: [],
    signal: new AbortController().signal,
    onText: (chunk) => {
      text += chunk;
    },
    onEvent: () => {},
  });

  return text;
}

/**
 * Close the feedback card under a reply, if one is open.
 * @param {HTMLElement} element
 */
export function closeFeedbackForm (element) {
  element.querySelector('.feedback-form')?.remove();
}

/**
 * Open a card under a rated reply that asks why, stores the note and refreshes the learned rules.
 * @param {HTMLElement} element
 * @param {'up' | 'down'} rating
 * @param {{ task: string, reply: string, onNote: (note: string) => void }} context
 */
export function openFeedbackForm (element, rating, { task, reply, onNote }) {
  closeFeedbackForm(element);
  const form = document.createElement('form');
  form.className = 'feedback-form';
  form.dataset.rating = rating;
  const label = document.createElement('label');
  label.className = 'feedback-title';
  label.textContent = t(rating === 'up' ? 'feedback.goodTitle' : 'feedback.badTitle');
  const input = document.createElement('textarea');
  input.className = 'feedback-note';
  input.rows = 2;
  input.placeholder = t('feedback.placeholder');
  label.append(input);
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.className = 'feedback-skip';
  skip.textContent = t('feedback.skip');
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'feedback-save';
  save.textContent = t('feedback.save');
  const buttons = document.createElement('div');
  buttons.className = 'feedback-buttons';
  buttons.append(skip, save);
  form.append(label, buttons);
  element.querySelector('.reply-actions')?.after(form);

  const finish = async (note) => {
    const status = document.createElement('p');
    status.className = 'feedback-status';
    status.textContent = t(note ? 'feedback.learning' : 'feedback.thanks');
    form.replaceChildren(status);
    const { language } = await loadSettings();
    try {
      const rules = await learnFromFeedback({ rating, note, task, reply, language }, askQuietly);
      if (note) {
        status.textContent = t('feedback.learned', { n: rules.length });
      }
    } catch {
      status.textContent = t('feedback.saved');
    }
    setTimeout(() => form.remove(), CLOSE_AFTER_MS);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const note = input.value.trim();
    if (note) {
      onNote(note);
    }
    finish(note);
  });
  skip.addEventListener('click', () => finish(''));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      finish('');
    } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  input.focus();
}
