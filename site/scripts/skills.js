import { all, set, mark, choose, animate, commands } from './shared.js';
const roles = choose('.roles', (i) => {
  mark(roles, i);
  all('.set').forEach((n, j) => (n.hidden = i !== j));
  all('.set')[i].querySelector('button').click();
});
let cmds = choose('.command', (i) => {
  mark(cmds, i);
  let [slug, job, input, example] = commands[i];
  set('#slash', '/' + slug);
  set('#job', job);
  set('#input', input);
  set('#example', example);
  animate('.sample');
});
mark(roles, 0);
mark(cmds, 0);
