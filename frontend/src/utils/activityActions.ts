// What a System activity row opens (docs/history-nav-plan.md 3.4, Phase 3): an appointment's details,
// the faculty member's calendar right after a schedule change, or the facts of an account or term event shown in place.
// The row fields come from GET /api/history/activity (backend utils/activityFeed.js activityRow).

export interface ActivitySubject { _id: string; name: string; role: string }

export interface ActionableRow {
  eventType: string;
  group: 'ACCOUNT' | 'LOGIN' | 'SCHEDULE' | 'APPOINTMENT' | 'TERM' | null;
  appointmentId: string | null;
  subjects: ActivitySubject[];
  detailLines: string[];
}

export type RowAction = 'details' | 'calendar' | 'facts' | null;

export function rowAction(row: ActionableRow): RowAction {
  if (row.appointmentId) return 'details';
  // A schedule event's subject is the faculty member whose schedule changed. Notices and faculty status
  // are in the Schedule group too but change no classes, so they open nothing (as in the personal History).
  const owner = row.subjects[0];
  if (row.group === 'SCHEDULE' && owner && ['FACULTY', 'DEAN'].includes(owner.role)
    && !row.eventType.startsWith('NOTICE_') && !row.eventType.startsWith('FACULTY_STATUS_')) return 'calendar';
  if ((row.group === 'ACCOUNT' || row.group === 'TERM') && row.detailLines.length) return 'facts';
  return null;
}
