// Puts the preview together in dist/page: the website, both phone apps and the data, as plain files for any web host.
// Order: node scripts/data.mjs, node scripts/phones.mjs, node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';

const here = path.resolve(import.meta.dirname, '..');
const repo = path.resolve(here, '../..');
const dist = path.join(here, 'dist'), out = path.join(dist, 'page');
const web = path.join(repo, 'apps/web');
const only = new Set(process.argv.slice(2));   // site, phones, shell, data; nothing means all
const want = (n) => !only.size || only.has(n);
fs.mkdirSync(out, { recursive: true });

const frame = ({ title, head = '', body = '<div id="root"></div>', run, start = '' }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title><meta name="viewport" content="width=device-width, initial-scale=1">${head}</head>
<body>${body}<script src="../boot.js" data-run="${run}"${start}></script></body></html>
`;
const bundle = (entry, dir, file, format, more = {}) => build({
  root: here, configFile: false, logLevel: 'warn', publicDir: false, oxc: { jsx: { runtime: 'automatic', development: false } }, ...more,
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_SUPABASE_URL': '""', 'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '""', ...more.define },
  build: { outDir: dir, emptyOutDir: false, target: 'es2022', cssCodeSplit: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 9000,
    rolldownOptions: { input: path.join(here, entry), output: { format, entryFileNames: file, assetFileNames: '[name][extname]', codeSplitting: false } } },
});

// The website's own versions of the packages, wherever they were installed.
const fromWeb = (p) => [web, repo].map((d) => path.join(d, 'node_modules', p)).find((d) => fs.existsSync(d));

if (want('site')) {
  const dir = path.join(out, 'site');
  fs.rmSync(dir, { recursive: true, force: true });
  await bundle('src/site/main.tsx', dir, 'site.js', 'iife', {
    resolve: { alias: [
      { find: '@/lib/supabase', replacement: path.join(here, 'src/client.ts') },
      { find: /^@\//, replacement: web + '/' },
      { find: 'next/link', replacement: path.join(here, 'src/site/nav.tsx') },
      { find: 'next/navigation', replacement: path.join(here, 'src/site/nav.tsx') },
      ...['api', 'tokens', 'validation'].map((p) => ({ find: `@workforce/${p}`, replacement: path.join(repo, `packages/${p}/src/index.ts`) })),
      ...['react', 'react-dom', 'write-excel-file', 'read-excel-file', '@supabase/supabase-js'].map((p) => ({ find: new RegExp(`^${p}(?=/|$)`), replacement: fromWeb(p) })),
    ] },
  });
  const js = path.join(dir, 'site.js');
  fs.writeFileSync(js, fs.readFileSync(js, 'utf8').replaceAll('/workforce-ops-icon.svg', 'workforce-ops-icon.svg'));
  const css = fs.readdirSync(dir).find((f) => f.endsWith('.css'));
  fs.renameSync(path.join(dir, css), path.join(dir, 'site.css'));
  fs.copyFileSync(path.join(web, 'public/workforce-ops-icon.svg'), path.join(dir, 'workforce-ops-icon.svg'));
  fs.writeFileSync(path.join(dir, 'index.html'), frame({ title: 'Office website', head: '<link rel="stylesheet" href="../fonts.css"><link rel="stylesheet" href="site.css">', run: 'site/site.js' }));
}

if (want('phones')) for (const [app, name, title] of [['admin', 'office', 'Office phone app'], ['employee', 'staff', 'Staff phone app']]) {
  const from = path.join(dist, '.expo-' + app), dir = path.join(out, name), pics = path.join(out, 'a');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(pics, { recursive: true });
  const js = path.join(from, '_expo/static/js/web');
  const code = fs.readFileSync(path.join(js, fs.readdirSync(js)[0]), 'utf8').replace(/"\/assets\/([^"]+)"/g, (_, f) => {
    const m = /\.([0-9a-f]{32})(@\dx)?\.(\w+)$/.exec(f), file = `${m[1]}${(m[2] ?? '').replace('@', '-')}.${m[3]}`;
    fs.copyFileSync(path.join(from, 'assets', f), path.join(pics, file));
    return `(window.preview.base+"a/${file}")`;
  });
  if (/"\/assets\//.test(code)) throw new Error(`${name}: an asset address was missed`);
  fs.writeFileSync(path.join(dir, 'app.js'), code);
  const reset = /<style id="expo-reset">[\s\S]*?<\/style>/.exec(fs.readFileSync(path.join(from, 'index.html'), 'utf8'))[0];
  fs.writeFileSync(path.join(dir, 'index.html'), frame({ title, head: reset + '<style>* { scrollbar-width: none; }</style>', run: `${name}/app.js`, start: ' data-path="/"' }));
}

if (want('data')) {
  fs.rmSync(path.join(out, 'data'), { recursive: true, force: true });
  fs.cpSync(path.join(dist, 'data'), path.join(out, 'data'), { recursive: true });
}

if (want('shell')) {
  const sizes = Object.fromEntries(['engine', 'files', 'start', 'crypto'].map((n) => [n, fs.statSync(path.join(dist, 'data', n + '.wasm')).size]));
  await Promise.all([
    bundle('src/boot.ts', out, 'boot.js', 'iife'),
    bundle('src/shell.ts', out, 'shell.js', 'es', { define: { SIZES: JSON.stringify(sizes) } }),
    bundle('src/worker.ts', out, 'worker.js', 'es'),
  ]);
  for (const f of ['pglite.wasm', 'pglite.data', 'initdb.wasm']) fs.rmSync(path.join(out, f), { force: true });   // smaller copies are in data/
  fs.mkdirSync(path.join(out, 'f'), { recursive: true });
  for (const [n, w] of [['500Medium', 500], ['600SemiBold', 600], ['700Bold', 700], ['800ExtraBold', 800]]) fs.copyFileSync(path.join(repo, `node_modules/@expo-google-fonts/figtree/${n}/Figtree_${n}.ttf`), path.join(out, `f/figtree-${w}.ttf`));
  const css = fs.readFileSync(path.join(here, 'src/shell.css'), 'utf8');
  fs.writeFileSync(path.join(out, 'shell.css'), css);
  fs.writeFileSync(path.join(out, 'fonts.css'), css.split('\n').filter((l) => l.startsWith('@font-face')).join('\n'));
  fs.copyFileSync(path.join(here, 'index.html'), path.join(out, 'index.html'));
}

const all = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
console.log(`${all.length} files, ${(all.reduce((a, f) => a + fs.statSync(path.join(f.parentPath, f.name)).size, 0) / 1e6).toFixed(1)} MB`);
