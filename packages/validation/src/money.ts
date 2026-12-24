/**
 * Money is stored as whole fils (1 AED = 100 fils). Never use floats for money.
 */
export function aedToFils(input: string | number): number {
  const s = String(input).trim().replace(/,/g, '').replace(/^AED\s*/i, '');
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error(`Not an AED amount: "${input}"`);
  const [, neg, whole, frac = ''] = m;
  const fils = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(fils)) throw new Error(`Amount too large: "${input}"`);
  return neg ? -fils : fils;
}

/** 176000 -> "1,760" ; 176050 -> "1,760.50" */
export function formatAed(fils: number, opts: { prefix?: boolean } = {}): string {
  if (!Number.isInteger(fils)) throw new Error('fils must be a whole number');
  const neg = fils < 0;
  const abs = Math.abs(fils);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const body = whole.toLocaleString('en-US') + (frac ? '.' + String(frac).padStart(2, '0') : '');
  return (neg ? '− ' : '') + (opts.prefix ? 'AED ' : '') + body;
}
