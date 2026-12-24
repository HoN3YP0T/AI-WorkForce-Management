// Stands in for next/navigation and next/link in the preview: the same website, in one page without a server.
import { createContext, useContext, useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';

const read = () => (location.hash.startsWith('#/') ? location.hash.slice(1) : '/overview');
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
window.addEventListener('popstate', tell);
window.addEventListener('hashchange', tell);

type Options = { scroll?: boolean };
function go(href: string, how: 'pushState' | 'replaceState', o?: Options) {
  const to = href.startsWith('?') ? read().split('?')[0] + href : href;
  if (to === read()) return;
  history[how](null, '', '#' + to);
  tell();
  if (o?.scroll !== false) window.scrollTo(0, 0);
}
const router = {
  push: (href: string, o?: Options) => go(href, 'pushState', o),
  replace: (href: string, o?: Options) => go(href, 'replaceState', o),
  back: () => history.back(), forward: () => history.forward(), refresh: () => undefined, prefetch: () => undefined,
};

export const useHere = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, read);
export const Params = createContext<Record<string, string>>({});
export const useRouter = () => router;
export const usePathname = () => useHere().split('?')[0]!;
export const useParams = <T,>() => useContext(Params) as T;
export function useSearchParams() {
  const search = useHere().split('?')[1] ?? '';
  return useMemo(() => new URLSearchParams(search), [search]);
}
export function redirect(href: string): never { router.replace(href); throw new Error('redirect'); }

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string; children?: ReactNode; prefetch?: boolean; replace?: boolean; scroll?: boolean };
export default function Link({ href, prefetch: _p, replace, scroll, onClick, ...rest }: LinkProps) {
  const inside = href.startsWith('/') || href.startsWith('?');
  return (
    <a {...rest} href={inside ? '#' + href : href} onClick={(e) => {
      onClick?.(e);
      if (!inside || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      go(href, replace ? 'replaceState' : 'pushState', { scroll });
    }} />
  );
}
