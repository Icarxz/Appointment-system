// One source for the words users read (owner glossary, doc 6, approved Dec 11 2026). Import from here instead of typing the
// words again, so the same thing is never called two names. The check in terms.test.mjs fails on the BANNED words.

export const TERMS = {
  /** The thing a student books. Short form "the consultation" only in a sentence that already said it. */
  appointment: 'consultation appointment',
  appointments: 'consultation appointments',
  /** What a student does (never "appoint", "book" or "schedule"). */
  requestAction: 'Request a consultation appointment',
  /** A faculty member's open times. */
  hours: 'consultation hours',
  faculty: 'faculty member',
  /** The same, as a field label or column heading. */
  facultyLabel: 'Faculty Member',
  admin: 'System Administrator',
  /** The field a student fills in. */
  purpose: 'Purpose',
  /** The two dates of a request (panelist request, CCIS Sync 18; owner, Dec 27, 2026). The consultation date is the day the
   *  consultation takes place (always bold); "Requested on" is when the student sent the request (plain, smaller). */
  consultationDate: 'Consultation date',
  requestedOn: 'Requested on',
  /** The one word for logging in (owner, Dec 10: "Log in", never "Sign in"). */
  logIn: 'Log in',
  /** Landing page section that lists what the student does (was "How it Works"). */
  howToTitle: 'How to Request a Consultation Appointment',
  howToNav: 'How to Request',
  /** What a faculty member does with a request. */
  approve: 'Approve',
  reject: 'Reject',
  /** What a student does with a different time that was offered (owner, Dec 11). Faculty members never "decline". */
  declineOffer: 'Decline',
  /** Request states. */
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  completed: 'Completed',
  missed: 'Missed',
  /** Free places in a group session. */
  spot: 'spot',
  spots: 'spots',
  /** How requests for the same hour are answered (same Purpose, up to 3 students: owner, Dec 12, 2026). */
  answerRule: 'approves one, or up to 3 with the same Purpose together',
  /** The two schedules side by side in the import review (panelist request 4, CCIS Sync 14). */
  scheduleCurrent: 'Current',
  scheduleNew: 'New',
  /** The two sides of a change in a schedule: the Old one until the date, the New one from it. */
  scheduleOld: 'Old',
  /** CCIS Sync 17 (owner, Dec 27 2026): a faculty member or Dean offers a new time for an approved consultation appointment. */
  reschedule: 'Reschedule',
  newTimeOffered: 'New time offered',
  acceptNewTime: 'Accept new time',
  /** After declining the new time offered, the student's two choices. */
  chooseAnotherTime: 'Choose another time',
  cancelConsultation: 'Cancel the consultation',
} as const;

/** Words that must not appear in user-facing text, each with the word to use instead. Ask the owner before adding one. */
export const BANNED: { pattern: RegExp; use: string; except?: RegExp }[] = [
  { pattern: /\bappoint(s|ed|ing)?\b/i, use: 'request (a consultation appointment)' },
  { pattern: /\bset an appointment\b/i, use: 'request a consultation appointment' },
  // Why a student asks is the Purpose; a Reason is why something was cancelled, rejected or missed (owner, Dec 12, 2026).
  { pattern: /\b(top reasons|faculty or reason)\b/i, use: 'Purpose' },
  { pattern: /\btick(s|ed|ing)?\b/i, use: 'check (a box)' }, // owner, Dec 12, 2026
  { pattern: /\bschedule (your|a) consultation\b/i, use: 'request a consultation appointment' },
  { pattern: /\bbook(s|ed|ing)?\b/i, use: 'request' },
  { pattern: /\b(professor|prof\.?|teacher|instructor)s?\b/i, use: 'faculty member' },
  { pattern: /\bconsultants?\b/i, use: 'faculty member' },
  { pattern: /\boffice hours\b/i, use: 'consultation hours' },
  // Allowed only where a student answers an offered time: the "Decline" button, "Offer declined", "accept or decline".
  { pattern: /\bdeclin(e|es|ed|ing)\b/i, use: 'reject', except: /\boffer(ed|s)?\b|\baccepts? or declines?\b|^Decline$/i },
  { pattern: /\bseats?\b/i, use: 'spot / spots' },
  { pattern: /\blive status\b/i, use: 'Status, My Status' },
  { pattern: /\bpurpose of (your )?meeting\b/i, use: 'Purpose' },
  { pattern: /\bsign(ed|ing)?[ -]in\b/i, use: 'log in' },
  { pattern: /\bLogin\b/, use: 'Log in (verb) or Logged in' }, // capital L only: the API value 'LOGIN' is not text
];

/** Every banned word found in one sentence or label, with its replacement. Empty when the text is clean. */
export function findBanned(text: string): { word: string; use: string }[] {
  const found: { word: string; use: string }[] = [];
  for (const { pattern, use, except } of BANNED) {
    if (except?.test(text)) continue;
    const m = text.match(pattern);
    if (m) found.push({ word: m[0], use });
  }
  return found;
}
