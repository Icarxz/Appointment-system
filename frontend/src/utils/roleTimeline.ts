// The roles one account has had, from its first day. Used by History (Account) and My Profile, so both tell the same story.

export const ROLE_LABELS: Record<string, string> = { STUDENT: 'Student', FACULTY: 'Faculty', DEAN: 'Dean', ADMIN: 'Admin' };

export interface RoleChange { occurredAt: string; details: { fromRole?: unknown; toRole?: unknown } }
/** since is null when the first day is not on record; until is null for the role the person has now. */
export interface RolePeriod { role: string; since: string | null; until: string | null }

const label = (role: string) => ROLE_LABELS[role] || role;

export function roleTimeline(currentRole: string, activatedAt: string | null | undefined, changes: RoleChange[]): RolePeriod[] {
  const steps = changes.filter((c) => c.details?.toRole)
    .sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime());
  // A role can be changed before the account becomes active; its first role then started on an unknown day.
  const known = activatedAt && (!steps.length || new Date(activatedAt) <= new Date(steps[0].occurredAt));
  const timeline: RolePeriod[] = [{ role: label(String(steps[0]?.details.fromRole || currentRole)), since: known ? activatedAt : null, until: null }];
  for (const step of steps) {
    timeline[timeline.length - 1].until = step.occurredAt;
    timeline.push({ role: label(String(step.details.toRole)), since: step.occurredAt, until: null });
  }
  return timeline;
}

export function rolePeriodText({ role, since, until }: RolePeriod, format: (iso: string) => string): string {
  if (since && until) return `${role} from ${format(since)} to ${format(until)}`;
  if (since) return `${role} since ${format(since)}`;
  return until ? `${role} until ${format(until)}` : role;
}
