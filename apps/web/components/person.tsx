import { hueFor } from '@workforce/tokens';
import Link from 'next/link';

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

/** Initials in a circle. The colour goes with the name, so a person is easy to spot again. */
export function Av({ name, size }: { name: string; size?: number }) {
  return <span className={`av ${hueFor(name)}`} style={size ? { width: size, height: size, fontSize: size * 0.35 } : undefined} aria-hidden="true">{initials(name)}</span>;
}

/** One person in a list: initials, name and a short line under it. */
export function Person({ name, href, children }: { name: string; href?: string; children?: React.ReactNode }) {
  return (
    <span className="person">
      <Av name={name} />
      <span>{href ? <Link href={href}>{name}</Link> : <b>{name}</b>}{children && <span className="sub">{children}</span>}</span>
    </span>
  );
}
