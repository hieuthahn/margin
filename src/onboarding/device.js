import { BUILTIN_ID, builtinSpeaks, prepareBuiltin } from '../builtin-ai.js';
import { t } from '../i18n.js';
import { element } from './elements.js';
import { activateProvider } from './setup.js';

export function deviceCard (run, language, available) {
  const card = element('div', 'onboard-door');
  const title = element('strong', 'onboard-door-title', t('onboard.builtin.title'));
  title.id = 'onboard-builtin-title';
  card.append(title, element('p', 'onboard-door-body', t(available ? 'onboard.builtin.local' : 'onboard.builtin.body')));
  if (!builtinSpeaks(language)) {
    card.append(element('p', 'onboard-warn', t('onboard.builtin.language', { language })));
  }
  const button = element('button', 'onboard-primary', t('onboard.builtin.start'));
  button.type = 'button';
  const progress = element('progress', 'onboard-progress');
  progress.max = 1;
  progress.hidden = true;
  progress.setAttribute('aria-labelledby', title.id);
  const status = element('p', 'onboard-status');
  status.setAttribute('role', 'status');
  button.addEventListener('click', () => run(async () => {
    progress.hidden = false;
    progress.value = 0;
    status.classList.remove('is-error');
    status.textContent = t('onboard.builtin.downloading');
    let last = -1;
    await prepareBuiltin(language, (loaded) => {
      progress.value = loaded;
      const percent = Math.floor(loaded * 10) * 10;
      if (percent !== last) {
        last = percent;
        status.textContent = t('onboard.builtin.progress', { percent });
      }
    });
    await activateProvider(BUILTIN_ID);
  }, (error) => {
    progress.hidden = true;
    status.classList.add('is-error');
    status.textContent = t('onboard.builtin.failed', { error: error.message });
  }));
  card.append(button, progress, status);

  return card;
}
