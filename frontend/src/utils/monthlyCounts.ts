// CCIS Sync 13: consultations per month, by the scheduled date (YYYY-MM-DD, already a Manila day).
// Completed, Missed (by the student or the faculty member) and Cancelled (by either) are counted; Total = those three.
// Pending, Approved and Rejected are not consultations yet, so they are left out.
// The same rules as backend/utils/monthlyCounts.js, which counts History > Consultations.

export interface MonthCount { month: string; label: string; completed: number; missed: number; cancelled: number; total: number }
export interface MonthlyCounts { rows: MonthCount[]; total: Omit<MonthCount, 'month' | 'label'> }

const BUCKET: Record<string, 'completed' | 'missed' | 'cancelled'> = {
  COMPLETED: 'completed',
  'MISSED (STUDENT)': 'missed', 'MISSED (FACULTY)': 'missed',
  'CANCELLED BY STUDENT': 'cancelled', 'CANCELLED BY FACULTY': 'cancelled',
  'CANCELLED (FACULTY ON LEAVE)': 'cancelled', // an older status, still on some records (reportMetrics counts it too)
};
export const COUNTED_STATUSES = Object.keys(BUCKET);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const monthLabel = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const nextMonth = (key: string) => {
  const year = Number(key.slice(0, 4)); const month = Number(key.slice(5, 7));
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
};

/** One row per month from the first to the last month of the range (or of the records when the range is open), empty months included. */
export function monthlyCounts(records: ({ date?: unknown; status?: unknown } | null | undefined)[], { from = '', to = '' } = {}): MonthlyCounts {
  const byMonth = new Map<string, { completed: number; missed: number; cancelled: number }>();
  for (const record of records || []) {
    const bucket = BUCKET[String(record?.status)];
    const date = record?.date;
    if (!bucket || typeof date !== 'string' || !DATE_RE.test(date)) continue;
    if ((from && date < from) || (to && date > to)) continue;
    const key = date.slice(0, 7);
    const row = byMonth.get(key) || { completed: 0, missed: 0, cancelled: 0 };
    row[bucket] += 1;
    byMonth.set(key, row);
  }
  const keys = [...byMonth.keys()].sort();
  const first = from ? from.slice(0, 7) : keys[0];
  const last = to ? to.slice(0, 7) : keys[keys.length - 1];
  const rows: MonthCount[] = [];
  if (first && last) {
    for (let key = first; key <= last && rows.length < 600; key = nextMonth(key)) {
      const row = byMonth.get(key) || { completed: 0, missed: 0, cancelled: 0 };
      rows.push({ month: key, label: monthLabel(key), ...row, total: row.completed + row.missed + row.cancelled });
    }
  }
  const total = rows.reduce((sum, row) => ({
    completed: sum.completed + row.completed, missed: sum.missed + row.missed, cancelled: sum.cancelled + row.cancelled, total: sum.total + row.total,
  }), { completed: 0, missed: 0, cancelled: 0, total: 0 });
  return { rows, total };
}
