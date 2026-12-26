// CCIS Sync 12: History > Consultations "As employee | As student", and the role-change checkbox that keeps the earlier side.
// The side is the one the person was on in that consultation (the server's historyRole), never guessed from dates:
// STUDENT = they made the request, FACULTY = they answered it as the faculty member or Dean.

export type ConsultationSide = 'STUDENT' | 'FACULTY';
export type SideCounts = Record<ConsultationSide, number>;

export const SIDE_LABELS: Record<ConsultationSide, string> = { FACULTY: 'As employee', STUDENT: 'As student' };
export const SIDE_ORDER: ConsultationSide[] = ['FACULTY', 'STUDENT'];

export const sideOfRole = (role: string): ConsultationSide => (role === 'STUDENT' ? 'STUDENT' : 'FACULTY');

/** The switch is offered only when the person has consultations on both sides. */
export const showSideSwitch = (sides?: Partial<SideCounts> | null) => !!sides && (sides.STUDENT || 0) > 0 && (sides.FACULTY || 0) > 0;

/** The side to ask the server for: the chosen one while the switch is shown, else every consultation (''). */
export const activeSide = (sides: Partial<SideCounts> | null | undefined, chosen: ConsultationSide): ConsultationSide | '' =>
  (showSideSwitch(sides) ? chosen : '');

/** A role change between Student and Faculty or Dean moves the person to the other side; Faculty <-> Dean does not. */
export const crossesSides = (fromRole: string, toRole: string) => ['STUDENT', 'FACULTY', 'DEAN'].includes(fromRole)
  && ['STUDENT', 'FACULTY', 'DEAN'].includes(toRole) && sideOfRole(fromRole) !== sideOfRole(toRole);

/** The checkbox in the role-change question, or null when the change keeps the person on the same side. Ticked by default. */
export function keepEarlierChoice(fromRole: string, toRole: string) {
  if (!crossesSides(fromRole, toRole)) return null;
  return {
    label: `Keep their earlier consultation records visible as "${SIDE_LABELS[sideOfRole(fromRole)]}"`,
    help: 'If you untick this, only this person stops seeing them in their History. Nothing is deleted, and the Admin still sees every record.',
  };
}

/** For the Admin: a line when the consultations on screen are hidden from the person's own History. */
export function hiddenSideNote(name: string, hidden: ConsultationSide[] | undefined, side: ConsultationSide | '') {
  const shown = (hidden || []).filter((s) => !side || s === side);
  if (!shown.length) return '';
  const what = shown.map((s) => `"${SIDE_LABELS[s]}"`).join(' and ');
  return `${name || 'This person'} does not see the consultations ${what} in their own History. This was chosen when the role changed.`;
}
