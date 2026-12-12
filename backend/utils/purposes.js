// The Purpose of a consultation is free text: picked from the standard list or typed by the student.
// "thesis  consultation" and "Thesis Consultation" are the same Purpose.
const purposeText = (value) => String(value || '').trim().replace(/\s+/g, ' ');
const purposeKey = (value) => purposeText(value).toLowerCase();

// The choices of a Purpose filter: each Purpose once, in alphabetical order. The spelling with capitals is shown.
function purposeOptions(reasons) {
  const byKey = new Map();
  reasons.map(purposeText).filter(Boolean).sort() // capitals sort first
    .forEach((text) => { if (!byKey.has(purposeKey(text))) byKey.set(purposeKey(text), text); });
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

module.exports = { purposeKey, purposeOptions };
