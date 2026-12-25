import { describe, expect, it } from 'vitest';
import { readHotelMessage, type ReadContext } from '../src/message';

// Thursday 24 December 2026
const hotel = (id: string, short: string, kind = 'Hotel', contact?: string, phone?: string) => ({ id, name: `${short} ${kind}`, short_name: short, contact_name: contact ?? null, contact_phone: phone ?? null });
const ctx: ReadContext = {
  today: '2026-12-24',
  hotels: [hotel('marina', 'Marina Crest', 'Hotel', 'Ms Hana', '+971 4 000 0001'), hotel('azure', 'Azure Bay', 'Resort', 'Mr Omar', '+971 50 111 2233'), hotel('creek', 'Creek Lantern'), hotel('upper', 'Upper Creek'),
    hotel('nine', 'Harbour Nine'), hotel('pearl', 'Pearl Harbour', 'Resort'), hotel('tower', 'Tower Nine'), hotel('sunset', 'Sunset Mile', 'Resort'), hotel('gate', 'Amber Gate'), hotel('quartz', 'Quartz')],
  jobs: ['Housekeeping', 'Steward', 'Waiter', 'Front desk', 'Driver', 'Supervisor'].map((name) => ({ id: name, name })),
  shifts: [['Morning', 'morning', '07:00:00', '16:00:00'], ['Evening', 'evening', '14:00:00', '23:00:00'], ['Night', 'night', '22:00:00', '07:00:00']].map(([name, kind, start_time, end_time]) => ({ id: name!, name: name!, kind: kind!, start_time: start_time!, end_time: end_time!, hotel_id: null })),
  skills: [{ id: 'ar', name: 'Arabic', kind: 'language' }, { id: 'ru', name: 'Russian', kind: 'language' }, { id: 'rooms', name: 'Rooms', kind: 'skill' }],
};
/** "6 Waiter @marina 25 18:00-02:00", with "?" for each thing that must be checked. */
const read = (text: string) => readHotelMessage(text, ctx).requests.map((r) => {
  const d = r.dates.map((x) => (x.startsWith('2026-12') ? String(Number(x.slice(8))) : x.slice(2)));
  return `${r.count} ${r.jobId ?? 'nobody'} @${r.hotelId ?? 'no hotel'} ${d.length > 3 ? `${d[0]}..${d[d.length - 1]}` : d.join('+')} ${r.start}-${r.end}${r.shiftId ? ` ${r.shiftId}` : ''}${r.skillIds.length ? ` ${r.skillIds}` : ''}${'?'.repeat(r.check.length)}`;
});

const CASES: [string, string[]][] = [
  ['Hi, need 6 waiters tomorrow 6pm to 2am for Marina Crest', ['6 Waiter @marina 25 18:00-02:00']],
  ['Azure Bay need 4 HK and 2 stewards on Saturday & Sunday morning shift', ['4 Housekeeping @azure 26+27 07:00-16:00 Morning?', '2 Steward @azure 26+27 07:00-16:00 Morning?']],
  ['Pls send 3 front desk 27/12 07:00-16:00, Creek Lantern hotel', ['3 Front desk @creek 27 07:00-16:00 Morning']],
  ['Good evening. We need extra staff for NYE 31 Dec: 10 waiters 5pm-1am, 4 stewards 6pm - 3am. Regards Ravi, Harbour Nine', ['10 Waiter @nine 31 17:00-01:00', '4 Steward @nine 31 18:00-03:00']],
  ['kal 5 waiter chahiye shaam 6 baje se raat 2 baje tak azure bay', ['5 Waiter @azure 25 18:00-02:00']],
  ['aaj raat 3 steward bhejo tower nine 10pm se 7am', ['3 Steward @tower 24 22:00-07:00 Night']],
  ['Azure Bay Resort\nSat 26 Dec\n- Waiter 5 (18:00-02:00)\n- Steward 2 (18:00 - 03:00)\nSun 27 Dec\n- Waiter 3 (07:00-16:00)', ['5 Waiter @azure 26 18:00-02:00', '2 Steward @azure 26 18:00-03:00', '3 Waiter @azure 27 07:00-16:00 Morning']],
  ['Waiters: 6\nStewards: 3\nDate: 28-12-2026\nTime: 1800 to 0200 hrs\nLocation: Quartz Hotel', ['6 Waiter @quartz 28 18:00-02:00', '3 Steward @quartz 28 18:00-02:00']],
  ['[17:05, 24/12/2026] Hana: Hello\n[17:06, 24/12/2026] Hana: we need 2 drivers tomorrow 6am - 3pm', ['2 Driver @marina 25 06:00-15:00']],
  ['24/12/2026, 5:05 pm - +971 50 111 2233: Need 4 room attendants from 27 to 30 Dec 8am-5pm', ['4 Housekeeping @azure 27..30 08:00-17:00']],
  ['24/12/26, 17:05 - Hana: 2 waiters tomorrow 6pm-2am\n24/12/26, 17:07 - Omar: 5 stewards Saturday 10pm-7am', ['2 Waiter @marina 25 18:00-02:00', '5 Steward @azure 26 22:00-07:00 Night']],
  ['need a driver for marina crest tomorrow at 7am', ['1 Driver @marina 25 07:00-16:00 Morning?']],
  ['Can you send two waitresses and one supervisor to Pearl Harbour on Friday 14:00 - 23:00?', ['2 Waiter @pearl 25 14:00-23:00 Evening', '1 Supervisor @pearl 25 14:00-23:00 Evening']],
  ['Marina crst, 8 waiter for 3 days from 27 dec, 6pm to 12 midnight', ['8 Waiter @marina 27+28+29 18:00-00:00']],
  ['Harbour hotel needs 3 waiters tomorrow 6pm-2am', ['3 Waiter @no hotel 25 18:00-02:00']],
  ['need 6 people tomorrow night shift upper creek', ['6 nobody @upper 25 22:00-07:00 Night?']],
  ['Urgent! 2 stewards needed now at Amber Gate', ['2 Steward @gate 24 07:00-16:00 Morning??']],
  ['For Saturday 6 waiters 5pm-1am and for Sunday 4 waiters 6pm-2am, Sunset Mile', ['6 Waiter @sunset 26 17:00-01:00', '4 Waiter @sunset 27 18:00-02:00']],
  ['Marina Crest: 2 waiters tomorrow 6pm-2am. Azure Bay: 3 waiters Saturday 7am-4pm', ['2 Waiter @marina 25 18:00-02:00', '3 Waiter @azure 26 07:00-16:00 Morning']],
  ['4-5 waiters tomorrow 7 to 4 azure bay', ['5 Waiter @azure 25 07:00-16:00 Morning??']],
  ['need 6 to 8 waiters monday 6 to 2 at marina crest', ['8 Waiter @marina 28 18:00-02:00??']],
  ['2 Arabic speaking receptionists for Azure Bay Mon to Wed 9am-6pm', ['2 Front desk @azure 28+29+30 09:00-18:00 ar']],
  ['3 waiters 2 jan 6pm for 8 hours marina crest', ['3 Waiter @marina 27-01-02 18:00-02:00']],
  ['5 x waiters, 3 x stewards, 1st Jan, 11.00am - 8.00pm, Creek Lantern', ['5 Waiter @creek 27-01-01 11:00-20:00', '3 Steward @creek 27-01-01 11:00-20:00']],
  ['Need waiters tomorrow evening marina crest', ['1 Waiter @marina 25 14:00-23:00 Evening??']],
  ['10 waiters', ['10 Waiter @no hotel 25 07:00-16:00 Morning??']],
  ['this weekend 4 housekeepers 8am-5pm quartz', ['4 Housekeeping @quartz 26+27 08:00-17:00']],
  ['6 pax waiter for banquet on 28th & 29th 5 pm till 1 am - Azure Bay', ['6 Waiter @azure 28+29 17:00-01:00']],
  ['Please arrange 12 waiters / 6 stewards for tomorrow. Timing 4pm-12am. Marina Crest Hotel', ['12 Waiter @marina 25 16:00-00:00', '6 Steward @marina 25 16:00-00:00']],
  ['waiters 10, stewards 5 tomorrow 6pm-2am tower nine', ['10 Waiter @tower 25 18:00-02:00', '5 Steward @tower 25 18:00-02:00']],
  ['Need 6 waiters and 2 stewards\ntomorrow\n6pm-2am\nQuartz hotel', ['6 Waiter @quartz 25 18:00-02:00', '2 Steward @quartz 25 18:00-02:00']],
  ['6 waiters evening shift and 2 stewards 10pm-7am tomorrow, quartz hotel', ['6 Waiter @quartz 25 14:00-23:00 Evening?', '2 Steward @quartz 25 22:00-07:00 Night']],
  ['Morning: 6 waiters 7-4, evening: 3 stewards, tomorrow, quartz', ['6 Waiter @quartz 25 07:00-16:00 Morning', '3 Steward @quartz 25 14:00-23:00 Evening?']],
  ['Dear team,\n\nKindly provide below staff for tomorrow event.\n\nWaiter - 12\nWaitress - 4\nSteward - 5\n\nReporting time: 4:00 PM\nFinish: 1:00 AM\n\nThanks\nAmber Gate Hotel', ['12 Waiter @gate 25 16:00-01:00', '4 Waiter @gate 25 16:00-01:00', '5 Steward @gate 25 16:00-01:00']],
  ['Need 3 waiters 2pm to 11pm and 2 drivers 5am to 2pm on 30/12 at Upper Creek', ['3 Waiter @upper 30 14:00-23:00 Evening', '2 Driver @upper 30 05:00-14:00']],
  ['Hi bro send 2 guys for dishwashing tomorrow 12pm to 9pm quartz', ['2 Steward @quartz 25 12:00-21:00']],
  ['5 waiter tmrw 1700-0100 marina', ['5 Waiter @marina 25 17:00-01:00']],
  ['Room attendants x 8, 26th to 28th December, 08.00 - 17.00, Azure Bay Resort. Contact 0501234567', ['8 Housekeeping @azure 26+27+28 08:00-17:00']],
  ['Tomorrow we have a wedding for 300 guests. Need 15 waiters and 6 stewards from 4 pm until 1 am. Marina Crest', ['15 Waiter @marina 25 16:00-01:00', '6 Steward @marina 25 16:00-01:00']],
  ['We are short of two housekeepers today, can u send by 9 am? Creek Lantern', ['2 Housekeeping @creek 24 09:00-18:00?']],
  ['3 waiters marina crest and 4 waiters azure bay tomorrow 6pm-2am', ['3 Waiter @marina 25 18:00-02:00', '4 Waiter @azure 25 18:00-02:00']],
  ['Friday 5 waiters, Saturday 8 waiters, Sunday 6 waiters. All 6pm to 2am. Tower Nine', ['5 Waiter @tower 25 18:00-02:00', '8 Waiter @tower 26 18:00-02:00', '6 Waiter @tower 27 18:00-02:00']],
  ['Pls confirm 4 stewards and 1 supervisor for 31/12/2026 from 6 PM to 3 AM @ Sunset Mile Resort', ['4 Steward @sunset 31 18:00-03:00', '1 Supervisor @sunset 31 18:00-03:00']],
  ['need 10 staff for housekeeping 26 dec to 2 jan 7am-4pm azure bay', ['10 Housekeeping @azure 26..27-01-02 07:00-16:00 Morning']],
  ['Hi, 2 more waiters please for tonight 7pm, marina crest', ['2 Waiter @marina 24 19:00-04:00?']],
  ['next Monday and Tuesday 3 receptionists, morning 8 to evening 5, Pearl Harbour', ['3 Front desk @pearl 28+29 08:00-17:00']],
  ['Morning shift 5 hk and night shift 1 hk from tomorrow till 28 dec, quartz', ['5 Housekeeping @quartz 25..28 07:00-16:00 Morning?', '1 Housekeeping @quartz 25..28 22:00-07:00 Night?']],
  ['3 housekeepers from Monday to Friday next week 8-5, Azure Bay', ['3 Housekeeping @azure 28..27-01-01 08:00-17:00?']],
  ['26 dec 4 waiters 2 stewards 5pm 1am, Tower Nine', ['4 Waiter @tower 26 17:00-01:00', '2 Steward @tower 26 17:00-01:00']],
  ['Hotel: Upper Creek\nPosition: Waiter\nQty: 6\nDate: 29 Dec\nTiming: 6 PM - 2 AM', ['6 Waiter @upper 29 18:00-02:00']],
  ['We have only 2 waiters today, please send 3 more by 6pm. Quartz', ['3 Waiter @quartz 24 18:00-03:00?']],
  ['Sir 4 bande bhej do kal subah 7 baje tower nine, stewarding ke liye', ['4 Steward @tower 25 07:00-16:00 Morning?']],
  ['5 waiters for new year party marina crest 6pm till 3am', ['5 Waiter @marina 31 18:00-03:00']],
  ['1/1 5 waiters, 2/1 3 waiters, 6pm-2am, Azure Bay', ['5 Waiter @azure 27-01-01 18:00-02:00', '3 Waiter @azure 27-01-02 18:00-02:00']],
  // What stands in another line, next to somebody else, is used but has to be checked.
  ['need 5 waiters evening, urgent, tower nine\nQuartz 28 Dec 4 waiters 6-2', ['5 Waiter @tower 24 14:00-23:00 Evening??', '4 Waiter @quartz 28 18:00-02:00?']],
  ['5 waiters\n3 stewards tomorrow 6pm-2am marina crest', ['5 Waiter @marina 25 18:00-02:00???', '3 Steward @marina 25 18:00-02:00']],
  ['Marina Crest 5 waiters tomorrow 6pm-2am\n3 stewards', ['5 Waiter @marina 25 18:00-02:00', '3 Steward @marina 25 18:00-02:00']],
  ['Hello, how are you? Thanks for the staff today', []],
  ['Invoice for November received, call me on 0501234567', []],
];

describe('a hotel message becomes requests', () => {
  it.each(CASES)('%s', (text, want) => expect(read(text)).toEqual(want));

  it('says when a message takes people away', () => {
    expect(readHotelMessage('Please cancel 2 waiters tomorrow, marina crest', ctx).cancels).toBe(true);
    expect(readHotelMessage("we don't need the 3 stewards tomorrow", ctx).cancels).toBe(true);
    expect(readHotelMessage('Need 6 waiters tomorrow', ctx).cancels).toBe(false);
  });
  it('repeats what the program cannot check', () => {
    expect(readHotelMessage('Need 6 female waiters tomorrow 6pm-2am, black shoes, meals provided', ctx).notes).toEqual(['female', 'uniform', 'meals']);
  });
  it('explains every guess in words', () => {
    expect(readHotelMessage('10 waiters', ctx).requests[0]!.check).toEqual(['No day in the message, so it is set to tomorrow', 'No time in the message']);
  });
});
