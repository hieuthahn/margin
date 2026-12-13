import { createDropdown } from './dropdown.js';
import { t } from './i18n.js';
import { isBuiltinProvider } from './builtin-ai.js';
import { isNativeProvider } from './providers/catalog.js';
import { modelEfforts, resolveEffort } from './providers.js';
import { cliModelName, EFFORT_OPTIONS, effortLabel, listTasks } from './settings.js';

const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const EFFORT_KNOB_PX = 22;
const EFFORT_DRAG_PX = 3;

/**
 * Mount the task cards: one card per task, with a model and effort for each enabled provider.
 * @param {{
 *   root: HTMLElement,
 *   addButton: HTMLElement,
 *   getState: () => object,
 *   getCliModels: () => object,
 *   getSkillManager: () => ReturnType<typeof import('./options-skills.js').mountSkillManager>,
 *   findProvider: (id: string) => object | undefined,
 *   labelOf: (id: string) => string,
 *   buildModelPicker: (providerId: string, options: object) => HTMLElement,
 *   onChange: () => void,
 * }} params
 * @returns {{ render: () => void, updateUsage: () => void, applyDefaultModel: (providerId: string, defaultModel: string) => void }}
 */
export function mountTaskTable ({ root, addButton, getState, getCliModels, getSkillManager, findProvider, labelOf, buildModelPicker, onChange }) {
  /**
   * List the efforts a model accepts: a CLI model falls back to the common four, an API model to none.
   * @param {string} providerId
   * @param {string} model
   * @returns {Array<string>}
   */
  function effortsFor (providerId, model) {
    if (!isNativeProvider(providerId)) {
      return modelEfforts(findProvider(providerId), model);
    }
    const efforts = getCliModels()[providerId]?.find((item) => item.id === model)?.efforts;

    return efforts?.length ? efforts : [...EFFORT_OPTIONS];
  }

  /**
   * Pick the supported effort closest to the wanted one, preferring the model's default.
   * @param {Array<string>} efforts
   * @param {string} wanted
   * @param {string} [fallback]
   * @returns {string}
   */
  function nearestEffort (efforts, wanted, fallback) {
    if (efforts.includes(wanted)) {
      return wanted;
    }
    if (efforts.includes(fallback)) {
      return fallback;
    }
    const rank = (effort) => EFFORT_ORDER.indexOf(effort);

    return efforts.reduce((best, effort) => (Math.abs(rank(effort) - rank(wanted)) < Math.abs(rank(best) - rank(wanted)) ? effort : best), efforts[0]);
  }

  /**
   * Describe who runs a task: chat questions for the chat task, and the slash commands of the skills that pick it.
   * @param {string} taskId
   * @returns {string}
   */
  function taskUsage (taskId) {
    const slashes = getSkillManager().getSkills().filter((skill) => skill.profile === taskId).map((skill) => `/${skill.slash}`);
    const parts = [...(taskId === 'chat' ? [t('options.taskChatUse')] : []), ...slashes];

    return parts.length ? t('options.taskUsedBy', { list: parts.join(', ') }) : t('options.taskUnused');
  }

  /**
   * Refresh the usage line of every task card after skills change.
   */
  function updateTaskUsage () {
    for (const used of root.querySelectorAll('.task-used')) {
      const text = taskUsage(used.closest('.task').dataset.task);
      used.textContent = text;
      used.title = text;
    }
  }

  /**
   * Build the head of a task card: its name, who uses it, and a remove button for custom tasks.
   * @param {{ id: string, label: string, builtin: boolean }} task
   * @returns {HTMLDivElement}
   */
  function buildTaskHead (task) {
    const head = document.createElement('div');
    head.className = 'task-head';
    let name;
    if (task.builtin) {
      name = document.createElement('strong');
      name.textContent = task.label;
    } else {
      name = document.createElement('input');
      name.type = 'text';
      name.value = task.label;
      name.placeholder = t('options.newTask');
      name.dataset.taskName = task.id;
      name.setAttribute('aria-label', t('options.taskName'));
    }
    const used = document.createElement('span');
    used.className = 'task-used';
    used.textContent = taskUsage(task.id);
    used.title = used.textContent;
    head.append(name, used);
    if (!task.builtin) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost danger';
      remove.dataset.action = 'remove-task';
      remove.textContent = t('options.remove');
      head.append(remove);
    }

    return head;
  }

  /**
   * Move the knob and fill to a position between 0 and 1, and light the dots it has passed.
   * @param {HTMLInputElement} slider
   * @param {number} [position] defaults to the slider's own value
   */
  function paintEffort (slider, position) {
    const max = Math.max(1, Number(slider.max));
    const fraction = position ?? Number(slider.value) / max;
    const track = slider.closest('.effort-track');
    track.style.setProperty('--p', String(fraction));
    track.querySelectorAll('.effort-dot').forEach((dot, index) => {
      dot.classList.toggle('is-on', index / max < fraction - 0.001);
      dot.classList.toggle('is-current', Math.abs(index / max - fraction) < 0.001);
    });
  }

  /**
   * Let the custom track drive the hidden range input: drag follows the pointer, release or click glides to the nearest step.
   * @param {HTMLElement} track
   * @param {HTMLInputElement} slider
   */
  function bindEffortTrack (track, slider) {
    const max = () => Math.max(1, Number(slider.max));
    const fractionAt = (clientX) => {
      const box = track.getBoundingClientRect();

      return Math.min(1, Math.max(0, (clientX - box.left - EFFORT_KNOB_PX / 2) / (box.width - EFFORT_KNOB_PX)));
    };
    const commit = (step) => {
      if (Number(slider.value) !== step) {
        slider.value = String(step);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
      }
    };
    let press = null;
    track.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      slider.focus({ preventScroll: true });
      track.setPointerCapture(event.pointerId);
      press = { x: event.clientX, dragging: false };
    });
    track.addEventListener('pointermove', (event) => {
      const fraction = fractionAt(event.clientX);
      const nearest = Math.round(fraction * max());
      track.querySelectorAll('.effort-dot').forEach((dot, index) => dot.classList.toggle('is-hover', !press && index === nearest));
      if (!press) {
        return;
      }
      if (!press.dragging && Math.abs(event.clientX - press.x) < EFFORT_DRAG_PX) {
        return;
      }
      press.dragging = true;
      track.classList.add('is-dragging');
      commit(nearest);
      paintEffort(slider, fraction);
    });
    const release = (event) => {
      if (!press) {
        return;
      }
      track.classList.remove('is-dragging');
      if (event.type === 'pointerup') {
        commit(Math.round(fractionAt(event.clientX) * max()));
      }
      press = null;
      paintEffort(slider);
    };
    track.addEventListener('pointerup', release);
    track.addEventListener('pointercancel', release);
    track.addEventListener('pointerleave', () => {
      track.querySelectorAll('.effort-dot.is-hover').forEach((dot) => dot.classList.remove('is-hover'));
    });
  }

  /**
   * Build the effort slider of a CLI provider, with one step dot per effort the model accepts.
   * @param {string} taskId
   * @param {string} providerId
   * @param {string} taskName
   * @returns {HTMLLabelElement}
   */
  function buildEffortSlider (taskId, providerId, taskName) {
    const profile = getState().taskModels[taskId][providerId] ?? {};
    const efforts = effortsFor(providerId, profile.model);
    const current = isNativeProvider(providerId) ? nearestEffort(efforts, profile.effort) : resolveEffort(efforts, profile.effort);
    const wrap = document.createElement('div');
    wrap.className = 'effort';
    const track = document.createElement('div');
    track.className = 'effort-track';
    track.style.setProperty('--steps', String(Math.max(1, efforts.length - 1)));
    const fill = document.createElement('span');
    fill.className = 'effort-fill';
    const steps = document.createElement('span');
    steps.className = 'effort-steps';
    steps.setAttribute('aria-hidden', 'true');
    steps.append(...efforts.map((_, index) => {
      const dot = document.createElement('span');
      dot.className = 'effort-dot';
      dot.style.setProperty('--i', String(index));

      return dot;
    }));
    const knob = document.createElement('span');
    knob.className = 'effort-knob';
    const slider = document.createElement('input');
    slider.className = 'effort-input';
    Object.assign(slider, { type: 'range', min: '0', max: String(efforts.length - 1), step: '1', value: String(efforts.indexOf(current)) });
    slider.setAttribute('aria-label', t('options.effortFor', { name: labelOf(providerId), task: taskName }));
    slider.setAttribute('aria-valuetext', effortLabel(current));
    slider.setAttribute('aria-description', t('bar.effortHint'));
    track.title = t('bar.effortHint');
    track.dataset.tipText = '';
    Object.assign(slider.dataset, { task: taskId, provider: providerId, key: 'effort', efforts: efforts.join(',') });
    const value = document.createElement('output');
    value.textContent = effortLabel(current);
    track.append(slider, fill, steps, knob);
    wrap.append(track, value);
    paintEffort(slider);
    bindEffortTrack(track, slider);

    return wrap;
  }

  /**
   * Build one provider line of a task card: the provider, its model and, for a CLI, the effort slider.
   * @param {{ id: string, label: string }} task
   * @param {string} providerId
   * @returns {HTMLDivElement}
   */
  function buildRoute (task, providerId) {
    const taskName = task.label || t('options.newTask');
    const profile = getState().taskModels[task.id][providerId] ?? { model: '' };
    const label = t('options.modelFor', { name: labelOf(providerId), task: taskName });
    const dataset = { task: task.id, provider: providerId, key: 'model' };
    const row = document.createElement('div');
    row.className = 'route';
    const name = document.createElement('span');
    name.className = 'route-provider';
    name.textContent = labelOf(providerId);
    if (isBuiltinProvider(providerId)) {
      const note = document.createElement('span');
      note.className = 'route-note';
      note.textContent = t('options.builtinRoute');
      row.classList.add('is-api');
      row.append(name, note);

      return row;
    }
    if (!isNativeProvider(providerId)) {
      row.append(name, buildModelPicker(providerId, { value: profile.model, placeholder: findProvider(providerId)?.defaultModel || t('options.pickModel'), dataset, label }));
      syncApiEffort(row, task.id, providerId);

      return row;
    }
    const models = getCliModels()[providerId] ?? [];
    const options = models.map((model) => {
      const name = cliModelName(providerId, model.id, getCliModels());

      return { value: model.id, label: name.label, hint: name.version };
    });
    if (profile.model && !models.some((model) => model.id === profile.model)) {
      options.push({ value: profile.model, label: profile.model });
    }
    row.append(name, createDropdown({ options, value: profile.model, label, dataset }), buildEffortSlider(task.id, providerId, taskName));

    return row;
  }

  /**
   * Show the effort slider on an API route only while its model reports efforts.
   * @param {HTMLDivElement} row
   * @param {string} taskId
   * @param {string} providerId
   */
  function syncApiEffort (row, taskId, providerId) {
    const hasEfforts = effortsFor(providerId, getState().taskModels[taskId][providerId]?.model).length > 0;
    row.classList.toggle('is-api', !hasEfforts);
    row.querySelector('.effort')?.remove();
    if (hasEfforts) {
      const task = listTasks(getState().customTasks).find((item) => item.id === taskId);
      row.append(buildEffortSlider(taskId, providerId, task?.label || t('options.newTask')));
    }
  }

  /**
   * Render one card per task, each listing the enabled providers in chain order.
   */
  function renderTaskTable () {
    const enabled = getState().chain.filter((step) => step.enabled).map((step) => step.id);
    root.replaceChildren(...listTasks(getState().customTasks).map((task) => {
      const card = document.createElement('li');
      card.className = 'task';
      card.dataset.task = task.id;
      card.append(buildTaskHead(task), ...enabled.map((id) => buildRoute(task, id)));

      return card;
    }));
  }

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.dataset.taskName) {
      getState().customTasks.find((task) => task.id === target.dataset.taskName).label = target.value;
      getSkillManager().refresh();
      onChange();

      return;
    }
    const { task, provider, key } = target.dataset;
    if (!task) {
      return;
    }
    if (key === 'effort') {
      const efforts = target.dataset.efforts.split(',');
      const effort = efforts[Number(target.value)];
      target.setAttribute('aria-valuetext', effortLabel(effort));
      target.closest('.effort').querySelector('output').textContent = effortLabel(effort);
      paintEffort(target);
      getState().taskModels[task][provider] = { ...getState().taskModels[task][provider], effort };
    } else {
      getState().taskModels[task][provider] = { ...getState().taskModels[task][provider], model: target.value.trim() };
    }
    onChange();
  });

  root.addEventListener('change', (event) => {
    const { task, provider, key } = event.target.dataset;
    if (key !== 'model') {
      return;
    }
    if (!isNativeProvider(provider)) {
      syncApiEffort(event.target.closest('.route'), task, provider);
      onChange();

      return;
    }
    const profile = getState().taskModels[task][provider];
    const model = getCliModels()[provider]?.find((item) => item.id === profile.model);
    profile.effort = nearestEffort(effortsFor(provider, profile.model), profile.effort, model?.defaultEffort);
    const taskName = listTasks(getState().customTasks).find((item) => item.id === task).label || t('options.newTask');
    event.target.closest('.route').querySelector('.effort').replaceWith(buildEffortSlider(task, provider, taskName));
    onChange();
  });

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action="remove-task"]');
    if (!button) {
      return;
    }
    const id = button.closest('.task').dataset.task;
    const task = getState().customTasks.find((item) => item.id === id);
    if (getSkillManager().getSkills().some((skill) => skill.profile === id) && !confirm(t('options.removeTaskConfirm', { name: task.label || t('options.newTask') }))) {
      return;
    }
    getState().customTasks = getState().customTasks.filter((item) => item.id !== id);
    delete getState().taskModels[id];
    getSkillManager().retargetTask(id, 'chat');
    renderTaskTable();
    onChange();
  });

  addButton.addEventListener('click', () => {
    const id = `task-${Date.now().toString(36)}`;
    getState().customTasks.push({ id, label: '' });
    getState().taskModels[id] = structuredClone(getState().taskModels.chat);
    renderTaskTable();
    getSkillManager().refresh();
    root.querySelector(`[data-task-name="${id}"]`).focus();
    onChange();
  });

  /**
   * Point every API model picker of a provider at its new default model.
   * @param {string} providerId
   * @param {string} defaultModel
   */
  function applyDefaultModel (providerId, defaultModel) {
    for (const input of root.querySelectorAll(`.dd[data-provider="${providerId}"][data-key="model"]`)) {
      input.placeholder = defaultModel || t('options.pickModel');
      syncApiEffort(input.closest('.route'), input.dataset.task, providerId);
    }
  }

  return { render: renderTaskTable, updateUsage: updateTaskUsage, applyDefaultModel };
}
