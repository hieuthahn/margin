import { execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';

const stage = 'dist-safari';
const project = 'safari-app';
const SAFARI_MISSING = ['sidePanel', 'identity', 'nativeMessaging', 'tabGroups', 'favicon'];

execFileSync('node', ['build.mjs'], { stdio: 'inherit' });
await rm(stage, { recursive: true, force: true });
await cp('dist', stage, { recursive: true });
const manifest = JSON.parse(await readFile(`${stage}/manifest.json`, 'utf8'));
const { side_panel: sidePanel, key, minimum_chrome_version: minimumChrome, ...rest } = manifest;
const safari = {
  ...rest,
  commands: { 'toggle-sidebar': { ...rest.commands._execute_action, description: '__MSG_commandToggle__' } },
  permissions: rest.permissions.filter((permission) => !SAFARI_MISSING.includes(permission)),
  optional_permissions: rest.optional_permissions.filter((permission) => !SAFARI_MISSING.includes(permission)),
  background: { service_worker: rest.background.service_worker },
  browser_specific_settings: { safari: { strict_min_version: '18.0' } },
};
await writeFile(`${stage}/manifest.json`, `${JSON.stringify(safari, null, 2)}\n`);
execFileSync('xcrun', ['safari-web-extension-converter', stage, '--project-location', project, '--app-name', 'Margin', '--bundle-identifier', 'com.hieuthahn.Margin', '--macos-only', '--swift', '--no-open', '--no-prompt', '--force'], { stdio: 'inherit' });
if (!process.argv.includes('--no-build')) {
  execFileSync('xcodebuild', ['-project', `${project}/Margin/Margin.xcodeproj`, '-scheme', 'Margin', '-configuration', 'Debug', '-derivedDataPath', `${project}/build`, 'CODE_SIGN_IDENTITY=-', 'build'], { stdio: 'inherit' });
  console.log(`Open ${project}/build/Build/Products/Debug/Margin.app once, then enable Margin in Safari > Settings > Extensions.`);
}
