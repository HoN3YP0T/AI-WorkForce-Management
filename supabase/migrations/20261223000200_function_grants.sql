-- Supabase gives anon and authenticated EXECUTE on every new function in public.
-- Take it back where it is not needed (found by the Supabase security advisor).

-- Trigger functions: never called directly.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.employee_left_disables_login() from public, anon, authenticated;
revoke execute on function public.write_audit() from public, anon, authenticated;
revoke execute on function public.guard_profile_update() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
revoke execute on function public.audit_log_is_append_only() from public, anon, authenticated;

-- Role helpers: needed by signed-in users' access rules only. They tell a user
-- only their own role and staff record, never anyone else's.
revoke execute on function public.my_role() from anon;
revoke execute on function public.my_employee_id() from anon;
revoke execute on function public.staff_can(public.app_role[]) from anon;
revoke execute on function public.import_staff(jsonb, text) from anon;
