'use client';
import { useEffect, useRef, useState } from 'react';

type Question = { text: string; yes: string; answer: (ok: boolean) => void };
let show: ((q: Question) => void) | null = null;

/** Asks before a step that cannot be undone. Resolves to true only when the person presses the yes button. */
export function ask(text: string, yes = 'Yes, go on'): Promise<boolean> {
  return new Promise((answer) => { if (show) show({ text, yes, answer }); else answer(false); });
}

/** Put once in the page frame. The question is a dialog of our own, so it reads well on a phone and in dark mode. */
export function AskHost() {
  const [q, setQ] = useState<Question | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { show = setQ; return () => { show = null; }; }, []);
  useEffect(() => { if (q && !box.current?.open) box.current?.showModal(); }, [q]);
  if (!q) return null;
  const done = (ok: boolean) => { box.current?.close(); setQ(null); q.answer(ok); };
  // The first sentence is the question; the rest says what happens.
  const cut = q.text.indexOf('? ') + 1;
  return (
    <dialog ref={box} className="ask" aria-labelledby="ask-title" onCancel={(e) => { e.preventDefault(); done(false); }}>
      <h2 id="ask-title">{cut ? q.text.slice(0, cut) : q.text}</h2>
      {cut > 0 && <p>{q.text.slice(cut + 1)}</p>}
      <div className="row">
        <button className="btn quiet" autoFocus onClick={() => done(false)}>Cancel</button>
        <button className="btn primary" onClick={() => done(true)}>{q.yes}</button>
      </div>
    </dialog>
  );
}
