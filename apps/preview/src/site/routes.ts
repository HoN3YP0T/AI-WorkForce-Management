import type { ComponentType } from 'react';

export { Params, useHere } from './nav';

const pages = import.meta.glob('../../../web/app/**/page.tsx', { eager: true, import: 'default' }) as Record<string, ComponentType>;
const table = Object.entries(pages).map(([file, page]) => {
  const route = file.replace(/^.*\/web\/app/, '').replace(/\/page\.tsx$/, '');
  const names: string[] = [];
  const pattern = new RegExp('^' + (route.replace('/(app)', '') || '/').replace(/\[(\w+)\]/g, (_, n: string) => { names.push(n); return '([^/]+)'; }) + '$');
  return { page, pattern, names, inside: route.startsWith('/(app)') };
}).sort((a, b) => a.names.length - b.names.length);   // /staff/new before /staff/[id]

export function match(path: string) {
  for (const r of table) {
    const m = r.pattern.exec(path);
    if (m) return { page: r.page, inside: r.inside, params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])) };
  }
  return null;
}
