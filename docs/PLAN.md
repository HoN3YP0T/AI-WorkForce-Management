# Product plan

24 December 2026

The product is built on the working system in this repository: its features stay, the look is its own (a blue city skyline), and this plan is what gets added.

## What to build

One system for companies that place workers at client sites: hotels, offices, malls and events. It fills the shift, proves who worked, gets the client to approve the hours, then produces both the invoice and the payroll from those same hours.

- **First buyer:** owners of UAE staffing, cleaning, security and hospitality supply firms, then the wider Gulf.
- **Size:** 100 to 1,000 staff per company, run by a small office team.
- **Promise to the buyer:** every approved hour gets billed and paid once, with no retyping.

## How it stays easy at 1,000 staff

The operator handles exceptions. The system handles everything that already passes the rules.

1. **Decisions, not lists.** Today shows only what needs a person, across all sites, with a suggested answer and other options.
2. **Routine work in one step.** Requests with no staffing, limit or pay problem are approved together.
3. **The week plans itself.** It starts from last week, leave, days off, skills and hour limits. The operator solves only the gaps.
4. **Pay is checked by exception.** Every salary is checked against attendance, rules and last month. Problems are grouped by cause and fixed per group.
5. **Any group in seconds.** Search 1,000 people, pick all matches, then message, move or ask for documents once.
6. **Safe to be fast.** Changes can be undone until they reach the bank or a client, and every change is recorded.

## What competitors offer

The global shift apps are cheap and polished but stop before client billing. The UAE systems cover billing and payroll but hide their prices.

| Product | Strong at | Listed price | What it leaves open |
| --- | --- | --- | --- |
| [Connecteam](https://connecteam.com/pricing/?hub=hr) | Clock-in, chat, forms, training | Free to 10 users; $29 to $99 a month per hub for the first 30 users | [No client billing](https://firsthr.app/compare/time-tracking/staffing-agency-scheduling-software); a rival's review found [no offline mode](https://clockify.me/reviews/connecteam-review) |
| [Deputy](https://www.deputy.com/pricing) | Auto-scheduling, demand forecasts, labour law checks | $5, $6.50 or $9 per user a month | [No client billing](https://firsthr.app/compare/time-tracking/staffing-agency-scheduling-software); own payroll is US only |
| [When I Work](https://www.capterra.com/p/121248/When-I-Work/pricing/) | Simple scheduling | From $2.50 a month per user | [No client billing](https://firsthr.app/compare/time-tracking/staffing-agency-scheduling-software) |
| [Ubeya](https://www.ubeya.com/pricing-ubeya) | Temp and event staffing, client management, payroll | Quote only; [one comparison](https://firsthr.app/compare/time-tracking/staffing-agency-scheduling-software) lists $4, $7 or $10 per active worker | No UAE salary file shown on its pricing page |
| [Workstaff](https://workstaff.app/features) | Shift offers, auto-fill, client portal | [From $99 a month](https://firsthr.app/compare/time-tracking/staffing-agency-scheduling-software) | Client portal is a paid add-on; invoices are for contractors, not clients |
| [WorkPlus](https://workplus.ai/pricing/) (UAE) | HR, attendance, salary files, AI assistant | AED 12, 16 or 22 per employee a month | No client portal or client invoicing listed |
| [S-Times](https://stimes.ae/products/manpower-outsource-erp) (UAE) | Client timesheets, invoices, visas, camps, salary files | Quote only | No worker app, client portal or automatic shift filling described |
| [Voxtron](https://www.voxtronme.com/manpower-supply/) (UAE) | Odoo setup for manpower supply, supervisor approvals, margin per client | Quote only | No worker app or client portal described |

This comes from public pages, not from using the products. Several comparison pages are written by competing vendors, so confirm the closest rivals with a demo.

## Features by release

| Area | Release 1: sellable | Release 2: stands out | Release 3: grows |
| --- | --- | --- | --- |
| Operator | Today queue, group actions, undo, search | Suggested answers that learn from past choices | Rules the owner can set to run without asking |
| Shifts | Sites, posts, drafted week, open shifts, swaps | Shift rescue with offers and confirmation | Demand forecast per client |
| Attendance | GPS, selfie and site QR; offline clock-in; supervisor approval | Face match with worker consent, late and no-show patterns | Biometric device links |
| Clients | Portal to view staff and approve hours | Staff requests, ratings, branded portal | Contract renewals, service reports |
| Money | Rate cards, invoices with VAT, payroll, salary file | Profit per site, unbilled hours alert | Accounting links |
| People | Records, document expiry, leave, advances, Excel import | Accommodation, transport, issued items | Hiring, training, end-of-service pay |
| Worker app | Duties, clock-in, pay, leave, six languages, push alerts | WhatsApp alerts, voice notes, spoken pay breakdown | Skills and badges |
| Selling it | Separate data per company, roles, change history | Own logo and colours, self sign-up, plan billing | Reseller accounts, public API |

AI drafts and explains. A person approves anything that affects pay or a worker's shift.

## Production standard

These are targets to test before launch. Nothing has been measured yet, because the product is not built.

| Area | Target with 1,000 staff, 40 sites and 12 months of history |
| --- | --- |
| Opening Today | Under 1.5 seconds for 95 of 100 openings |
| Search | Results within 0.3 seconds |
| Morning rush | 500 clock-ins in 5 minutes, none lost or doubled |
| Sending a week | 6,000 shifts within 30 seconds, running in the background |
| Payroll | 1,000 salaries within 2 minutes, with the same result every time it runs |
| No internet | Clock-ins kept on the phone for at least 3 days, then sent once |
| Availability | 99.9% a month, with alerts to the team when something fails |
| Backups | At most 5 minutes of data lost, restored within 1 hour, rehearsed every quarter |
| Operator time | Morning check under 10 minutes, week sent within 15, payroll reviewed within 30 |

How the system meets them:

- **Data:** Postgres with a company id and row-level access rules on every table. Automated tests prove one company cannot read another's data.
- **Lists:** the server searches, filters and pages. No screen loads or silently cuts off the full staff list.
- **Heavy work:** sending rosters, payroll, imports and messages run as background jobs that show progress and can safely be retried.
- **Pay:** one tested module on the server, whole fils only, dated pay rules, and locked months.
- **Releases:** a staging copy, automatic tests and a load test at 1,000 staff before each release, and a way back to the previous version.
- **Security:** two-step login for office roles, private storage for IDs and selfies, and a change history nobody can edit.

Suggested tools: Next.js for the office and client portal, Expo for the phone apps, and Supabase for database, login and storage.

## Pricing to test

Charge per active worker each month, with office and client users free. These prices are a starting guess, not a tested number.

| Plan | Per active worker, monthly | For |
| --- | --- | --- |
| Start | AED 10 | Today queue, roster, attendance, documents, worker app |
| Run | AED 18 | Adds client portal, invoices, payroll and salary file |
| Scale | AED 28 | Adds shift rescue, profit per site, own branding |

A firm with 1,000 active workers on Run would pay AED 18,000 a month, so expect large firms to ask for a volume price.

## Build order

Each step ends with a check that must pass before the next one starts.

1. **Foundation.** Separate company data, roles, sites, workers, Excel import, and 1,000 sample staff. Pass when the data separation and speed tests pass.
2. **Shift to approved hours.** Plan, Today queue, worker app, clock-in, client approval. Pass when one pilot runs a full week without paper timesheets.
3. **Hours to money.** Rate cards, invoices, payroll, salary file. Pass when one full month matches the pilot's own payroll exactly.
4. **Launch.** Sign-up, plan billing, support, app store release. Pass when the whole production table above is met.
5. **Shift rescue and profit per site.** Built on the attendance history the pilots have created.

Alongside step 1, show the designs to about 10 staffing firms and aim for 3 paid pilots.

## Risks

- **Wrong pay loses customers.** A UAE labour adviser should confirm the pay rules, and pilots should run beside the old method for a month.
- **Selfies, face data and location are sensitive.** Collect them only during shifts, ask consent and set a deletion date. Take legal advice before adding face match.
- **Salary files depend on banks.** Test the file with each pilot's bank or exchange house.
- **Local rivals sell in person.** A demo and help moving the first month's data may matter more than extra features.
