const { demos, commands, sources, actions, reveal, zoomLabel } = JSON.parse(
  document.querySelector('#examples').textContent,
);
/** Find the first matching page element. */
const one = (q) => document.querySelector(q);
/** Collect matching elements in document order. */
const all = (q) => Array.from(document.querySelectorAll(q));
/** Replace the text of a page element. */
const set = (q, v) => (one(q).textContent = v);
/** Check whether pointer animations are appropriate. */
const motion = () =>
  !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.body.classList.contains('keyboard');
/** Play a transition unless the user prefers reduced motion. */
const animate = (
  q,
  frames = [
    { transform: 'translateY(9px)', opacity: 0.64 },
    { transform: 'translateY(0)', opacity: 1 },
  ],
) => {
  let el = one(q);
  el.getAnimations()
    .filter((a) => !a.transitionProperty)
    .forEach((a) => a.cancel());
  if (motion()) el.animate(frames, { duration: 265, easing: 'cubic-bezier(.18,.84,.24,1)' });
};
document.addEventListener(
  'keydown',
  (e) => {
    if (['Tab', 'ArrowRight', 'ArrowLeft', 'Enter', ' '].includes(e.key))
      document.body.classList.add('keyboard');
  },
  true,
);
document.addEventListener('pointerdown', () => document.body.classList.remove('keyboard'), true);
/** Mark the selected button in a group. */
const mark = (ns, i) => ns.forEach((n, k) => n.setAttribute('aria-pressed', String(i === k)));
/** Bind a button group and arrow-key navigation. */
function choose(q, fn, select = true) {
  let ns = all(q + ' button');
  ns.forEach((b, i) => {
    b.onclick = () => fn(i);
    b.onkeydown = (e) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      e.preventDefault();
      let cycle = ns.filter((n) => n.offsetWidth && !n.disabled),
        j = cycle.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1);
      let next = cycle[(j + cycle.length) % cycle.length];
      next.focus();
      if (select) next.click();
    };
  });
  return ns;
}

const system = matchMedia('(prefers-color-scheme: dark)');
/** Apply the page override or the current system color scheme. */
function followTheme(update) {
  const sync = () => update(document.documentElement.dataset.theme || (system.matches ? 'dark' : 'light'));
  system.addEventListener('change', sync);
  new MutationObserver(sync).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  sync();
}
export {
  one,
  all,
  set,
  motion,
  animate,
  mark,
  choose,
  followTheme,
  demos,
  commands,
  sources,
  actions,
  reveal,
  zoomLabel,
};
