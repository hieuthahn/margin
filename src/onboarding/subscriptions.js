import { nextAccount } from '../account-usage.js';
import { t } from '../i18n.js';
import { hasNative, requestNative } from '../permissions.js';
import { NATIVE_PROVIDERS } from '../providers/catalog.js';
import { connectSubscriptions, discoverSubscriptions, enabledAccount } from '../providers/subscriptions.js';
import { element } from './elements.js';

function profileGroup ({ id, profiles }, settings, previous) {
  const group = element('div', 'subscription-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', NATIVE_PROVIDERS[id].label);
  group.append(element('strong', 'onboard-door-title', NATIVE_PROVIDERS[id].label));
  const rows = profiles.map((profile) => {
    const label = element('label', 'subscription-profile');
    const box = element('input', '');
    box.type = 'checkbox';
    box.value = profile.key;
    box.checked = previous?.get(profile.key) ?? enabledAccount(settings, id, profile);
    const first = element('span', 'subscription-first', t('onboard.cli.first'));
    const plan = profile.plan ?? t('onboard.cli.unknown');
    label.append(box, element('span', 'subscription-label', [profile.label, plan].join(' · ')), first);
    group.append(label);

    return { profile, box, label, first };
  });

  function selection () {
    return rows.filter(({ box }) => box.checked).map(({ profile }) => profile);
  }

  function update () {
    const selected = selection();
    const next = nextAccount(selected);
    for (const { label, first, profile } of rows) {
      label.classList.toggle('subscription-next', profile === next);
      first.hidden = selected.length < 2 || profile !== next;
    }

    return [id, selected.map(({ key }) => key)];
  }

  return { group, update, choices: () => [id, new Map(rows.map(({ box }) => [box.value, box.checked]))] };
}

export function cliCard (run, api, intro, agent) {
  const card = element('details', 'onboard-door onboard-advanced');
  const summary = element('summary', 'onboard-door-title');
  const title = element('span', '', t('onboard.cli.title'));
  summary.innerHTML = '<svg class="onboard-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  summary.append(title);
  const body = element('div', 'onboard-advanced-body');
  const help = element('p', 'onboard-door-body', t('onboard.cli.body'));
  const status = element('p', 'onboard-status');
  status.setAttribute('role', 'status');
  const scan = element('button', 'onboard-secondary', t('permission.allowNative'));
  const connect = element('button', 'onboard-primary', t('onboard.cli.connect'));
  scan.type = connect.type = 'button';
  const actions = element('div', 'subscription-actions');
  actions.append(scan);
  body.append(help, actions, status);
  card.append(summary, body);
  let version = 0;
  let discovery;
  let groups = [];
  let granted = false;

  function update () {
    const selection = Object.fromEntries(groups.map(({ update }) => update()));
    connect.disabled = scan.disabled || !Object.values(selection).some((keys) => keys.length);

    return selection;
  }

  function fail (error) {
    status.classList.add('is-error');
    status.textContent = error.message;
  }

  function clear () {
    api.querySelector('.plan-installed')?.remove();
    api.after(agent);
    discovery = null;
    groups = [];
    card.classList.remove('subscription-offer');
    title.textContent = t('onboard.cli.title');
    help.textContent = t('onboard.cli.body');
    intro.hidden = help.hidden = false;
    actions.replaceChildren(scan);
    body.replaceChildren(help, actions, status);
  }

  async function search (manual = false) {
    const current = ++version;
    scan.disabled = true;
    connect.disabled = true;
    status.classList.remove('is-error');
    status.textContent = t('options.accountsLoading');
    try {
      const allowed = manual && !granted ? await requestNative().catch(() => false) : await hasNative();
      if (current !== version) return;
      granted = allowed;
      scan.textContent = t(granted ? 'onboard.cli.rescan' : 'permission.allowNative');
      if (!allowed) {
        clear();
        status.textContent = '';
        if (manual) throw Error(t('error.nativeAccess'));
        return;
      }
      const result = await discoverSubscriptions();
      if (current !== version) return;
      const choices = discovery?.snapshot === result.snapshot ? Object.fromEntries(groups.map(({ choices }) => choices())) : {};
      discovery = result;
      api.querySelector('.plan-installed')?.remove();
      const suggestAgent = result.antigravity && !api.querySelector('.onboard-key').value;
      if (suggestAgent) api.before(agent);
      else api.after(agent);
      const google = api.querySelector('.plan-info');
      if (suggestAgent && google) {
        google.querySelector('summary').after(element('p', 'onboard-door-body plan-installed', t('plan.installed')));
        if (!result.groups.length && !card.open) google.open = true;
      }
      groups = result.groups.map((group) => profileGroup(group, result.settings, choices[group.id]));
      const found = groups.length > 0;
      card.classList.toggle('subscription-offer', found);
      title.textContent = t(found ? 'onboard.cli.found' : 'onboard.cli.title');
      help.textContent = t(found ? 'onboard.cli.switch' : 'onboard.cli.body');
      intro.hidden = found;
      help.hidden = found && groups.length === 1 && result.groups[0].profiles.length === 1;
      actions.replaceChildren(...(found ? [connect, scan] : [scan]));
      body.replaceChildren(...groups.map(({ group }) => group), help, actions, status);
      status.textContent = found ? '' : t(result.outdated ? 'onboard.cli.upgrade' : 'onboard.cli.empty');
      if (found) {
        card.open = true;
        if (!api.querySelector('.onboard-key').value) api.before(card);
      } else if (card.nextElementSibling) {
        card.parentElement.append(card);
      }
    } catch (error) {
      if (current !== version) return;
      clear();
      if (!manual && error.missing) status.textContent = '';
      else fail(error);
    } finally {
      if (current === version) {
        scan.disabled = false;
        update();
      }
    }
  }

  body.addEventListener('change', update);
  scan.addEventListener('click', () => search(true));
  connect.addEventListener('click', () => {
    const selection = update();
    run(() => connectSubscriptions(discovery, selection), fail);
  });

  return { card, search, found: () => groups.length > 0 };
}
