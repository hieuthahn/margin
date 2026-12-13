import { t } from './i18n.js';
import { thread } from './panel-dom.js';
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
    accountsOff: settings.accountsOff, accountSelection: settings.accountSelection,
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
 * Read every note typed into the feedback forms open in the thread.
 * @returns {string} empty when no form holds a note
 */
export function openFeedbackNote () {
  return [...thread.querySelectorAll('.feedback-form .feedback-note')].map((input) => input.value.trim()).filter(Boolean).join('\n\n');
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
  const title = document.createElement('p');
  title.className = 'feedback-title';
  title.id = `feedback-title-${Date.now()}`;
  title.textContent = t(rating === 'up' ? 'feedback.goodTitle' : 'feedback.badTitle');
  const input = document.createElement('textarea');
  input.className = 'feedback-note';
  input.rows = 2;
  input.placeholder = t('feedback.placeholder');
  input.setAttribute('aria-labelledby', title.id);
  const reasons = document.createElement('div');
  reasons.className = 'feedback-reasons';
  const picked = () => input.value.split(',').map((part) => part.trim()).filter(Boolean);
  for (const reason of rating === 'down' ? t('feedback.reasons').split('|') : []) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'feedback-reason';
    chip.textContent = reason;
    chip.setAttribute('aria-pressed', 'false');
    chip.addEventListener('click', () => {
      const chosen = picked();
      const next = chosen.includes(reason) ? chosen.filter((part) => part !== reason) : [...chosen, reason];
      input.value = next.join(', ');
      syncChips();
      input.focus();
    });
    reasons.append(chip);
  }
  const syncChips = () => {
    const chosen = picked();
    for (const chip of reasons.children) {
      chip.setAttribute('aria-pressed', String(chosen.includes(chip.textContent)));
    }
  };
  input.addEventListener('input', syncChips);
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
  form.append(title, ...(reasons.childElementCount ? [reasons] : []), input, buttons);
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
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      finish('');
    }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  input.focus();
}
