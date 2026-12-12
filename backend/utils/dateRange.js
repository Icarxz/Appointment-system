// The "from" and "to" dates of a request (?from=2026-08-01&to=2026-12-31), checked. Both are optional.
// Returns { from, to, manilaRange } or { error }. manilaRange is for timestamps: the same days in Manila time.
const { isValidDateString } = require('./termCalendar');

function parseDateRange(query) {
  const from = query.from === undefined ? '' : String(query.from).trim();
  const to = query.to === undefined ? '' : String(query.to).trim();
  if ((from && !isValidDateString(from)) || (to && !isValidDateString(to))) {
    return { error: 'Use valid from and to dates in YYYY-MM-DD format.' };
  }
  if (from && to && from > to) return { error: 'The from date must not be after the to date.' };
  return {
    from,
    to,
    manilaRange: {
      ...(from ? { $gte: new Date(`${from}T00:00:00.000+08:00`) } : {}),
      ...(to ? { $lte: new Date(`${to}T23:59:59.999+08:00`) } : {}),
    },
  };
}

module.exports = { parseDateRange };
