import { resolveBrowserTools } from '../../../native-host/turn-tools.mjs';
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const tool = (lists) => ({ name: 'docs', command: 'npx', args: ['docs-mcp'], ...lists });
const resolve = (lists, allowActions = false) => resolveBrowserTools({ browserTools: [tool(lists)], allowActions }).tools;

ok('a tool with no lists does not start', resolve({}).length === 0, JSON.stringify(resolve({})));
ok('only listed read tools are allowed', JSON.stringify(resolve({ readTools: ['search'] })[0]?.allowed) === '["search"]');
ok('action tools stay out while acting is off', resolve({ actionTools: ['click'] }).length === 0);
const acting = resolve({ readTools: ['search'], actionTools: ['click'] }, true)[0];
ok('action tools join once acting is on', JSON.stringify(acting?.allowed) === '["search","click"]', JSON.stringify(acting));
const guarded = resolve({ readTools: ['search'], actionTools: ['click'], blockedTools: ['wipe'] })[0];
ok('action and blocked tools are passed on as blocked', JSON.stringify(guarded?.blocked) === '["click","wipe"]', JSON.stringify(guarded?.blocked));
