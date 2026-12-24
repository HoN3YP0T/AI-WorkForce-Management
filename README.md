# AI Workforce Management

A staff management system for companies that supply staff to hotels and other sites in the UAE and the Gulf. One database, a website for the office, and two Android apps.

**Status:** in development, not ready for live use. The product name, "Workforce Ops" and "MyWorkforce" are placeholders.

## What works today

| Area | What it does |
| --- | --- |
| Today | A live control screen for every hotel: people at work hour by hour against what is needed, who is not there, empty places, the next 7 days |
| Replacements | When someone is late or cannot come, the best free person is one tap away and gets the rest of the shift |
| Roster | Weekly roster per hotel, copy last week, quick staffing, suggested people for an empty place, open shifts, and every empty place for up to 14 days filled in one step |
| Attendance | Clock in and out with location and selfie, also without internet; corrections and hotel sign-off |
| Requests | Leave, salary advances, duty swaps and time fixes, with the effect shown before approving |
| Invoices | Rates for each hotel and job, monthly invoices with VAT from attendance hours, payments and credit notes |
| Pay | Monthly payroll with checks, payslips, corrections, and pay rules kept as dated settings |
| Staff | Records, documents with expiry alerts, Excel import, letters, messages, staff ID code |
| Staff app | The shift, directions, clock in, "I am late", "I cannot come", confirm all duties, extra shifts, pay and leave |
| Access | Roles with row-level rules in the database, two-step login for owner, HR and accountant, change history |

## Built for 100 to 1,000 staff

One operator can run about 40 hotels from one screen:

- Today: everything that needs someone, in the order it is urgent
- Roster: the week at every hotel on one board, all empty places filled by the rules (right job, valid papers, 10 hours of rest, weekly hours, leave), and all duties sent in one step
- Attendance: only the people who need attention, across every hotel, and all hotels signed off in one step
- Requests: everything within the rules is approved together; only the rest needs a decision
- Invoices: every hotel's month issued in one step
- Search: any person, hotel or task from any page with Ctrl K
- Staff, documents and salaries: searched and shown a page at a time
- Messages: to everyone, a job, a hotel or any picked group

`supabase/seed_large.sql` loads 1,000 made-up staff and 40 hotels to try this.

## Look

The website and both apps share one look: a hotel skyline on a blue sky.

- On Today, each hour is a tower as tall as the number of people on the roster. Its lit windows are the people at work, and dashed floors are empty places.
- In the staff app, the sky follows the shift: morning, day, evening or night.
- Colours, letters and drawings live in `packages/tokens`, the app parts in `packages/mobile`, and the website styles in `apps/web/app/globals.css`.
- The pictures in `design/` show an earlier look. They are kept for the layout only.

## Being added

- Separate data for each customer company
- A portal for client hotels, and e-invoicing through an accredited provider
- Salary bank file (WPS), push alerts and more languages

See [docs/PLAN.md](docs/PLAN.md) for the plan and [docs/SETUP.md](docs/SETUP.md) to run it.

## Folders

| Folder | Contents |
| --- | --- |
| `apps/web` | Office website (Next.js) |
| `apps/admin` | Office phone app (Expo, Android) |
| `apps/employee` | Staff phone app (Expo, Android) |
| `packages` | Shared code: database calls, checks, texts, colours, phone parts |
| `supabase` | Database migrations, access rules, tests and made-up sample data |
| `design` | Original screen designs |

All names, hotels and amounts in the designs and sample data are made up.
