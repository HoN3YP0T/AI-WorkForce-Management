// Alerts: which screen each one opens, and the groups a person can switch on or off in the phone's settings.
// Used by the alert lists in both apps and by a pressed alert on the phone.

export type AlertApp = 'employee' | 'admin';
export type Alert = { kind: string; title?: string; payload?: Record<string, unknown> | null };
export type AlertScreen = { pathname: string; params?: Record<string, string> };

/** The groups, as in push_channel (supabase/migrations). "loud" ones show on top of what the person is doing. */
export const ALERT_CHANNELS: { id: string; loud: boolean; name: Record<AlertApp, string>; note: Record<AlertApp, string> }[] = [
  { id: 'urgent', loud: true, name: { employee: 'You are needed now', admin: 'Somebody is missing' }, note: { employee: 'Are you coming, and shifts you can take today', admin: 'Not arrived, late or cannot come' } },
  { id: 'duties', loud: true, name: { employee: 'My duties', admin: 'Duties and roster' }, note: { employee: 'New, changed and cancelled duties', admin: 'Empty places, cover found, next week' } },
  { id: 'requests', loud: true, name: { employee: 'Answers to my requests', admin: 'Requests' }, note: { employee: 'Leave, swaps, advances and letters', admin: 'Leave, swaps, advances and letters to decide' } },
  { id: 'messages', loud: true, name: { employee: 'Messages from the office', admin: 'Messages from staff' }, note: { employee: 'Messages, news and thank-you notes', admin: 'Messages and private reports' } },
  { id: 'pay', loud: false, name: { employee: 'My pay', admin: 'Pay' }, note: { employee: 'Payslips and fines', admin: 'Pay' } },
  { id: 'papers', loud: false, name: { employee: 'My papers', admin: 'Papers' }, note: { employee: 'Visa, Emirates ID and other papers to renew', admin: 'Papers to renew and new photos from staff' } },
];

const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const go = (pathname: string, params?: Record<string, string>): AlertScreen => (params ? { pathname, params } : { pathname });

/** The screen that shows what the alert is about, or null when the alert itself says everything. */
export function alertScreen(app: AlertApp, a: Alert): AlertScreen | null {
  const p = a.payload ?? {};
  if (app === 'admin') {
    const thread = text(p.thread_id), week = text(p.week_start);
    switch (a.kind) {
      case 'no_show': case 'duty_report': case 'cover_found': return go('/');
      case 'shift_check': return go('/shift-check');
      case 'empty_post': return go('/roster');
      case 'next_week': return week ? go('/roster', { date: week }) : go('/roster');
      case 'open_shift': return go('/shifts');
      case 'request_new': return go('/requests');
      case 'letter_request': return go('/letters');
      case 'message': return thread ? go(`/thread/${thread}`) : go('/messages');
      case 'document_expiry': return go('/expiring');
      case 'document_update': return go('/papers');
      default: return null;
    }
  }
  const duty = text(p.duty_id), line = text(p.line_id);
  switch (a.kind) {
    case 'are_you_coming': case 'cover_offer': return go('/');
    case 'duty_change': return duty && !/cancelled/i.test(a.title ?? '') ? go(`/duty/${duty}`) : go('/duties');
    case 'roster': case 'duty_reminder': return go('/duties');
    case 'extra_shifts': return go('/extra-shifts');
    case 'request_decided': return p.claim_id ? go('/extra-shifts') : go('/requests');
    case 'letter_answer': return go('/letters');
    case 'message': return go('/chat', { kind: /owner/i.test(a.title ?? '') ? 'private_owner' : 'office' });
    case 'notice': return go('/notices');
    case 'commendation': return go('/record');
    case 'payslip': return line ? go(`/payslip/${line}`) : go('/payslips');
    case 'fine': return go('/owe');
    case 'document_expiry': case 'document_update': return go('/documents');
    default: return null;
  }
}
