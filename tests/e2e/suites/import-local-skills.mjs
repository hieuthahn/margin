import { readFileSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { chromium, chromePath, allSitesDir, repoDir } from '../paths.mjs';
import { nativeHostProfile } from '../native-profile.mjs';
import { ext } from '../harness.mjs';

const ok = (label, passed, extra = '') => console.log(passed ? 'PASS' : 'FAIL', label, extra);
const home = await mkdtemp(`${tmpdir()}/margin-home-`);
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const fileOf = (name) => `${home}/.claude/skills/${name}/SKILL.md`;
for (const name of ['alpha', 'beta', 'gamma', 'hollow']) {
  await mkdir(`${home}/.claude/skills/${name}`, { recursive: true });
  await writeFile(fileOf(name), name === 'hollow' ? '' : `---\nname: ${name}\ndescription: Does ${name}.\n---\n\nSteps of ${name}.\n`);
}

const profile = await nativeHostProfile({ home });
const script = `${profile}/margin-host`;
const manifest = `${profile}/NativeMessagingHosts/dev.margin.host.json`;
const spawnLog = `${profile}/spawns.log`;
const realHost = readFileSync(script, 'utf8').replace('#!/bin/bash\n', `#!/bin/bash\necho start >> ${JSON.stringify(spawnLog)}\n`);
const brokenHost = `${profile}/broken-host.mjs`;
await writeFile(spawnLog, '');
await writeFile(script, realHost);
await writeFile(brokenHost, `
import { readLocalSkill } from ${JSON.stringify(`${repoDir}/native-host/skills.mjs`)};
let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4 && pending.length >= 4 + pending.readUInt32LE(0)) {
    const end = 4 + pending.readUInt32LE(0);
    const { path } = JSON.parse(pending.subarray(4, end).toString('utf8'));
    pending = pending.subarray(end);
    if (path.includes('/beta/')) {
      if (process.argv[2] === 'exit') process.exit(1);
      continue;
    }
    const body = Buffer.from(JSON.stringify({ type: 'skill', text: readLocalSkill(path) }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);
    process.stdout.write(Buffer.concat([header, body]));
  }
});
process.stdin.on('end', () => process.exit(0));
`);
const useBrokenHost = (mode) => writeFile(script, realHost.replace(/^exec .*$/m, `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(brokenHost)} ${mode}`));
const spawns = () => readFileSync(spawnLog, 'utf8').split('\n').length - 1;

const context = await chromium.launchPersistentContext(profile, { executablePath: chromePath, headless: true, locale: 'vi-VN', reducedMotion: 'reduce', viewport: { width: 760, height: 900 }, args: ['--lang=vi-VN', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`] });
try {
  const page = await context.newPage();
  const open = async () => {
    await page.goto('about:blank');
    await page.goto(`chrome-extension://${ext}/options.html#skills`);
    await page.waitForSelector('.skill');
  };
  const pick = async (...names) => {
    await page.click('#pick-local-skills');
    await page.waitForSelector('#local-skills[open] .local-item');
    for (const name of names) {
      await page.locator('.local-item', { has: page.getByText(name, { exact: true }) }).locator('input').check();
    }
  };
  const read = () => page.evaluate(() => ({
    rows: [...document.querySelectorAll('#skill-list .skill')].map((row) => row.dataset.id),
    openRows: [...document.querySelectorAll('#skill-list .skill')].filter((row) => !row.querySelector('.skill-body').hidden).map((row) => row.dataset.id),
    status: document.querySelector('#status').textContent,
    canSave: !document.querySelector('.save').disabled,
    dialogOpen: document.querySelector('#local-skills').open,
    importDisabled: document.querySelector('#local-skill-import').disabled,
    count: document.querySelector('#local-skill-count').textContent,
  }));
  const added = (state) => state.rows.slice(builtins).join();
  const importDone = () => page.waitForFunction(() => !document.querySelector('#local-skills').open && document.querySelector('#status').textContent);

  await open();
  const builtins = (await read()).rows.length;
  const summary = page.locator('.skill[data-id="summary"]');
  await summary.locator('[data-skill-action=edit]').click();
  await summary.locator('[data-skill-field=instruction]').fill('UNSAVED EDIT');
  await page.click('#add-skill');
  const byHand = await read();
  ok('a skill added by hand opens last with its label selected', added(byHand) === 'skill' && byHand.openRows.join() === 'summary,skill' && byHand.canSave && byHand.status === 'Có thay đổi chưa lưu.' && await page.evaluate(() => document.activeElement.dataset.skillField === 'label' && document.activeElement.closest('.skill').dataset.id === 'skill' && document.activeElement.selectionEnd === document.activeElement.value.length), JSON.stringify(byHand));

  await pick('gamma', 'alpha', 'beta');
  const before = spawns();
  await page.click('#local-skill-import');
  await importDone();
  const imported = await read();
  ok('rows land in the order they were picked, after the existing ones', added(imported) === 'skill,gamma,alpha,beta', added(imported));
  ok('open editors stay open and imported ones open', imported.openRows.join() === 'summary,skill,gamma,alpha,beta', imported.openRows.join());
  ok('an unsaved edit survives the import', await summary.locator('[data-skill-field=instruction]').inputValue() === 'UNSAVED EDIT');
  ok('the status counts the skills and Save is on', imported.status.startsWith('Đã nhập 3 skill.') && imported.canSave, imported.status);
  ok('the last imported row is in view', await page.evaluate(() => { const box = document.querySelector('#skill-list').lastElementChild.getBoundingClientRect(); return box.top < innerHeight && box.bottom > 0; }));
  ok('one host process reads every picked skill', spawns() - before === 1, String(spawns() - before));

  await pick('alpha');
  await page.click('#local-skill-import');
  await importDone();
  ok('importing a skill again gives it a new name', added(await read()) === 'skill,gamma,alpha,beta,alpha-2', added(await read()));

  await open();
  await pick('gamma', 'hollow', 'alpha');
  await page.click('#local-skill-import');
  await importDone();
  const hollow = await read();
  ok('a file with no skill stops there, keeps the ones before it and is named', added(hollow) === 'gamma' && hollow.openRows.join() === 'gamma' && hollow.canSave && hollow.status === 'Không tìm thấy skill nào trong hollow.', JSON.stringify(hollow));

  await open();
  await pick('hollow');
  await page.click('#local-skill-import');
  await importDone();
  const nothing = await read();
  ok('only a file with no skill changes nothing', added(nothing) === '' && !nothing.canSave && nothing.status === 'Không tìm thấy skill nào trong hollow.', JSON.stringify(nothing));

  await open();
  await page.setInputFiles('#skill-file', ['beta', 'hollow'].map((name) => ({ name: `${name}.md`, mimeType: 'text/markdown', buffer: readFileSync(fileOf(name)) })));
  await page.waitForFunction(() => document.querySelector('#status').textContent);
  const fromFiles = await read();
  ok('file import keeps the same rule', added(fromFiles) === 'beta' && fromFiles.canSave && fromFiles.status === 'Không tìm thấy skill nào trong hollow.', JSON.stringify(fromFiles));

  const failures = [
    ['a missing SKILL.md', () => rename(fileOf('beta'), `${fileOf('beta')}.gone`), () => rename(`${fileOf('beta')}.gone`, fileOf('beta')), /ENOENT/],
    ['a host that exits halfway', () => useBrokenHost('exit'), () => writeFile(script, realHost), /host/i],
    ['a host that goes silent halfway', () => useBrokenHost('silent'), () => writeFile(script, realHost), /chưa phản hồi/],
    ['a host that was removed', () => rename(manifest, `${manifest}.gone`), () => rename(`${manifest}.gone`, manifest), /not found/],
  ];
  for (const [label, breakIt, repair, message] of failures) {
    await open();
    await pick('alpha', 'beta', 'gamma');
    const countBefore = (await read()).count;
    await breakIt();
    await page.click('#local-skill-import');
    await page.waitForFunction((text) => document.querySelector('#local-skill-count').textContent !== text, countBefore, { timeout: 20000 }).catch(() => {});
    const failed = await read();
    await repair();
    ok(`${label} imports nothing, says why and leaves the dialog usable`, added(failed) === '' && !failed.canSave && failed.dialogOpen && !failed.importDisabled && message.test(failed.count), JSON.stringify(failed));
    if (failed.importDisabled) {
      continue;
    }
    await page.click('#local-skill-import');
    await importDone();
    ok(`${label} can be retried`, added(await read()) === 'alpha,beta,gamma', added(await read()));
  }
} finally {
  await context.close();
}
