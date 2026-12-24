import type { SupabaseClient } from '@supabase/supabase-js';

type Db = SupabaseClient;

/** The page hotel security opens when they scan a staff ID. `site` is the website's own address. */
export const idCheckUrl = (site: string, code: string) => `${site.replace(/\/+$/, '')}/id/${code}`;

export type IdCode = { code: string; refresh_at: string };
export type IdCheck = {
  valid: boolean;
  reason?: 'unknown' | 'old' | 'left';
  full_name?: string;
  staff_no?: number;
  job?: string;
  duty?: { hotel: string; starts_at: string; ends_at: string } | null;
  checked_at?: string;
};
export type MyCard = { id: string; full_name: string; staff_no: number; photo_path: string | null; job_roles: { name: string } | null };

/** The signed-in staff member's current code (changes every 30 seconds). */
export async function myIdCode(db: Db): Promise<IdCode> {
  const { data, error } = await db.rpc('my_id_code');
  if (error) throw new Error(error.message);
  return data as IdCode;
}

/** What security sees after scanning. Works without logging in. */
export async function checkStaffId(db: Db, code: string): Promise<IdCheck> {
  const { data, error } = await db.rpc('check_staff_id', { p_code: code });
  if (error) throw new Error(error.message);
  return data as IdCheck;
}

/** The staff member's own record, for the card. */
export async function myCard(db: Db): Promise<MyCard | null> {
  const { data, error } = await db.from('employees').select('id, full_name, staff_no, photo_path, job_roles(name)').eq('status', 'active').limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as MyCard | null;
}

/** A short-lived link to an ID photo. */
export async function idPhotoLink(db: Db, path: string): Promise<string> {
  const { data, error } = await db.storage.from('staff-documents').createSignedUrl(path, 3600);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

/** Saves a new ID photo for a staff member (owner and HR). */
export async function setIdPhoto(db: Db, employeeId: string, body: ArrayBuffer | Blob, contentType: string): Promise<string> {
  const ext = contentType.includes('png') ? 'png' : 'jpg';
  const path = `${employeeId}/id-photo-${Date.now()}.${ext}`;
  const up = await db.storage.from('staff-documents').upload(path, body, { contentType });
  if (up.error) throw new Error(up.error.message);
  const { error } = await db.from('employees').update({ photo_path: path }).eq('id', employeeId);
  if (error) throw new Error(error.message);
  return path;
}
