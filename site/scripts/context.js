import { set, choose, animate, sources } from './shared.js';
const inputs = choose(
  '.sources',
  (i) => {
    let b = inputs[i];
    b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    assemble();
  },
  false,
);
function assemble() {
  let bits = inputs.map((b) => b.getAttribute('aria-pressed') === 'true');
  let result =
    bits[0] && bits[1]
      ? sources[3]
      : sources
          .slice(0, 2)
          .filter((_, i) => bits[i])
          .join(' ');
  if (bits[2]) result += ' ' + sources[2];
  set('.assembled', result.trim() || sources[4]);
  animate('.assembled');
}
inputs.forEach((n) => n.setAttribute('aria-pressed', 'false'));
assemble();
