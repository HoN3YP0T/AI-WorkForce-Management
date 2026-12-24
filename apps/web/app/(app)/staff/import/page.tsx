'use client';
import Link from 'next/link';
import { useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import { importStaff } from '@workforce/api';
import { IMPORT_COLUMNS, checkImportSheet, formatAed, type ImportRow } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

type Problem = { row: number; message: string };

/** Step 1 choose file, step 2 check, step 3 confirm. All rows go in, or none. */
export default function ImportPage() {
  const p = useProfile();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [done, setDone] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  if (!can(p, 'owner', 'hr')) return <p className="muted">Only the owner and HR can import staff.</p>;

  async function template() {
    await writeXlsxFile([IMPORT_COLUMNS.map((c) => ({ value: c, fontWeight: 'bold' as const }))]).toFile('workforce-staff-import.xlsx');
  }

  async function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setDone(null);
    setFileName(file.name);
    try {
      const sheet = (await readSheet(file)) as unknown as unknown[][];
      const res = checkImportSheet(sheet);
      setRows(res.rows);
      setProblems(res.errors);
    } catch {
      setRows([]);
      setProblems([{ row: 1, message: 'This file could not be read. Use an Excel .xlsx file.' }]);
    }
  }

  async function confirm() {
    setBusy(true);
    try {
      const res = await importStaff(supabase(), rows, fileName);
      if (res.errors.length) {
        // Database row numbers count from the first staff row; Excel rows start at 2.
        setProblems(res.errors.map((x) => ({ row: x.row + 1, message: x.message })));
      } else {
        setDone(res.imported);
        setRows([]);
      }
    } catch (x) {
      setProblems([{ row: 0, message: x instanceof Error ? x.message : String(x) }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/staff">Staff</Link></p>
          <h1>Import from Excel</h1>
          <p>Fill the template, one person per row. Nothing is saved until every row is right.</p>
        </div>
        <button className="btn plain" onClick={template}>Download template</button>
      </div>

      <div className="card">
        <label className="field" style={{ maxWidth: 420 }}>
          Excel file (.xlsx)
          <input type="file" accept=".xlsx" onChange={choose} />
        </label>
        <p className="muted" style={{ fontSize: 14 }}>
          Needed: Staff no, Full name, Phone, Job, Joined on, Basic salary (AED). Dates like 14/03/2027. Jobs must match the job list.
        </p>

        {done !== null && <p className="ok">{done} staff added. <Link href="/staff">See staff</Link></p>}

        {problems.length > 0 && (
          <>
            <h2 className="warn" style={{ marginTop: 20 }}>{problems.length === 1 ? '1 thing to fix' : `${problems.length} things to fix`}</h2>
            <p className="muted">Fix these in the Excel file and choose it again. Nothing was saved.</p>
            <ul>{problems.map((x, i) => <li key={i}>{x.row > 0 ? `Row ${x.row}: ` : ''}{x.message}</li>)}</ul>
          </>
        )}

        {rows.length > 0 && problems.length === 0 && (
          <>
            <h2 style={{ marginTop: 20 }}>{rows.length} staff ready to add</h2>
            <div className="scroll">
              <table className="list">
                <thead><tr><th>Staff no</th><th>Name</th><th>Job</th><th>Phone</th><th className="num">Basic</th><th className="num">Allowances</th></tr></thead>
                <tbody>
                  {rows.slice(0, 50).map((r) => (
                    <tr key={r.staff_no}>
                      <td>{r.staff_no}</td><td>{r.full_name}</td><td>{r.job}</td><td>{r.phone}</td>
                      <td className="num">{formatAed(r.basic_fils)}</td><td className="num">{formatAed(r.allowances_fils ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > 50 && <p className="muted">Showing the first 50.</p>}
            <button className="btn dark" style={{ marginTop: 16 }} disabled={busy} onClick={confirm}>Add {rows.length} staff</button>
          </>
        )}
      </div>
    </>
  );
}
