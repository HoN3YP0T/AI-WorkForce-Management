import Link from 'next/link';

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

/** One person in a list: initials, name and a short line under it. */
export function Person({ name, href, children }: { name: string; href?: string; children?: React.ReactNode }) {
  return (
    <span className="person">
      <span className="av" aria-hidden="true">{initials(name)}</span>
      <span>{href ? <Link href={href}>{name}</Link> : <b>{name}</b>}{children && <span className="sub">{children}</span>}</span>
    </span>
  );
}
