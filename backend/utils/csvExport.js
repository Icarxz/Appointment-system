// CSV export of the analytics reports. Pure functions (no database), so they can be unit-tested.
//
// Names, reasons and notes are typed by users. A text cell that starts with = + - @ (or a tab or
// carriage return) can be run as a formula when the file is opened in Excel or Sheets ("CSV
// injection"), so such text cells get a leading apostrophe and stay plain text. Numbers are not touched.
// Trade-off: Excel shows that apostrophe when it opens a CSV, so a name like "-Ana" appears as "'-Ana".
// The reports hold counts and labels, not student names, so this is rare in practice.

const { ALL_DATES, isAllDates, periodText } = require('./reportPeriod');

const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const csvRow = (cells) => cells.map(csvCell).join(',');

// sections: [{ title, header?: [...], rows: [[...], ...] }]. A UTF-8 byte-order mark is added so Excel reads
// names like "Niño" correctly. Lines end with CRLF as the CSV standard says.
function buildCsv(sections) {
  const lines = [];
  sections.forEach((s, i) => {
    if (i > 0) lines.push('');
    lines.push(csvRow([s.title]));
    if (s.header) lines.push(csvRow(s.header));
    (s.rows || []).forEach((r) => lines.push(csvRow(r)));
  });
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const pct = (n) => (n === null || n === undefined ? '' : `${n}%`);
const cohortLabel = (c) => [c.program, c.year ? `Year ${c.year}` : '', c.section].filter(Boolean).join(' ');

// The first lines of a report file say which period it covers.
const periodRow = (report) => ['Period (by consultation date)', periodText(report.period || ALL_DATES)];
const recentRows = ({ last4, prev4 }) => (last4 === null ? [] : [['Requests (last 4 weeks)', last4], ['Requests (the 4 weeks before)', prev4]]);

function commonSections({ purposes, cohorts, appeals, cohortTitle = 'Students by program, year level and section' }) {
  return [
    { title: 'Why students come', header: ['Purpose', 'Requests', 'Percent'], rows: (purposes?.items || []).map((p) => [p.label, p.count, `${p.percent}%`]) },
    { title: cohortTitle, header: ['Program / year / section', 'Students'], rows: (cohorts || []).map((c) => [cohortLabel(c), c.count]) },
    { title: 'Reasons students gave (record only)', header: ['Program / year / section', 'Reason', 'Count'], rows: (appeals?.rows || []).map((r) => [cohortLabel(r), r.reason, r.count]) },
  ];
}

function sharedReportCsv(report, { generatedAt, role }) {
  const k = report.kpis, o = report.outcomes;
  const sections = [
    { title: 'CCIS Sync: Reports & Analytics', rows: [['Generated', generatedAt], ['Prepared for', role], periodRow(report)] },
    { title: 'Summary', header: ['Measure', 'Value'], rows: [
      ['Requests (total)', k.requests.total], ...recentRows(k.requests),
      ['Completed', k.completed.total], ['Missed by students', k.missed.student], ['Missed by faculty', k.missed.faculty],
      ['Cancelled by students', o.cancelledStudent], ['Cancelled by faculty', o.cancelledFaculty],
      ['Rejected by faculty', o.declined], ['Expired (not answered in time)', o.expired],
      ['Upcoming (approved)', o.upcoming], ['Other / older status', o.other], ['Pending (not in Requests)', o.pending],
      ['Completion rate', pct(k.completionRate)], ['Missed rate', pct(k.missedRate)], ['Active faculty', k.activeFaculty],
    ] },
    { title: 'Faculty load', header: ['Faculty', 'Requests', 'Completed'], rows: (report.facultyLoad || []).map((f) => [f.name, f.requests, f.completed]) },
    ...commonSections({ purposes: report.purposes, cohorts: report.cohortStudents, appeals: report.appeals,
      ...(isAllDates(report.period || ALL_DATES) ? {} : { cohortTitle: 'Registered students today by program, year level and section (not limited to the period)' }) }),
    { title: 'Reasons summary', rows: [['Reason rate', pct(report.appeals?.summary?.appealRate)], ['Student reasons', report.appeals?.summary?.total], ['Faculty reasons', report.appeals?.summary?.faculty?.made]] },
  ];
  if (report.accountHealth) {
    sections.push({ title: 'Profile completion (counts only)', header: ['Role', 'Complete', 'Incomplete'], rows: (report.accountHealth.profile || []).map((p) => [p.role, p.complete, p.incomplete]) });
  }
  return buildCsv(sections);
}

function facultyReportCsv(report, { generatedAt, name }) {
  const k = report.kpis, o = report.outcomes;
  return buildCsv([
    { title: 'CCIS Sync: My Analytics', rows: [['Generated', generatedAt], ['Faculty', name], periodRow(report)] },
    { title: 'Summary', header: ['Measure', 'Value'], rows: [
      ['Requests (total)', k.requests.total], ...recentRows(k.requests),
      ['Completed', k.completed.total], ['Approved', k.approved.total], ['Rejected', o.declined], ['Expired (not answered in time)', o.expired],
      ['Missed by students', o.studentNoShows], ['Missed by me', o.missedByFaculty],
      ['Cancelled by students', o.cancelledByStudent], ['Cancelled by me', o.cancelledByFaculty],
      ['Upcoming (approved)', o.upcoming], ['Other / older status', o.other], ['Pending (not in Requests)', o.pending],
      ['Completion rate', pct(k.completionRate)], ['Missed rate', pct(k.missedRate)], ['Approval rate', pct(o.approvalRate)],
      ['Different students', report.students?.uniqueStudents],
    ] },
    ...commonSections({ purposes: report.students?.purposes, cohorts: report.students?.cohorts, appeals: report.appeals }),
  ]);
}

module.exports = { csvCell, csvRow, buildCsv, sharedReportCsv, facultyReportCsv };
