# AI Workforce Management

A staff management system for companies that supply staff to hotels and other sites in the UAE and the Gulf. One database, a website for the office, and two Android apps.

**Status:** in development, not ready for live use. The product name, "Workforce Ops" and "MyWorkforce" are placeholders.

## What works today

| Area | What it does |
| --- | --- |
| Today | Places filled, who has not arrived, requests waiting and documents to renew, per hotel |
| Roster | Weekly roster per hotel, copy last week, quick staffing, suggested people for an empty place, open shifts |
| Attendance | Clock in and out with location and selfie, also without internet; corrections and hotel sign-off |
| Requests | Leave, salary advances, duty swaps and time fixes, with the effect shown before approving |
| Pay | Monthly payroll with checks, payslips, corrections, and pay rules kept as dated settings |
| Staff | Records, documents with expiry alerts, Excel import, letters, messages, staff ID code |
| Access | Roles with row-level rules in the database, two-step login for owner, HR and accountant, change history |

## Being added

- Built and tested for 1,000 staff and about 40 sites
- Separate data for each customer company
- All-sites views, so one operator can run every hotel from one screen
- Client contracts, invoices and a client portal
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
