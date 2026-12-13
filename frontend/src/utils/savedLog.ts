// The period and Purpose filters of the faculty Consultation Log, for Saved consultations only: a consultation
// that still has to be completed has a 24-hour limit, so these filters never hide one. The Consultation Records of the
// Admin and the Dean use the same period rule. Pure functions.

// The Purpose is free text, so "thesis  consultation" and "Thesis Consultation" are the same one.
// Same rule as the History filter (backend utils/purposes.js).
const purposeText = (value?: string | null) => String(value || '').trim().replace(/\s+/g, ' ');
const purposeKey = (value?: string | null) => purposeText(value).toLowerCase();

/** The choices of the Purpose filter: each Purpose once, in alphabetical order. */
export function purposeOptions(reasons: (string | null | undefined)[]): string[] {
  const byKey = new Map<string, string>();
  reasons.map(purposeText).filter(Boolean).sort() // capitals sort first, so the spelling with capitals is kept
    .forEach((text) => { if (!byKey.has(purposeKey(text))) byKey.set(purposeKey(text), text); });
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** from / to: scheduled dates ("YYYY-MM-DD"), '' = open. purpose '' = all. */
export function filterSaved<T extends { date: string; reason?: string }>(rows: T[], { from, to, purpose }: { from: string; to: string; purpose: string }): T[] {
  return rows.filter((r) => (!from || r.date >= from) && (!to || r.date <= to) && (!purpose || purposeKey(r.reason) === purposeKey(purpose)));
}
