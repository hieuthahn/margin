import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['site/dist/**', 'site/.media/**', 'dist*/**', 'safari-app/**', 'notes/**', '.worktrees/**', '.claude/**', '.impeccable/**', 'tests/e2e/out/**', 'tests/e2e/.dist-allsites/**', 'tests/e2e/firefox/.ext/**', 'tests/e2e/firefox/.ported/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.webextensions },
    },
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
  {
    files: ['*.mjs', 'tests/**', 'native-host/**'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['tests/e2e/firefox/**'],
    languageOptions: {
      globals: { ChromeUtils: 'readonly', Services: 'readonly', Cc: 'readonly', Ci: 'readonly', gBrowser: 'readonly', SidebarController: 'readonly' },
    },
  },
];
