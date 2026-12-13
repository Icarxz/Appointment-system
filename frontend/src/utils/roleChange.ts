import { ROLE_LABELS } from './roleTimeline.ts';

export interface OpenAppointments { pending: number; approved: number }

interface Change { name: string; fromRole: string; toRole: string; open: OpenAppointments }

const NO_ANSWER = 'They stay, but after the change this person can no longer approve, reject, cancel or complete them, and the Admin cannot do it either. '
  + 'A request nobody answers is rejected at its start time, and an approved one becomes Missed by Faculty at the end of its day. '
  + 'To avoid this, press Cancel and ask this person to answer or cancel them first.';

function effectOf(fromRole: string, toRole: string): string {
  if (toRole === 'STUDENT') return NO_ANSWER;
  if (fromRole === 'STUDENT') {
    return 'They stay, and the faculty member can still answer them, but after the change this person can no longer cancel them. '
      + 'If they should not take place, press Cancel and ask this person to cancel them first.';
  }
  return toRole === 'DEAN'
    ? 'They stay. A Dean sees them in the Requests page only while student requests are on in Consultation Settings, so ask this person to turn them on.'
    : 'They stay in the Requests page, where this person can still answer them.';
}

/** What the Admin reads before a role is changed. The server counts the appointments (code CONFIRM_ROLE_CHANGE). */
export function roleChangeText({ name, fromRole, toRole, open }: Change) {
  const total = open.pending + open.approved;
  const kinds = [open.pending && `${open.pending} pending request${open.pending === 1 ? '' : 's'}`, open.approved && `${open.approved} approved`].filter(Boolean);
  return {
    title: `Change ${name} from ${ROLE_LABELS[fromRole] || fromRole} to ${ROLE_LABELS[toRole] || toRole}?`,
    count: total
      ? `${name} has ${total} open consultation appointment${total === 1 ? '' : 's'}: ${kinds.join(' and ')}.`
      : `${name} has no open consultation appointments.`,
    effect: total ? effectOf(fromRole, toRole) : '',
    logOut: 'This person is logged out and logs in again with the new role. Their history stays.',
    confirmLabel: 'Change role',
  };
}
