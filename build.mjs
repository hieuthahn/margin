import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const target = 'dist';
// A loaded extension reads dist live, so a one-shot build writes elsewhere and swaps in whole.
const outdir = watch ? target : 'dist.next';
const { version: packageVersion } = JSON.parse(await readFile('package.json', 'utf8'));
const { version: manifestVersion } = JSON.parse(await readFile('src/manifest.json', 'utf8'));
if (packageVersion !== manifestVersion) {
  throw new Error(`package.json version ${packageVersion} does not match src/manifest.json version ${manifestVersion}`);
}
const staticFiles = ['manifest.json', 'panel.html', 'panel-boot.js', 'theme-boot.js', 'panel-base.css', 'panel-empty.css', 'panel-presets.css', 'panel-messages.css', 'panel-markdown.css', 'panel-thinking.css', 'panel-composer.css', 'panel-bar.css', 'panel-usage.css', 'panel-history.css', 'panel-actions.css', 'panel-menus.css', 'panel-tab.css', 'options.html', 'options.css', 'grant.html', 'grant.css'];

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await Promise.all(staticFiles.map((file) => cp(`src/${file}`, `${outdir}/${file}`)));
await cp('src/icons', `${outdir}/icons`, { recursive: true });
await cp('src/_locales', `${outdir}/_locales`, { recursive: true });
await cp('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', `${outdir}/pdf.worker.min.mjs`);
await cp('LICENSE', `${outdir}/LICENSE`);
await cp('NOTICE', `${outdir}/NOTICE`);

const sharedOptions = {
  bundle: true,
  target: 'chrome116',
  legalComments: 'none',
  logLevel: 'info',
  metafile: true,
  minifyWhitespace: true,
  minifySyntax: true,
};

const contexts = await Promise.all([
  esbuild.context({
    ...sharedOptions,
    entryPoints: { background: 'src/background.js' },
    format: 'esm',
    outdir,
  }),
  esbuild.context({
    ...sharedOptions,
    entryPoints: {
      panel: 'src/panel.js',
      options: 'src/options.js',
      grant: 'src/grant.js',
    },
    format: 'esm',
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    outdir,
  }),
  esbuild.context({
    ...sharedOptions,
    minifyWhitespace: false,
    minifySyntax: false,
    entryPoints: { readability: 'src/readability-global.js' },
    format: 'iife',
    outdir,
  }),
]);

/**
 * Find the package folder of each node_modules file the bundles pulled in.
 * @param {Array<import('esbuild').Metafile>} metafiles
 * @returns {Array<string>}
 */
function bundledPackages (metafiles) {
  const folders = metafiles.flatMap((metafile) => Object.keys(metafile.inputs))
    .map((input) => input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1])
    .filter(Boolean);

  return [...new Set([...folders, 'node_modules/pdfjs-dist'])].sort();
}

/**
 * Write the license of every bundled package into one file, since the bundles drop their license comments.
 * @param {Array<import('esbuild').Metafile>} metafiles
 * @returns {Promise<void>}
 */
async function writeThirdPartyLicenses (metafiles) {
  const sections = await Promise.all(bundledPackages(metafiles).map(async (folder) => {
    const manifest = JSON.parse(await readFile(`${folder}/package.json`, 'utf8'));
    const licenseFile = (await readdir(folder)).find((name) => /^(licen[cs]e|copying)/i.test(name));
    const text = licenseFile ? await readFile(`${folder}/${licenseFile}`, 'utf8') : `License: ${manifest.license ?? 'see package'}`;

    return `${manifest.name} ${manifest.version} (${manifest.license ?? 'unknown'})\n\n${text.trim()}`;
  }));
  await writeFile(`${outdir}/THIRD_PARTY_LICENSES.txt`, `${sections.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`);
}

if (watch) {
  await Promise.all(contexts.map((context) => context.watch()));
} else {
  const results = await Promise.all(contexts.map((context) => context.rebuild()));
  await writeThirdPartyLicenses(results.map((result) => result.metafile));
  await Promise.all(contexts.map((context) => context.dispose()));
  await rm('dist.old', { recursive: true, force: true });
  await rename(target, 'dist.old').catch(() => {});
  await rename(outdir, target);
  await rm('dist.old', { recursive: true, force: true });
}
