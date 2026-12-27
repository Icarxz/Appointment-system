// Group sessions (up to 3 students) in the faculty member's request list. Which requests match is decided by the server
// (backend utils/groupRequest.js groupOptionsFor); this only turns its answer into names, first choices and one line of text.

export interface GroupOptions {
  groupIds: string[];   // students already in the approved session; empty: approving together starts a new group
  pendingIds: string[]; // the other waiting requests that match, oldest first
  seatsLeft: number;    // how many students can still be chosen
}

interface Member { _id: string; status: string; groupId?: string; studentName?: string }

const LEFT = ['REJECTED', 'CANCELLED BY STUDENT', 'CANCELLED BY FACULTY', 'OFFER DECLINED'];

/** The other students of this appointment's group session; one who still waits for an answer is marked. */
export function groupMates(apt: Member, all: Member[]): string[] {
  if (!apt.groupId || LEFT.includes(apt.status)) return [];
  return all.filter((a) => a._id !== apt._id && a.groupId === apt.groupId && !LEFT.includes(a.status))
    .map((a) => `${a.studentName || 'Unknown'}${a.status === 'PENDING' ? ' (pending)' : ''}`);
}

/** Who is checked when the dialog opens: the student of this row, then those who asked first. */
export const defaultPicks = (rowId: string, pendingIds: string[], seatsLeft: number): string[] => [rowId, ...pendingIds].slice(0, seatsLeft);

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function matchLine(o: GroupOptions): string {
  if (o.groupIds.length) {
    return `You already approved this date, time and Purpose for ${count(o.groupIds.length, 'student', 'students')}. ${count(o.seatsLeft, 'spot is', 'spots are')} left.`;
  }
  return `${count(o.pendingIds.length, 'other student', 'other students')} requested the same date, time and Purpose.`;
}
