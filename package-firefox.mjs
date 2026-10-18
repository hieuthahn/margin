import { execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';

const FIREFOX_ID = (await readFile('native-host/extension-id.txt', 'utf8')).split('\n').find((line) => line.includes('@')).trim();
const stage = 'dist-firefox';

execFileSync('node', ['build.mjs'], { stdio: 'inherit' });
await rm(stage, { recursive: true, force: true });
await cp('dist', stage, { recursive: true });
const manifest = JSON.parse(await readFile(`${stage}/manifest.json`, 'utf8'));
const { side_panel: sidePanel, key, minimum_chrome_version: minimumChrome, ...rest } = manifest;
const firefox = {
  ...rest,
  // Firefox refuses identity as an optional permission and grants it without a prompt.
  permissions: [...rest.permissions.filter((permission) => permission !== 'sidePanel'), 'identity'],
  optional_permissions: rest.optional_permissions.filter((permission) => permission !== 'identity'),
  background: { scripts: [rest.background.service_worker], type: 'module' },
  // Firefox never hands an extension a combination the browser already uses, and Command+E stayed dead in Zen.
  commands: { ...rest.commands, 'toggle-sidebar': { ...rest.commands['toggle-sidebar'], suggested_key: { default: 'Alt+Shift+M' } } },
  sidebar_action: { default_panel: sidePanel.default_path, default_title: rest.action.default_title, default_icon: rest.action.default_icon, open_at_install: false },
  browser_specific_settings: { gecko: { id: FIREFOX_ID, strict_min_version: '140.0', data_collection_permissions: { required: ['none'] } } },
};
await writeFile(`${stage}/manifest.json`, `${JSON.stringify(firefox, null, 2)}\n`);
if (!process.argv.includes('--no-zip')) {
  const archive = `margin-firefox-${firefox.version}.zip`;
  await rm(archive, { force: true });
  execFileSync('zip', ['-qrX', `../${archive}`, '.'], { cwd: stage, stdio: 'inherit' });
  console.log(`${archive} ready for addons.mozilla.org`);
}
