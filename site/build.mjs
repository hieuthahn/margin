import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = import.meta.dirname;
const dist = join(root, 'dist');
const read = (name) => readFileSync(join(root, name), 'utf8');
const content = (name) => JSON.parse(read(`content/${name}.json`));
const template = (name) => read(`templates/${name}.html`);
const sections = ['hero', 'film', 'skills', 'context', 'settings', 'close'].map(template).join('\n');
const page = template('page').replace('{{sections}}', sections);
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'assets'), join(dist, 'assets'), { recursive: true });
const media = join(root, '.media');
if (existsSync(media)) cpSync(media, join(dist, 'media'), { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: { site: 'scripts/main.js', styles: 'styles/site.css' },
  bundle: true,
  minify: true,
  outdir: dist,
});
for (const lang of ['vi', 'en']) {
  const copy = content(lang);
  const demos = copy.order.map((id) => {
    const demo = content(`${lang}/${id}`);
    return { shortLabel: demo.label, ...demo };
  });
  const { commands, sources, actions, reveal, zoom: zoomLabel } = copy;
  const examplesJson = JSON.stringify({ demos, commands, sources, actions, reveal, zoomLabel }).replaceAll(
    '<',
    '\\u003c',
  );
  const values = { ...copy, demos, examplesJson };
  const html = page.replace(/{{([\w.]+)}}/g, (_, key) => {
    const value = key.split('.').reduce((item, part) => item[part], values);
    if (typeof value !== 'string') throw new Error(`Missing ${lang} copy for ${key}`);
    return value;
  });
  writeFileSync(join(dist, `${lang}.html`), html);
  if (lang === 'vi') writeFileSync(join(dist, 'index.html'), html);
}
