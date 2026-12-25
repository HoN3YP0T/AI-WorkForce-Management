/** The small sign of the program, in the colours of the option in use. */
export function Mark({ size, className, style }: { size?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" style={{ background: 'var(--on-hi)', ...style }}>
      <path fill="var(--low)" opacity="0.6" d="M60 560h230v464H60zM742 470h190v554H742zM900 640h124v384H900zM0 700h100v324H0z" />
      <path fill="var(--sign)" d="M496 100h23v142h-23z" /><rect fill="var(--sign)" x="317" y="228" width="364" height="88" rx="17" />
      <rect fill="#fff" x="252" y="307" width="528" height="740" rx="20" />
      <path fill="var(--on-hi)" d="M320 387h71v88h-71zM439 387h71v88h-71zM559 387h71v88h-71zM320 535h71v88h-71zM439 535h71v88h-71zM559 535h71v88h-71zM320 682h71v88h-71zM439 682h71v88h-71zM559 682h71v88h-71zM320 830h71v88h-71zM439 830h71v88h-71z" />
      <path fill="var(--on-hi)" opacity="0.2" d="M686 307h94v717h-94zM559 830h71v88h-71z" />
    </svg>
  );
}
