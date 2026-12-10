// Doc 5 F7: the words of the Admin's "Disable account" dialog when the account has upcoming consultation appointments.
// The server (PATCH /api/faculty/users/:id/status) answers 409 HAS_APPOINTMENTS with the list; the dialog shows it with
// "Disable and cancel these N" (one reason) and "Back". There is no "disable anyway" (owner decision A).
// Pure, no imports, so node --test can check it.

export interface UpcomingItem {
  _id: string;
  date: string;          // YYYY-MM-DD, Philippine time
  time: string;          // HH:mm, the offered time when an offer is open
  status: 'PENDING' | 'APPROVED';
  offered: boolean;
  studentName: string;
  facultyName: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** The dialog's words for an account with upcoming consultation appointments. */
export function disableDialog(name: string, role: string, items: UpcomingItem[]) {
  const n = items.length;
  const other = role === 'STUDENT' ? 'faculty member' : 'student';
  return {
    intro: `${name} has ${n === 1 ? '1 upcoming consultation appointment' : `${n} upcoming consultation appointments`}. `
      + `${n === 1 ? 'It is' : 'They are'} cancelled when the account is disabled (Status: Cancelled by Admin), and the ${other} in each is told, with your reason.`,
    reasonLabel: `Reason (the ${other} sees it)`,
    confirmLabel: n === 1 ? 'Disable and cancel this 1' : `Disable and cancel these ${n}`,
    backLabel: 'Back',
  };
}

/** One line per consultation appointment: the other person, when, and its Status. */
export function upcomingLine(item: UpcomingItem, role: string): string {
  const who = role === 'STUDENT' ? (item.facultyName || 'Faculty member') : (item.studentName || 'A student');
  const status = item.status === 'APPROVED' ? 'Approved' : 'Pending';
  return `${who}: ${day(item.date)}, ${clock(item.time)} (${status}${item.offered ? ', offered time' : ''})`;
}

/** The dialog's plain text for any disable or enable, by role (no "booking"). */
export function statusDialogText(role: string, disabled: boolean): string {
  if (disabled) {
    return role === 'STUDENT'
      ? 'This account will be able to log in again.'
      : 'This account will be able to log in again, and students can request consultation appointments with them again.';
  }
  return (role === 'STUDENT'
    ? 'They will no longer be able to log in.'
    : 'They will no longer be able to log in, and students cannot request consultation appointments with them.')
    + ' Their past consultation appointments, ID and records are kept, and you can enable the account again any time.';
}
