import { BUILTIN_ID, builtinSpeaks, prepareBuiltin } from '../builtin-ai.js';
import { t } from '../i18n.js';
import { hostInstalled } from '../llm.js';
import { requestNative } from '../permissions.js';
import { NATIVE_PROVIDERS } from '../providers/catalog.js';
import { loadSettings } from '../settings.js';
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

export function cliCard (run) {
  const card = element('details', 'onboard-door onboard-advanced');
  const summary = element('summary', 'onboard-door-title', t('onboard.cli.title'));
  summary.insertAdjacentHTML('afterbegin', '<svg class="onboard-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>');
  const body = element('div', 'onboard-advanced-body');
  const status = element('p', 'onboard-status');
  status.setAttribute('role', 'status');
  const button = element('button', 'onboard-secondary', t('permission.allowNative'));
  button.type = 'button';
  button.addEventListener('click', () => run(async () => {
    if (!await requestNative().catch(() => false)) throw Error(t('error.nativeAccess'));
    if (!await hostInstalled()) throw Error(t('onboard.cli.missing'));
    const { providerChain } = await loadSettings();
    if (!providerChain.some((step) => step.enabled && Object.hasOwn(NATIVE_PROVIDERS, step.id))) {
      throw Error(t('onboard.cli.disabled'));
    }
  }, (error) => {
    status.classList.add('is-error');
    status.textContent = error.message;
  }));
  body.append(element('p', 'onboard-door-body', t('onboard.cli.body')), button, status);
  card.append(summary, body);

  return card;
}
