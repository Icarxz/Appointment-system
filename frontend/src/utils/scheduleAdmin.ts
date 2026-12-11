// The Admin's view of someone else's schedule editor (owner decision, Dec 10 2026: option A). The Admin manages the
// schedule tabs and changes classes; consultation hours and added hours are shown but locked, because only their owner
// may change them (the server refuses too: editableTypes in routes/scheduleSets.js). Pure, so node --test can check it.

export type EntryKind = 'class' | 'consultation' | 'added';

/** Can this viewer change an entry of this kind? */
export const canChange = (kind: EntryKind, asAdmin: boolean): boolean => !asAdmin || kind === 'class';

/** Shown when the Admin clicks consultation hours, and as their tooltip. */
export const lockedHoursText = (ownerName: string): string => `Only ${ownerName || 'the faculty member'} can change consultation hours.`;

/** The editor's intro line. */
export function editorIntro(ownerName: string, asAdmin: boolean): string {
  const who = ownerName || 'the faculty member';
  return asAdmin
    ? `Add, edit, or remove ${who}'s class schedules. Consultation hours are shown, but only ${who} can change them. Their weekly view updates after you save.`
    : 'Add, edit, or remove class schedules and consultation hours. Your weekly view updates after you save.';
}
