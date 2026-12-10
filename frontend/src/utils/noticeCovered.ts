// Doc 5 F4: the words of the "this covers consultation appointments" dialog and of the toast after it. The server
// (POST /api/faculty/notice-entry and /status-entry) answers 409 COVERS_APPOINTMENTS with the list; the screen asks
// and sends the choice back. Pure, no imports, so node --test can check it.

export type CoverSource = 'NOTICE' | 'STATUS';

export interface CoveredItem {
  _id: string;
  studentName: string;
  date: string;          // YYYY-MM-DD, Philippine time
  time: string;          // HH:mm, the offered time when an offer is open
  duration: number;      // minutes
  status: 'PENDING' | 'APPROVED';
  offered: boolean;      // an open offer: listed at the offered time
  canCancel: boolean;
  newStatus: string | null;
  cannotCancel: string;  // why not, e.g. "Less than 1 hour before the start."
}

export interface Settled { cancelled: number; kept: number; offersLeft: number; skipped: number }

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const length = (m: number) => (m % 60 === 0 ? `${m / 60} hour${m > 60 ? 's' : ''}` : m > 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} minutes`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The dialog's title and its three buttons (owner decision Q2 A: "Post"). */
export function coveredDialog(source: CoverSource, items: CoveredItem[]) {
  const n = items.filter(x => x.canCancel).length;
  const verb = source === 'NOTICE' ? 'Post' : 'Set status';
  return {
    title: `This covers ${plural(items.length, 'consultation appointment', 'consultation appointments')}`,
    intro: source === 'NOTICE'
      ? 'Students cannot request new consultation appointments in this time. Choose what happens to these:'
      : 'Students cannot request new consultation appointments while this status is on. Choose what happens to these:',
    cancelLabel: n ? `${verb} and cancel ${n === 1 ? 'this 1' : `these ${n}`}` : '',
    keepLabel: `${verb} anyway`,
    backLabel: 'Back',
  };
}

/** One line per appointment: who, when, and its Status. */
export function itemLine(item: CoveredItem): string {
  const status = item.status === 'APPROVED' ? 'Approved' : 'Pending';
  return `${item.studentName || 'A student'}: ${day(item.date)}, ${clock(item.time)}, ${length(item.duration)} (${status}${item.offered ? ', offered time' : ''})`;
}

/** What happens to this one under each choice, shown under the line. */
export function itemNote(item: CoveredItem): string {
  if (item.offered) return 'Cancel: the request is rejected. Anyway: the offered time is withdrawn and both of you are told.';
  if (!item.canCancel) return `${item.cannotCancel.replace(/\.$/, '')}, so it cannot be cancelled. It stays ${item.status === 'APPROVED' ? 'Approved' : 'Pending'} and the student is told.`;
  return item.newStatus === 'REJECTED'
    ? 'Cancel: the request is rejected. Anyway: it stays Pending and the student is told.'
    : 'Cancel: the consultation appointment is cancelled. Anyway: it stays Approved and the student is told.';
}

/** The toast after saving. */
export function settledToast(source: CoverSource, settled?: Settled | null): { title: string; description?: string } {
  const title = source === 'NOTICE' ? 'Notice posted. Students see it on your status card.' : 'Status set!';
  if (!settled) return { title };
  const parts: string[] = [];
  if (settled.cancelled) parts.push(`${plural(settled.cancelled, 'consultation appointment', 'consultation appointments')} cancelled or rejected`);
  if (settled.kept) parts.push(`${settled.kept} kept`);
  if (settled.offersLeft) parts.push(`${plural(settled.offersLeft, 'offered time', 'offered times')} withdrawn`);
  const told = parts.length ? `${parts.join('; ')}. Each student was told.` : '';
  const skipped = settled.skipped ? `${settled.skipped} changed meanwhile and ${settled.skipped === 1 ? 'was' : 'were'} left as ${settled.skipped === 1 ? 'it is' : 'they are'}.` : '';
  const description = [told, skipped].filter(Boolean).join(' ');
  return description ? { title, description } : { title };
}
