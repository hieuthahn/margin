import { agyButton } from './agy-dialog.js';
import { BUILTIN_ID, builtinSpeaks } from './builtin-ai.js';
import { t } from './i18n.js';
import { apiCard } from './onboarding/api.js';
import { cliCard } from './onboarding/subscriptions.js';
import { deviceCard } from './onboarding/device.js';
import { element } from './onboarding/elements.js';
import { activateProvider, inspectSetup } from './onboarding/setup.js';
import { NATIVE_PROVIDERS } from './providers/catalog.js';

export function mountOnboarding ({ root, onChange, onReady }) {
  let subscriptions;
  let busy = false;
  let stale = false;
  let generation = 0;
  let touched = false;

  const touch = () => { touched = true; };
  for (const event of ['input', 'pointerdown', 'keydown']) root.addEventListener(event, touch);

  function lock (active) {
    busy = active;
    root.inert = active;
    for (const button of root.querySelectorAll('button:not(.onboard-advanced button)')) button.disabled = active;
    root.querySelector('.onboard-key').readOnly = active;
  }

  async function run (work, fail) {
    if (busy) return;
    lock(true);
    try {
      await work();
    } catch (error) {
      lock(false);
      fail(error);
      if (stale) await refresh();
      return;
    }
    lock(false);
    stale = false;
    onReady();
  }

  async function offerDevice (setup, current) {
    const { language } = setup;
    const availability = await setup.availability;
    if (!current() || availability === 'unavailable') return;
    const available = availability === 'available';
    const speaks = builtinSpeaks(language);
    if (available && speaks && !touched && !subscriptions?.found()) {
      const automatic = () => current() && !touched && !busy;
      const activated = await activateProvider(BUILTIN_ID, { automatic }).catch(() => false);
      if (activated || !current()) return;
    }
    if (!current()) return;
    if (busy) {
      stale = true;
      return;
    }
    const device = deviceCard(run, language, available);
    const api = root.querySelector('#onboard-provider').closest('.onboard-door');
    if (speaks && !touched) api.before(device);
    else api.after(device);
  }

  async function refresh () {
    if (busy) {
      stale = true;
      return true;
    }
    stale = false;
    const version = ++generation;
    const current = () => generation === version;
    const setup = await inspectSetup();
    if (!current()) return !root.hidden;
    if (busy) {
      stale = true;
      return true;
    }
    if (!setup) {
      root.hidden = true;
      root.replaceChildren();
      subscriptions = null;
      touched = false;
      onChange(false);
      return false;
    }
    if (root.hidden || !root.childElementCount) {
      const guide = element('div', 'onboard-guide');
      guide.setAttribute('aria-hidden', 'true');
      guide.innerHTML = `<svg viewBox="0 0 168 44" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <g class="guide-path"><path d="M43 22h17m-4-4 4 4-4 4m52-4h17m-4-4 4 4-4 4"/></g>
        <g transform="translate(8 8)"><circle cx="19" cy="9" r="7"/><path d="M14 14 3 25H1v-5l11-11M6 16l3 3"/><circle cx="21" cy="7" r="1"/></g>
        <image href="icons/logo.svg" x="67" y="5" width="34" height="34"/>
        <path d="M140 10h18a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4h-11l-8 6v-6a4 4 0 0 1-3-4V14a4 4 0 0 1 4-4Z"/>
        <path d="m144 20 3 3 7-7"/>
      </svg>`;
      const intro = element('p', 'onboard-body', t('onboard.body'));
      const api = apiCard(run);
      const parts = [
        guide,
        element('p', 'onboard-title', t('onboard.title')),
        intro,
        api,
      ];
      if (Object.keys(NATIVE_PROVIDERS).length) {
        const agent = agyButton();
        subscriptions = cliCard(run, api, intro, agent);
        parts.push(agent, subscriptions.card);
      }
      root.replaceChildren(...parts);
      root.hidden = false;
      onChange(true);
    }
    root.querySelector('#onboard-builtin-title')?.closest('.onboard-door').remove();
    if (subscriptions) void subscriptions.search().then(() => offerDevice(setup, current));
    else void offerDevice(setup, current);
    return true;
  }

  return { refresh };
}
