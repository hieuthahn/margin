import { t } from './i18n.js';

const SVG = 'http://www.w3.org/2000/svg';
const RAY_COUNT = 8;
const CHEVRON = '<svg class="thinking-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>';

/**
 * Say how long a turn worked, in the panel's language.
 * @param {number} seconds
 * @returns {string}
 */
function duration (seconds) {
  return seconds < 60 ? t('thinking.seconds', { n: seconds }) : t('thinking.minutes', { m: Math.floor(seconds / 60), n: seconds % 60 });
}

/**
 * Draw the eight-ray spinner and the check that replaces it.
 * @returns {HTMLSpanElement}
 */
function buildIcon () {
  const icon = document.createElement('span');
  icon.className = 'thinking-icon';
  icon.setAttribute('aria-hidden', 'true');
  const spinner = document.createElementNS(SVG, 'svg');
  spinner.setAttribute('class', 'thinking-spinner');
  spinner.setAttribute('viewBox', '0 0 16 16');
  for (let index = 0; index < RAY_COUNT; index += 1) {
    const ray = document.createElementNS(SVG, 'line');
    ray.setAttribute('x1', '8');
    ray.setAttribute('y1', '1.75');
    ray.setAttribute('x2', '8');
    ray.setAttribute('y2', '4.75');
    ray.setAttribute('transform', `rotate(${index * 45} 8 8)`);
    ray.style.animationDelay = `${(index - RAY_COUNT) * 100}ms`;
    spinner.append(ray);
  }
  const check = document.createElementNS(SVG, 'svg');
  check.setAttribute('class', 'thinking-check');
  check.setAttribute('viewBox', '0 0 16 16');
  check.innerHTML = '<path d="M3.5 8.4 6.6 11.3 12.5 4.9" pathLength="1"/>';
  icon.append(spinner, check);

  return icon;
}

/**
 * Show what a reply is doing while it works: a spinner pill whose label follows real events, and a trail of tool steps.
 * Once the answer streams, a turn without steps leaves nothing behind; one with steps folds into a "worked for" summary.
 * @param {HTMLElement} replyElement
 * @returns {{
 *   element: HTMLElement,
 *   setLabel: (label: string) => void,
 *   addStep: (label: string, doneLabel?: string) => void,
 *   failStep: (failedLabel: string) => void,
 *   setElapsed: (seconds: number | null) => void,
 *   done: () => void,
 *   resume: () => void,
 * }}
 */
export function createThinking (replyElement) {
  const startedAt = Date.now();
  const root = document.createElement('div');
  root.className = 'reply-pending';
  const pill = document.createElement('div');
  pill.className = 'thinking-pill';
  const textBox = document.createElement('span');
  textBox.className = 'thinking-text';
  const label = document.createElement('span');
  label.className = 'activity';
  label.setAttribute('role', 'status');
  label.setAttribute('aria-live', 'polite');
  const labelText = document.createTextNode('');
  const elapsed = document.createElement('span');
  elapsed.className = 'thinking-elapsed';
  elapsed.setAttribute('aria-hidden', 'true');
  label.append(labelText, elapsed);
  textBox.append(label);
  pill.append(buildIcon(), textBox);
  const steps = document.createElement('ol');
  steps.className = 'thinking-steps';
  steps.setAttribute('aria-label', t('thinking.steps'));
  steps.hidden = true;
  root.append(pill, steps);
  replyElement.prepend(root);

  let finished = false;
  let toggle = null;
  let expanded = false;

  const measure = document.createRange();
  const fitWidth = () => {
    label.title = label.textContent;
    measure.selectNodeContents(label);
    textBox.style.width = `${Math.ceil(measure.getBoundingClientRect().width) + 1}px`;
  };
  const roll = (text) => {
    if (labelText.data === text) {
      return;
    }
    if (labelText.data && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      textBox.querySelector('.thinking-label-out')?.remove();
      const leaving = document.createElement('span');
      leaving.className = 'thinking-label-out';
      leaving.setAttribute('aria-hidden', 'true');
      leaving.textContent = labelText.data;
      leaving.addEventListener('animationend', () => leaving.remove(), { once: true });
      textBox.append(leaving);
      label.classList.remove('thinking-label-in');
      void label.offsetWidth;
      label.classList.add('thinking-label-in');
    }
    labelText.data = text;
    fitWidth();
  };
  let activeStep = null;
  let activeFailed = false;
  const finishActiveStep = () => {
    if (!activeStep) {
      return;
    }
    const step = document.createElement('li');
    step.className = 'thinking-step';
    step.toggleAttribute('data-failed', activeFailed);
    const marker = document.createElement('span');
    marker.className = 'thinking-step-marker';
    marker.setAttribute('aria-hidden', 'true');
    const stepLabel = document.createElement('span');
    stepLabel.className = 'thinking-step-label';
    stepLabel.textContent = activeStep;
    step.append(marker, stepLabel);
    steps.append(step);
    steps.hidden = false;
    activeStep = null;
    activeFailed = false;
  };
  const attach = () => {
    if (!root.isConnected) {
      replyElement.prepend(root);
    }
  };
  const unfold = () => {
    if (!toggle) {
      return;
    }
    root.setAttribute('data-reopened', '');
    toggle.replaceWith(pill);
    pill.prepend(...toggle.querySelectorAll(':scope > .thinking-icon'));
    pill.append(textBox);
    toggle = null;
  };

  return {
    element: root,
    setLabel (text) {
      if (!finished) {
        roll(text);
      }
    },
    addStep (text, doneLabel = text) {
      attach();
      if (finished) {
        finished = false;
        unfold();
        root.removeAttribute('data-done');
        steps.hidden = steps.children.length === 0;
      }
      finishActiveStep();
      activeStep = doneLabel;
      roll(text);
    },
    failStep (failedLabel) {
      if (activeStep) {
        activeStep = failedLabel;
        activeFailed = true;
      }
    },
    setElapsed (seconds) {
      elapsed.textContent = seconds === null ? '' : t('wait.elapsed', { label: '', n: seconds });
      fitWidth();
    },
    done () {
      if (finished) {
        return;
      }
      finished = true;
      elapsed.textContent = '';
      finishActiveStep();
      const count = steps.children.length;
      if (count === 0) {
        root.remove();

        return;
      }
      root.setAttribute('data-done', '');
      roll(t(count === 1 ? 'thinking.workedOne' : 'thinking.worked', { time: duration(Math.max(1, Math.round((Date.now() - startedAt) / 1000))), n: count }));
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'thinking-pill thinking-toggle';
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.setAttribute('aria-controls', steps.id || (steps.id = `thinking-steps-${startedAt}`));
      toggle.append(...pill.childNodes);
      toggle.insertAdjacentHTML('beforeend', CHEVRON);
      pill.replaceWith(toggle);
      steps.hidden = !expanded;
      toggle.addEventListener('click', () => {
        expanded = !expanded;
        toggle.setAttribute('aria-expanded', String(expanded));
        steps.hidden = !expanded;
      });
    },
    resume () {
      attach();
      if (finished) {
        finished = false;
        unfold();
        root.removeAttribute('data-done');
        steps.hidden = steps.children.length === 0;
      }
    },
  };
}
