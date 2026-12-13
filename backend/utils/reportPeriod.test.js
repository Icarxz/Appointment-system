// Analytics for a chosen period (comment 9): which days count, and how the charts are cut up.
// Run from backend/: node --test utils/reportPeriod.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { chartBuckets, countInBuckets } = require('./reportPeriod');
const { buildSharedReport } = require('./reportMetrics');
const { buildFacultyAnalytics } = require('./facultyAnalytics');
const { sharedReportCsv, facultyReportCsv } = require('./csvExport');

const SEM1 = { from: '2026-08-01', to: '2026-12-31' };
const faculty = { _id: 'f1', name: 'Sample Faculty', role: 'FACULTY', accountStatus: 'ACTIVE' };
let n = 0;
const apt = (o) => ({ status: 'COMPLETED', date: '2026-10-20', time: '09:00', studentId: 's1', studentName: 'Maria Santos', studentSection: 'BS INFO 4D', facultyId: 'f1', reason: 'Thesis Consultation', createdAt: '2026-10-15T02:00:00Z', n: ++n, ...o });
const shared = (appointments, period, todayIso = '2026-12-12', extra = {}) => buildSharedReport({ appointments, users: [faculty], todayIso, period, ...extra });
const total = (series) => series.reduce((s, p) => s + p.value, 0);

test('a short period is charted per day, a semester per week, an academic year per month, several years per year', () => {
  assert.deepEqual([chartBuckets('2026-11-02', '2026-11-08').unit, chartBuckets('2026-11-02', '2026-11-08').keys.length], ['day', 7]);
  assert.equal(chartBuckets('2026-11-01', '2026-11-30').unit, 'week');
  assert.equal(chartBuckets(SEM1.from, SEM1.to).unit, 'week');
  const year = chartBuckets('2026-08-01', '2027-07-31');
  assert.deepEqual([year.unit, year.keys.length, year.keys[0].label, year.keys[11].label], ['month', 12, "Aug '26", "Jul '27"]);
  const long = chartBuckets('2020-03-01', '2026-12-31');
  assert.deepEqual([long.unit, long.keys.length, long.keys[0].label], ['year', 7, '2020']);
});

test('weeks start on Monday, and the first one starts on the first day of the period', () => {
  const { keys } = chartBuckets('2026-08-01', '2026-08-31'); // August 1, 2026 is a Saturday
  assert.deepEqual(keys.map((k) => k.label), ['8/1', '8/3', '8/10', '8/17', '8/24', '8/31']);
});

test('each day lands in the week it belongs to, and days before the first one are left out', () => {
  const buckets = chartBuckets('2026-08-01', '2026-08-31');
  assert.deepEqual(countInBuckets(buckets, ['2026-07-31', '2026-08-02', '2026-08-03', '2026-08-09', '2026-08-31', '', undefined]).map((p) => p.value), [1, 2, 0, 0, 0, 1]);
});

test('only consultations dated in the period count, the first and last day included', () => {
  const r = shared([
    apt({ date: '2026-07-31' }), apt({ date: '2026-08-01' }), apt({ date: '2026-12-31', status: 'APPROVED' }), apt({ date: '2027-01-01' }),
    apt({ date: '2026-07-31', status: 'PENDING' }), apt({ date: '2026-12-15', status: 'PENDING' }),
  ], SEM1);
  assert.deepEqual([r.kpis.requests.total, r.kpis.completed.total, r.outcomes.pending, r.outcomes.upcoming], [2, 1, 1, 1]);
  assert.deepEqual([r.facultyLoad[0].requests, r.facultyOutcomes[0].completed, r.purposes.total, r.studentOutcomes[0].completed], [2, 1, 2, 1]);
  assert.deepEqual(r.drilldown.requests.students, [{ name: 'Maria Santos', count: 2 }]);
  assert.deepEqual(r.period, SEM1);
});

test('a period has no "last 4 weeks" numbers, because those follow today and not the period', () => {
  const r = shared([apt({})], SEM1);
  assert.deepEqual([r.kpis.requests.last4, r.kpis.requests.prev4], [null, null]);
});

test('the charts cover the period: consultations by their date, requests by the day they were sent', () => {
  const r = shared([
    apt({ date: '2026-08-05', createdAt: '2026-07-30T02:00:00Z' }), // sent before the semester
    apt({ date: '2027-01-05', createdAt: '2026-12-10T02:00:00Z' }), // sent in the semester for the next one
    apt({ date: '2026-12-31', status: 'APPROVED', createdAt: '2026-12-09T02:00:00Z' }),
  ], SEM1);
  assert.equal(r.chartUnit, 'week');
  assert.deepEqual([total(r.weekly), r.weekly.find((p) => p.label === '8/3').value, r.weekly.at(-1).label], [2, 1, '12/28']);
  assert.deepEqual([total(r.weeklyCreated), r.weeklyCreated.find((p) => p.label === '12/7').value], [2, 2]);
});

test('requests sent and missed consultations stop at this week; nothing can be there yet', () => {
  const r = shared([apt({ status: 'MISSED (STUDENT)' })], SEM1, '2026-12-12');
  assert.deepEqual([r.weeklyCreated.at(-1).label, r.weeklyMissed.at(-1).label, total(r.weeklyMissed)], ['12/7', '12/7', 1]);
  assert.deepEqual(shared([], { from: '2027-01-01', to: '2027-04-30' }).weeklyCreated, []);
});

test('a custom period with one open end is charted up to the first or last consultation', () => {
  const rows = [apt({ date: '2026-10-05', createdAt: '2026-10-01T02:00:00Z' }), apt({ date: '2026-10-26', createdAt: '2026-10-15T02:00:00Z' })];
  const r = shared(rows, { from: '2026-10-01', to: '' });
  assert.deepEqual([r.weekly[0].label, r.weekly.at(-1).label, total(r.weekly)], ['10/1', '10/26', 2]);
  const until = shared(rows, { from: '', to: '2026-10-31' });
  assert.deepEqual([until.weekly[0].label, total(until.weekly)], ['10/1', 2]);
  assert.deepEqual(shared([], { from: '2026-10-01', to: '' }).weekly, []);
});

test('a very long custom period is cut to the days that have something', () => {
  const r = shared([apt({ date: '2026-10-05', createdAt: '2026-10-01T02:00:00Z' })], { from: '0002-01-01', to: '9999-12-31' });
  assert.ok(r.weekly.length < 10, `${r.weekly.length} points`);
  assert.equal(total(r.weekly), 1);
});

test('All dates is the same report as without a period', () => {
  const rows = [apt({}), apt({ date: '2025-09-01', createdAt: '2025-08-30T02:00:00Z' }), apt({ status: 'PENDING', date: '2026-12-14' }), apt({ status: 'MISSED (FACULTY)', date: '2026-12-01' })];
  const all = shared(rows, { from: '', to: '' });
  assert.deepEqual(all, shared(rows, undefined));
  assert.deepEqual([all.kpis.requests.total, all.kpis.requests.last4, all.weekly.length, all.weeklyCreated.length, all.chartUnit], [3, 1, 8, 8, 'week']);
});

test('the number of registered students, gender and account health do not change with the period', () => {
  const users = [faculty, { _id: 's1', name: 'Maria Santos', role: 'STUDENT', accountStatus: 'ACTIVE', programPosition: 'BS INFO 4D', gender: 'Female' }];
  const build = (period) => buildSharedReport({ appointments: [apt({})], users, todayIso: '2026-12-12', period, includeAccountHealth: true });
  const past = build({ from: '2020-01-01', to: '2020-12-31' }), all = build(undefined);
  for (const key of ['cohortStudents', 'gender', 'accountHealth']) assert.deepEqual(past[key], all[key], key);
  assert.equal(past.kpis.activeFaculty, 1);
});

test('a faculty member\'s own analytics follow the period too', () => {
  const rows = [apt({}), apt({ date: '2026-03-10', studentId: 's2', studentName: 'Ana Cruz', createdAt: '2026-03-01T02:00:00Z' }), apt({ status: 'PENDING', date: '2026-03-12', createdAt: '2026-03-01T02:00:00Z' })];
  const r = buildFacultyAnalytics({ appointments: rows, todayIso: '2026-12-12', period: SEM1 });
  assert.deepEqual([r.kpis.requests.total, r.kpis.approved.total, r.kpis.approved.last4, r.outcomes.pending, r.students.uniqueStudents, total(r.weekly), total(r.weeklyCreated)], [1, 1, null, 0, 1, 1, 1]);
  assert.deepEqual([r.period, r.chartUnit], [SEM1, 'week']);
  assert.deepEqual(buildFacultyAnalytics({ appointments: rows, todayIso: '2026-12-12', period: { from: '', to: '' } }), buildFacultyAnalytics({ appointments: rows, todayIso: '2026-12-12' }));
});

test('the CSV files say which period they cover, and leave out the 4-week lines', () => {
  const s = sharedReportCsv(shared([apt({})], SEM1), { generatedAt: 'now', role: 'DEAN' });
  assert.match(s, /Period \(by consultation date\),2026-08-01 to 2026-12-31\r\n/);
  assert.doesNotMatch(s, /4 weeks/);
  assert.match(s, /Registered students today by program, year level and section \(not limited to the period\)/);
  const f = facultyReportCsv(buildFacultyAnalytics({ appointments: [apt({})], todayIso: '2026-12-12', period: { from: '2026-08-01', to: '' } }), { generatedAt: 'now', name: 'Sample Faculty' });
  assert.match(f, /Period \(by consultation date\),From 2026-08-01\r\n/);
  assert.doesNotMatch(f, /4 weeks/);
  const all = sharedReportCsv(shared([apt({})]), { generatedAt: 'now', role: 'DEAN' });
  assert.match(all, /Period \(by consultation date\),All dates\r\n/);
  assert.match(all, /Requests \(last 4 weeks\)/);
});
