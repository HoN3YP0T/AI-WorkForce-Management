'use client';

/** "1 to 50 of 1,000" with back and next. Shows nothing when everything fits on one page. */
export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (page: number) => void }) {
  if (total <= size) return null;
  const last = Math.ceil(total / size) - 1;
  const n = (x: number) => x.toLocaleString('en-US');
  return (
    <div className="pager">
      <button className="btn quiet" disabled={page === 0} onClick={() => onPage(page - 1)}>Back</button>
      <span>{n(page * size + 1)} to {n(Math.min(total, (page + 1) * size))} of {n(total)}</span>
      <button className="btn quiet" disabled={page >= last} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}
