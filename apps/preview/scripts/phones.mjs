// Builds the two phone apps for the browser, from a copy, so the Android apps themselves are not touched.
// PHONES_DIR keeps the copy (and its installed packages) between runs. Usage: node scripts/phones.mjs [admin] [employee]
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = path.resolve(import.meta.dirname, '..');
const repo = path.resolve(here, '../..');
const copy = path.resolve(process.env.PHONES_DIR ?? path.join(here, '.phones'));
const apps = process.argv.slice(2).length ? process.argv.slice(2) : ['admin', 'employee'];
const skip = /(^|\/)(node_modules|dist|\.expo|\.next|android)(\/|$)/;
const put = (from, to) => fs.cpSync(path.join(repo, from), path.join(copy, to ?? from), { recursive: true, filter: (f) => !skip.test(path.relative(repo, f)) });

const fresh = !fs.existsSync(path.join(copy, 'node_modules'));
if (fresh) for (const f of ['package.json', 'pnpm-lock.yaml', '.npmrc', 'tsconfig.base.json']) put(f);
for (const d of ['api', 'i18n', 'mobile', 'tokens', 'validation']) { fs.rmSync(path.join(copy, 'packages', d, 'src'), { recursive: true, force: true }); put(`packages/${d}`); }
fs.rmSync(path.join(copy, 'phone'), { recursive: true, force: true });
fs.cpSync(path.join(here, 'phone'), path.join(copy, 'phone'), { recursive: true });
execFileSync('node', ['--input-type=module', '-e', `import { stripTypeScriptTypes } from 'node:module'; import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(path.join(copy, 'phone/client.js'))}, stripTypeScriptTypes(fs.readFileSync(${JSON.stringify(path.join(here, 'src/client.ts'))}, 'utf8')));`], { stdio: ['ignore', 'inherit', 'ignore'] });
for (const a of ['admin', 'employee']) {
  for (const d of ['app', 'components', 'lib']) fs.rmSync(path.join(copy, 'apps', a, d), { recursive: true, force: true });
  put(`apps/${a}`);
  const p = path.join(copy, 'apps', a);
  const config = path.join(p, 'app.config.ts');
  fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace("platforms: ['android']", "platforms: ['android', 'web'], web: { bundler: 'metro', output: 'single' }").replace(/'expo-router',/, "['expo-router', { asyncRoutes: false }],"));
  // The settings of the Android app are not in a browser copy; here phones can ring.
  const layout = path.join(p, 'app/(app)/_layout.tsx');
  fs.writeFileSync(layout, fs.readFileSync(layout, 'utf8').replace('!!Constants.expoConfig?.extra?.push', 'true'));
  fs.writeFileSync(path.join(p, 'metro.config.js'), "module.exports = require('../../phone/metro.cjs')(__dirname);\n");
  const pkg = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8'));
  Object.assign(pkg.dependencies, { 'react-dom': pkg.dependencies.react, 'react-native-web': '^0.22.0' });
  fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify(pkg, null, 2));
}
// Also after a package was added to one of the apps.
const missing = ['admin', 'employee'].some((a) => Object.keys(JSON.parse(fs.readFileSync(path.join(copy, 'apps', a, 'package.json'), 'utf8')).dependencies)
  .some((n) => !n.startsWith('@workforce/') && ![copy, path.join(copy, 'apps', a)].some((d) => fs.existsSync(path.join(d, 'node_modules', n)))));
if (fresh || missing) {
  fs.writeFileSync(path.join(copy, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n  - packages/*\n');
  execFileSync('pnpm', ['install', '--no-frozen-lockfile'], { cwd: copy, stdio: 'inherit' });
}

const env = { ...process.env, EXPO_NO_TELEMETRY: '1', CI: '1' };
await Promise.all(apps.map((a) => new Promise((ok, no) => {
  const out = path.join(here, 'dist', '.expo-' + a);
  fs.rmSync(out, { recursive: true, force: true });
  execFile('npx', ['expo', 'export', '--platform', 'web', '--output-dir', out, '--clear'], { cwd: path.join(copy, 'apps', a), env, maxBuffer: 1e8 }, (e, so, se) => {
    if (e) return no(new Error(`${a}: ${(so + se).split('\n').slice(-30).join('\n')}`));
    console.log(a, 'built');
    ok();
  });
})));
