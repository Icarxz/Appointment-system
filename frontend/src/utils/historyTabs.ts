// History page tabs (docs/history-nav-plan.md 3.3 and Phase 4) and how a status or notice window reads.

export type HistoryTab = 'consultations' | 'schedule' | 'status' | 'account';

// Every role has an Account tab. Faculty and Dean also have their schedule and their statuses and notices.
// The Admin books no consultations, so the Admin's own history is the Account tab alone.
export function historyTabs(role: string): HistoryTab[] {
  if (role === 'ADMIN') return ['account'];
  if (role === 'FACULTY' || role === 'DEAN') return ['consultations', 'schedule', 'status', 'account'];
  return ['consultations', 'account'];
}

const manila = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', ...options });
const dayPart = manila({ month: 'short', day: 'numeric', year: 'numeric' });
const timePart = manila({ hour: 'numeric', minute: '2-digit' });

// "Dec 9, 2026, 11:00 AM – 1:00 PM" when it starts and ends on the same Manila day, else both days in full.
export function statusWindow(startAt: string, endAt: string | null): string {
  const start = new Date(startAt);
  const startText = `${dayPart.format(start)}, ${timePart.format(start)}`;
  if (!endAt) return startText;
  const end = new Date(endAt);
  const sameDay = dayPart.format(start) === dayPart.format(end);
  return `${startText} – ${sameDay ? '' : `${dayPart.format(end)}, `}${timePart.format(end)}`;
}
