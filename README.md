# AI Workforce Management

A staff management system for companies that supply staff to hotels and other sites in the UAE and the Gulf. One database, a website for the office, and two Android apps.

**Status:** in development, not ready for live use. The product name, "Workforce Ops" and "MyWorkforce" are placeholders.

## What works today

| Area | What it does |
| --- | --- |
| Today | A live control screen for every hotel: people at work hour by hour against what is needed, who is not there, empty places, the next 7 days |
| Worth knowing | On Today: whether attendance is better or worse than the last 14 days, hotels that stay short, people late again and again, people without work, forgotten clock-outs, papers running out, and the month in money. Each has one button to act on it, and each role sees only its own part |
| Replacements | When someone is late or cannot come, the best free person is one tap away and gets the rest of the shift |
| Send staff | The everyday job on one screen: the hotel, the shift, the people, send. Nothing is planned before that and the program chooses nobody: tick who goes from the list of free people, or find somebody by name. People who know the hotel are on top, who is busy is shown with the reason. Taking a tick away cancels and tells the person. The same team can go again on another day, and the list of names is ready for the hotel's WhatsApp |
| A hotel's message | Paste what a hotel wrote on WhatsApp or by email, in English or Hindi written in English letters: the hotel, job, number, days and times are read, the best free people are picked, and one press sends the duties. When too few are free it shows who could be moved. The answer for the hotel, with names and staff numbers, is ready for WhatsApp. It uses no outside service |
| Weekly schedule | The days each hotel needs staff and how many, different every week: press a day to open it in Send staff, copy last week's days, then find people for every empty place in one step. Taking a day away cancels its duties and tells the staff. A hotel can also have the same days every week |
| Roster | Weekly roster per hotel, copy last week, quick staffing, suggested people for an empty place, open shifts, and every empty place for up to 14 days filled in one step |
| Attendance | Clock in and out with location and selfie, also without internet; corrections and hotel sign-off |
| Give many staff a duty | Tick people on the Staff page (or only those free on a day), choose hotel, days and shift. It shows who can take it and why the others cannot, moves people who already work then if asked, and sends one alert each |
| Requests | Leave, salary advances, duty swaps and time fixes, with the effect shown before approving |
| Invoices | Rates for each hotel and job, monthly invoices with VAT from attendance hours, payments and credit notes |
| Pay | Monthly payroll with checks, payslips, corrections, and pay rules kept as dated settings |
| Staff | Records, documents with expiry alerts, Excel import, letters, messages, staff ID code |
| Alerts on the phone | Every alert also rings on the person's phone, with the app closed too, and opens the right screen when pressed. A locked phone shows no amounts and no private reports. Needs a free Firebase project ([docs/SETUP.md](docs/SETUP.md)) |
| Staff app | The shift, directions, clock in, "I am late", "I cannot come", take an offered shift, confirm all duties, extra shifts, pay, leave, and photos of renewed papers |
| Access | Roles with row-level rules in the database, two-step login for owner, HR and accountant, change history |

## What it does by itself

The owner sets the limits in Settings > Automatic, or in the office app under More > What is done for you. Each part can be turned off. It works every 5 minutes, everything it does is listed on Today, and the change history marks it as automatic.

| Part | What it does | At the start |
| --- | --- | --- |
| Ask people who have not come | Their phone asks "Are you coming?" some minutes after the start. One tap answers | On |
| Find a replacement | Offers the shift to the best free people. The first to say yes gets it, if every duty rule still allows it | Off |
| Approve small requests | Leave, advances, swaps and time fixes inside the owner's limits, only when they cause no problem | Off |
| Plan next week | Copies the week at every hotel, leaves out people on leave and fills the gaps, as drafts to check and send | Off |

Work that is one step for everyone together:

- Hours: people who forgot to clock out get the planned end time, then all hotels are signed off at once
- Salaries: forgotten clock-outs and too much taken back are fixed together, inside the legal limits
- Papers: staff send a photo of a renewed visa, ID or card, and the office confirms the date
- Messages: how many have read each one, who has not, and one reminder for them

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
- There are four colour options: Blue sky, Gulf teal, Sunset, and Black and gold. On the website each person picks one in Settings > Look and colours. The apps use the one named in `DEFAULT_COLOR` (`packages/tokens/src/palettes.ts`), which is also the website's first choice. The website's side of the options is `apps/web/app/colors.css`.
- Colours, letters and drawings live in `packages/tokens`, the app parts in `packages/mobile`, and the website styles in `apps/web/app/globals.css`.
- The pictures in `design/` show an earlier look. They are kept for the layout only.

## Being added

- Separate data for each customer company
- A portal for client hotels, and e-invoicing through an accredited provider
- Salary bank file (WPS) and more languages

See [docs/PLAN.md](docs/PLAN.md) for the plan and [docs/SETUP.md](docs/SETUP.md) to run it.

## Folders

| Folder | Contents |
| --- | --- |
| `apps/web` | Office website (Next.js) |
| `apps/admin` | Office phone app (Expo, Android) |
| `apps/employee` | Staff phone app (Expo, Android) |
| `apps/preview` | The website and both apps in one page, with made-up staff and no server |
| `packages` | Shared code: database calls, checks, texts, colours, phone parts |
| `supabase` | Database migrations, access rules, tests and made-up sample data |
| `design` | Original screen designs |

All names, hotels and amounts in the designs and sample data are made up.
