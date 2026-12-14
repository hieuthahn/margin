import { askAntigravity } from './agy-client.js';
import { currentLocale, t } from './i18n.js';
import { element } from './onboarding/elements.js';
import { declaresPermission } from './platform.js';

function button (className, key, action) {
  const node = element('button', className, t(key));
  node.type = 'button';
  node.addEventListener('click', action);

  return node;
}

function quotaGroup ({ name, buckets }) {
  const group = element('div', 'agy-group');
  group.append(element('strong', '', name));
  const format = new Intl.DateTimeFormat(currentLocale(), { dateStyle: 'short', timeStyle: 'short' });
  for (const { window, remaining, resetAt } of buckets) {
    const label = ['5h', 'weekly'].includes(window) ? t('agy.' + window) : window;
    const percent = remaining > 0 && remaining < 0.01 ? '<1' : Math.floor(remaining * 100);
    const row = element('div', 'agy-quota');
    row.append(element('span', '', label), element('strong', '', percent + '%'));
    if (Number.isFinite(resetAt) && Number.isFinite(new Date(resetAt).getTime())) {
      row.append(element('span', 'agy-reset', t('agy.reset', { date: format.format(resetAt) })));
    }
    group.append(row);
  }

  return group;
}

function openAgent () {
  const dialog = element('dialog', 'agy');
  const title = element('strong', 'agy-title', 'Google Antigravity');
  title.id = 'agy-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const head = element('div', 'agy-actions');
  const close = button('onboard-secondary', 'preview.close', () => dialog.close());
  head.append(title, close);
  const check = button('onboard-secondary agy-check', 'agy.connect', () => start(''));
  const quotas = element('div', 'agy-quotas');
  const task = element('textarea', 'onboard-key');
  task.placeholder = t('agy.placeholder');
  task.setAttribute('aria-label', t('agy.task'));
  task.maxLength = 8000;
  task.dir = 'auto';
  const run = button('onboard-primary agy-run', 'agy.run', () => start(task.value.trim()));
  const cancel = button('onboard-secondary agy-cancel', 'edit.cancel', () => controller?.abort());
  const actions = element('div', 'agy-actions');
  actions.append(check, cancel, run);
  const result = element('div', 'agy-result');
  result.dir = 'auto';
  const status = element('div', 'agy-status');
  status.setAttribute('role', 'status');
  dialog.append(head, element('div', 'agy-note', t('agy.notice')), quotas, task, actions, status, result);
  let controller;
  let ready = false;

  function update () {
    const busy = Boolean(controller);
    task.readOnly = check.disabled = busy;
    run.disabled = busy || !ready || !task.value.trim();
    cancel.hidden = !busy;
    check.hidden = busy;
  }

  async function start (text) {
    if (controller || (text && !ready)) return;
    controller = new AbortController();
    const { signal } = controller;
    ready = false;
    status.classList.remove('is-error');
    status.textContent = t(text ? 'agy.running' : 'agy.checking');
    if (text) result.textContent = '';
    quotas.replaceChildren();
    update();
    try {
      const reply = await askAntigravity(text, signal);
      if (signal.aborted) return;
      if (text) {
        result.textContent = reply;
        status.textContent = t('agy.done');
        result.scrollIntoView({ block: 'nearest' });
      } else {
        quotas.append(element('div', 'agy-note', t('agy.remaining')), ...reply.map(quotaGroup));
        const available = reply.filter(({ buckets }) => buckets.every(({ remaining }) => remaining > 0));
        ready = available.length > 0;
        if (!ready) status.textContent = t('agy.limit');
        else status.textContent = available.length === reply.length ? '' : t('agy.partial');
        check.textContent = t('agy.refresh');
      }
    } catch (error) {
      status.classList.toggle('is-error', !signal.aborted);
      status.textContent = signal.aborted ? t('agy.cancelled') : error.message;
    } finally {
      controller = null;
      update();
      if (ready) task.focus();
    }
  }

  task.addEventListener('input', update);
  dialog.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'closed') controller?.abort();
  });
  dialog.addEventListener('cancel', () => controller?.abort());
  dialog.addEventListener('close', () => {
    controller?.abort();
    dialog.remove();
  });
  update();
  document.body.append(dialog);
  dialog.showModal();
  check.focus();
}

export function agyButton (className = 'onboard-secondary') {
  const trigger = button(className + ' agy-open', 'agy.open', () => {
    trigger.closest(':popover-open')?.hidePopover();
    openAgent();
  });
  trigger.hidden = !declaresPermission('nativeMessaging');
  trigger.setAttribute('aria-haspopup', 'dialog');

  return trigger;
}
