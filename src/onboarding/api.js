import { createDropdown } from '../dropdown.js';
import { t } from '../i18n.js';
import { PROVIDER_PRESETS } from '../providers/catalog.js';
import { detectPreset } from '../providers/defaults.js';
import { cleanKey } from '../settings.js';
import { element, step } from './elements.js';
import { connectApi } from './setup.js';

const GEMINI_KEY = /^AIza[\w-]{30,}$/;
const presets = PROVIDER_PRESETS.filter((item) => item.keyUrl).sort((a, b) =>
  Number(b.preset === 'gemini') - Number(a.preset === 'gemini') || a.label.localeCompare(b.label),
);
const label = (item) => item.preset === 'gemini' ? 'Gemini' : item.label;

export function apiCard (run) {
  const card = element('div', 'onboard-door');
  const picker = createDropdown({
    id: 'onboard-provider', label: t('onboard.provider'), value: 'gemini',
    options: presets.map((item) => ({ value: item.preset, label: label(item) })),
  });
  picker.classList.add('onboard-door-title');
  const selected = () => presets.find((item) => item.preset === picker.value);
  const open = element('a', 'onboard-secondary onboard-link');
  const linkText = element('span', 'onboard-link-text');
  open.append(linkText);
  open.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>');
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  const input = element('input', 'onboard-key');
  input.type = 'password';
  input.placeholder = t('onboard.paste');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', input.placeholder);
  input.setAttribute('aria-describedby', 'onboard-key-status');
  const connect = element('button', 'onboard-primary', t('onboard.connect'));
  connect.type = 'button';
  const field = element('div', 'onboard-field');
  field.append(input, connect);
  const status = element('p', 'onboard-status');
  status.id = 'onboard-key-status';
  status.setAttribute('role', 'status');
  const steps = element('ol', 'onboard-steps');
  steps.append(step(1, open), step(2, field, status));
  const privacy = element('p', 'onboard-note');
  const note = element('span', '');
  privacy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  privacy.append(note);
  card.append(picker, steps, privacy);

  const clearError = () => {
    input.removeAttribute('aria-invalid');
    status.classList.remove('is-error');
    status.textContent = '';
  };
  const showError = (text) => {
    status.textContent = text;
    status.classList.add('is-error');
    input.setAttribute('aria-invalid', 'true');
    field.classList.remove('is-shaking');
    void field.offsetWidth;
    field.classList.add('is-shaking');
    input.focus();
  };
  const update = () => {
    const preset = selected();
    open.href = preset.keyUrl;
    linkText.textContent = t('onboard.open', { name: label(preset) });
    note.textContent = preset.preset === 'gemini' ? t('onboard.gemini.privacy') : t('onboard.privacy', { host: new URL(preset.baseUrl).host });
  };
  update();
  let manual = false;
  let inferred = false;
  picker.addEventListener('pick', () => {
    manual = true;
    clearError();
    update();
  });
  const detect = () => {
    clearError();
    const match = detectPreset(input.value) ?? detectPreset(cleanKey(input.value));
    if (match && !manual) {
      inferred = true;
      picker.value = match;
      update();
      status.textContent = t('onboard.detected', { name: label(selected()) });
    }
  };
  const submit = () => {
    const key = cleanKey(input.value);
    const detected = detectPreset(key);
    const declared = detectPreset(input.value);
    const ambiguous = !detected && key.startsWith('sk-') && (!declared || declared === 'gemini');
    const unknown = !detected && !declared && (inferred || /_API_KEY\s*=/.test(input.value));
    if (!key) return showError(t('onboard.needKey'));
    if (detected && declared && detected !== declared) return showError(t('onboard.keyConflict'));
    if ([detected, declared].some((name) => name && name !== picker.value)
      || (ambiguous && (!manual || picker.value === 'gemini')) || (unknown && !manual)) {
      return showError(t('onboard.choose'));
    }
    const preset = selected();
    run(async () => {
      clearError();
      field.classList.add('is-busy');
      status.textContent = t('onboard.checking');
      try {
        await connectApi(preset, key, () => { status.textContent = t('onboard.timing'); });
        input.value = '';
      } finally {
        field.classList.remove('is-busy');
      }
    }, (error) => showError(t('onboard.failed', { error: error.message.replaceAll(key, '•••') })));
  };
  connect.addEventListener('click', submit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  input.addEventListener('input', detect);
  input.addEventListener('paste', () => {
    setTimeout(() => {
      if (!input.isConnected || input.readOnly) return;
      detect();
      if (picker.value === 'gemini' && GEMINI_KEY.test(cleanKey(input.value))) submit();
    }, 0);
  });
  open.addEventListener('click', () => addEventListener('focus', () => input.focus(), { once: true }));

  return card;
}
