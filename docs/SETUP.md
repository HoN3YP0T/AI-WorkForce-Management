# Setup

## Run the tests (no Supabase account needed)

1. Install Node 22+, pnpm 10 and PostgreSQL 16+ (server binaries).
2. `pnpm install`
3. `scripts/test-db.sh start` starts a local PostgreSQL on port 54329 (not as root).
4. `pnpm test` runs the shared checks and the database tests. `pnpm typecheck` checks the types.

The database tests load `supabase/tests/supabase-shim.sql` first. It copies the small part of Supabase the rules use, so the real migrations and access rules are tested on plain PostgreSQL. Never run it on a real Supabase project.

## Everything in one page (no Supabase account needed)

```
pnpm --filter @workforce/preview build
```

This puts the real website and both phone apps in `apps/preview/dist/page`, with 1,000 made-up staff and 40 made-up hotels. The migrations and access rules run inside the browser. It always starts on Thursday 24 December, 17:30 Dubai time, and keeps nothing after the page is closed.

- Open it from any plain web host, for example `npx serve apps/preview/dist/page`. It does not open as a file from disk.
- The first build takes several minutes, because it installs a browser copy of the two apps in `apps/preview/.phones`. After a change to the website only, run `node scripts/build.mjs site` in `apps/preview`; after a change to an app, `node scripts/phones.mjs` and then `node scripts/build.mjs phones`; after a change in `supabase/`, `node scripts/data.mjs` and then `node scripts/build.mjs data`.
- The browser stand-ins for the camera, the location and Supabase are in `apps/preview/phone` and `apps/preview/src`. Put no real staff in it: everyone who can open the page can read all its data.

## Supabase

1. Create a new Supabase project for this product.
2. Apply `supabase/migrations/*.sql` in order (`supabase db push`).
3. Auth settings: email sign-up on with "Confirm email", minimum password 8, phone sign-up off, TOTP two-step on.
   - Site URL: the website address. Redirect URLs: `<site>/login` and `<site>/auth/reset`.
   - Email links: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` to confirm, and the same with `type=recovery` to reset.
   - Set your own email sender (SMTP) before staff sign up in numbers.
4. Make the first owner once, in the SQL editor:
   ```sql
   insert into staff_invites (email, role, full_name) values ('<owner email>', 'owner', '<owner name>');
   ```
   The owner then opens the website, chooses "First time? Create account", confirms the email and sets up the two-step code.

## Sample data (testing only)

Run in this order: `seed.sql`, `seed_phase2.sql`, `seed_phase3.sql`, `seed_phase4.sql`, `seed_demo.sql` in `supabase/`. Everything in them is made up. Never load them into a live database. For the full size (1,000 staff, 40 hotels), load `seed_large.sql` after them. Once an owner login exists, `seed_automatic.sql` turns every automatic part on and lets it work once.

The automatic part runs every 5 minutes with `pg_cron` (`select public.auto_run()`). It needs one active owner login and works in that owner's name.

## Website

```
cd apps/web
cp ../../.env.example .env.local   # fill in the two NEXT_PUBLIC_ values
pnpm dev                           # http://localhost:3000
```

## Phone apps

```
cd apps/employee   # or apps/admin
# put the EXPO_PUBLIC_ values from .env.example in .env
pnpm start
```

The Android app ids in each `app.config.ts` (`app.workforce.staff`, `app.workforce.office`) are placeholders. Set the final ones before the first store release, because they cannot change later.
