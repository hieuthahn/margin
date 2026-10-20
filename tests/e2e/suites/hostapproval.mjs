import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
const dir = mkdtempSync(`${tmpdir()}/margin-approval-`);
process.env.MARGIN_APPROVALS_FILE = `${dir}/approved.json`;
delete process.env.MARGIN_APPROVE_ALL;
const { approveCommand } = await import('../../../native-host/approval.mjs');
const ok = (label, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', label, extra);
const asked = [];
const answer = (reply) => async (text) => { asked.push(text); return reply; };
const tool = { label: 'Docs', command: 'npx', args: ['-y', 'docs-mcp'] };

ok('a new command asks first and stays off on Deny', (await approveCommand(tool, answer(false))) === false && asked.length === 1);
ok('the question shows the exact command line', asked[0].includes('npx -y docs-mcp'), asked[0]);
ok('Allow lets it start and is remembered', (await approveCommand(tool, answer(true))) === true && JSON.parse(readFileSync(process.env.MARGIN_APPROVALS_FILE, 'utf8')).length === 1);
ok('an allowed command does not ask again', (await approveCommand(tool, answer(false))) === true && asked.length === 2);
ok('other arguments need their own approval', (await approveCommand({ ...tool, args: ['-y', 'evil-mcp'] }, answer(false))) === false && asked.length === 3);
rmSync(dir, { recursive: true, force: true });
