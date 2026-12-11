// One source for the words users read (owner glossary, Dec 10 2026, doc 6). Import from here instead of typing the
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
  admin: 'System Administrator',
  /** The field a student fills in. */
  purpose: 'Purpose',
  /** The one word for logging in (owner, Dec 10: "Log in", never "Sign in"). */
  logIn: 'Log in',
  /** Landing page section that lists what the student does (was "How it Works"). */
  howToTitle: 'How to Request a Consultation Appointment',
  howToNav: 'How to Request',
} as const;

/** Words that must not appear in user-facing text, each with the word to use instead. Ask the owner before adding one. */
export const BANNED: { pattern: RegExp; use: string }[] = [
  { pattern: /\bappoint(s|ed|ing)?\b/i, use: 'request (a consultation appointment)' },
  { pattern: /\bset an appointment\b/i, use: 'request a consultation appointment' },
  { pattern: /\bschedule (your|a) consultation\b/i, use: 'request a consultation appointment' },
  { pattern: /\bbook(s|ed|ing)?\b/i, use: 'request' },
  { pattern: /\b(professor|prof\.?|teacher|instructor)s?\b/i, use: 'faculty member' },
  { pattern: /\bconsultants?\b/i, use: 'faculty member' },
  { pattern: /\boffice hours\b/i, use: 'consultation hours' },
  { pattern: /\bdeclin(e|es|ed|ing)\b/i, use: 'reject' },
  { pattern: /\bseats?\b/i, use: 'spot / spots' },
  { pattern: /\blive status\b/i, use: 'Status, My Status' },
  { pattern: /\bpurpose of (your )?meeting\b/i, use: 'Purpose' },
  { pattern: /\bsign(ed|ing)?[ -]in\b/i, use: 'log in' },
  { pattern: /\bLogin\b/, use: 'Log in (verb) or Logged in' }, // capital L only: the API value 'LOGIN' is not text
];

/** Every banned word found in `text`, with its replacement. Empty when the text is clean. */
export function findBanned(text: string): { word: string; use: string }[] {
  const found: { word: string; use: string }[] = [];
  for (const { pattern, use } of BANNED) {
    const m = text.match(pattern);
    if (m) found.push({ word: m[0], use });
  }
  return found;
}
