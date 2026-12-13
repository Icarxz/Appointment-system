// The period of an Analytics report: which days count, and how its charts are cut into days, weeks, months or years.
// Pure (no database). Dates are Manila "YYYY-MM-DD" strings; '' means open ended, and both '' means all dates.
const { mondayOf, shiftIso } = require('./analyticsHelpers');

const ALL_DATES = { from: '', to: '' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 3600 * 1000;

const isAllDates = (period) => !period.from && !period.to;
const inPeriod = (day, period) => Boolean(day) && (!period.from || day >= period.from) && (!period.to || day <= period.to);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

// "2026-08-01 to 2026-12-31", for the CSV file.
function periodText(period) {
  if (isAllDates(period)) return 'All dates';
  if (!period.to) return `From ${period.from}`;
  return period.from ? `${period.from} to ${period.to}` : `Until ${period.to}`;
}

const dayMonth = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const UNITS = {
  day: { next: (iso) => shiftIso(iso, 1), label: dayMonth },
  week: { next: (iso) => shiftIso(mondayOf(iso).toISOString().slice(0, 10), 7), label: dayMonth },
  month: {
    next: (iso) => { const [y, m] = iso.split('-').map(Number); return m === 12 ? `${String(y + 1).padStart(4, '0')}-01-01` : `${iso.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01`; },
    label: (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} '${iso.slice(2, 4)}`,
  },
  year: { next: (iso) => `${String(Number(iso.slice(0, 4)) + 1).padStart(4, '0')}-01-01`, label: (iso) => iso.slice(0, 4) },
};

// One chart point per day (up to two weeks), week (about half a year, so a semester), month (three years) or year.
// The first point starts on the first day of the period, even in the middle of a week or month.
function chartBuckets(from, to) {
  const days = daysBetween(from, to);
  const unit = days <= 14 ? 'day' : days <= 190 ? 'week' : days <= 1100 ? 'month' : 'year';
  const keys = [];
  for (let start = from; start <= to; start = UNITS[unit].next(start)) keys.push({ key: start, label: UNITS[unit].label(start) });
  return { unit, keys };
}

// days: one "YYYY-MM-DD" per item. Returns [{ label, value }], one per bucket; days before the first one are left out.
function countInBuckets({ keys }, days) {
  const counts = keys.map(() => 0);
  days.forEach((day) => {
    if (!day) return;
    let i = keys.length - 1;
    while (i >= 0 && keys[i].key > day) i -= 1;
    if (i >= 0) counts[i] += 1;
  });
  return keys.map((k, i) => ({ label: k.label, value: counts[i] }));
}

// The days the charts show. An open end stops at the first or last day that has something, and so does a period
// of more than about three years, so a mistyped year does not give hundreds of empty points. null when there is nothing to show.
function chartDays(period, days) {
  const wide = !period.from || !period.to || daysBetween(period.from, period.to) > 1100;
  if (!wide) return period;
  const sorted = days.filter((day) => inPeriod(day, period)).sort();
  return sorted.length ? { from: sorted[0], to: sorted[sorted.length - 1] } : null;
}

module.exports = { ALL_DATES, isAllDates, inPeriod, periodText, chartBuckets, countInBuckets, chartDays };
