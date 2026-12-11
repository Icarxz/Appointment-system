// The new-semester job: it must not add schedule rows, because the app reads rows by schedule tab and a copy would show
// twice. The real job and the real schedule reads run; only the database calls, the clock, the notice and the history
// writer are replaced. Run from backend/: node --test jobs/semesterCarryOver.test.js
const test = require('node:test');
const assert = require('node:assert/strict');

const FACULTY = '64b000000000000000000001';
const TAB = '64b0000000000000000000b1';
const S1 = '2026-2027-S1', S2 = '2026-2027-S2';
const MONDAY = '2027-01-04'; // in the 2nd semester of the default calendar

// Replaced before the job is loaded (it takes these functions when it loads).
let today = MONDAY;
const sent = [], logged = [];
const manilaTime = require('../utils/manilaTime');
const realNow = manilaTime.manilaNow;
Object.assign(manilaTime, { manilaNow: (...a) => ({ ...realNow(...a), dateStr: today, dayOfWeek: 1 }) });
Object.assign(require('../utils/notify'), { notify: async (to, n) => { sent.push({ to: [].concat(to).map(String), ...n }); } });
Object.assign(require('../utils/historyEvents'), { appendHistoryEvent: async (e) => { logged.push(e); } });

const MODELS = {
  classes: require('../models/Schedule'),
  official: require('../models/ConsultationHours'),
  added: require('../models/AddedConsultationHours'),
};
const FacultySemester = require('../models/FacultySemester');
const rows = { classes: [], official: [], added: [] };
let semesters = [];
let tabs = [];

const query = (list) => ({ select() { return this; }, sort() { return this; }, lean: async () => list.map(r => ({ ...r })) });
for (const [kind, Model] of Object.entries(MODELS)) {
  Model.find = (f = {}) => query(rows[kind].filter(r => f.semesterKey === undefined || r.semesterKey === f.semesterKey));
  Model.insertMany = async (docs) => { rows[kind].push(...docs); };
}
require('../models/User').find = () => query([{ _id: FACULTY }]);
require('../models/Term').find = () => query([]);
require('../models/ScheduleSet').find = () => query(tabs);
require('../models/ScheduleState').find = () => query([]);
require('../models/ScheduleActivation').find = () => query([]);
FacultySemester.find = () => query(semesters);
FacultySemester.create = async (doc) => {
  if (semesters.some(s => s.semesterKey === doc.semesterKey)) throw Object.assign(new Error('duplicate'), { code: 11000 });
  semesters.push({ _id: `sem-${semesters.length}`, ...doc });
  return semesters.at(-1);
};
FacultySemester.updateOne = async ({ _id }, { $set }) => { Object.assign(semesters.find(s => s._id === _id), $set); };

const { carryOverSchedules } = require('./semesterCarryOver');
const { entriesOn } = require('../utils/scheduleResolver');

function setUp({ withTabs = false, semesterKey = S1, records = [{ facultyId: FACULTY, semesterKey: S1, alternation: false }] } = {}) {
  today = MONDAY;
  sent.length = 0; logged.length = 0;
  tabs = withTabs ? [{ _id: TAB, facultyId: FACULTY, slot: 1, name: 'Schedule 1', deleted: false }] : [];
  semesters = records.map((r, i) => ({ _id: `sem-${i}`, ...r }));
  const row = (id, extra) => ({ _id: id, facultyId: FACULTY, semesterKey, scheduleSetId: withTabs ? TAB : null, weekSet: 'ALL', dayOfWeek: 1, ...extra });
  rows.classes = [row('c1', { subject: 'IT 101', room: 'Room 1', startTime: '08:00', endTime: '10:00' })];
  rows.official = [row('h1', { startTime: '13:00', endTime: '15:00' })];
  rows.added = [row('a1', { startTime: '15:00', endTime: '16:00', repeat: true })];
}
const shown = async () => {
  const d = await entriesOn(FACULTY, MONDAY);
  return { classes: d.classes.length, official: d.official.length, added: d.added.length };
};

for (const withTabs of [false, true]) {
  test(`a new semester shows each class and hour once (${withTabs ? 'with' : 'without'} schedule tabs)`, async () => {
    setUp({ withTabs });
    assert.deepEqual(await shown(), { classes: 1, official: 1, added: 1 });
    await carryOverSchedules();
    assert.deepEqual(await shown(), { classes: 1, official: 1, added: 1 });
  });
}

test('the faculty member is asked once to review the schedule that is still in use', async () => {
  setUp();
  assert.equal(await carryOverSchedules(), 1);
  assert.equal(await carryOverSchedules(), 0); // the next day, or after a restart
  assert.deepEqual(sent, [{
    to: [FACULTY], type: 'SCHEDULE_CHANGED', page: 'schedule',
    title: 'Please review your schedule for the new semester',
    message: 'The 2nd Semester 2026-2027 has started. Your schedule from the 1st Semester 2026-2027 is still in use. Please review it and change anything that is different this semester.',
  }]);
  assert.equal(logged.length, 1);
  assert.ok(semesters.find(s => s.semesterKey === S2).reviewNotifiedAt);
});

test('no notice for someone who already has a record for the new semester, or whose rows have no semester', async () => {
  setUp({ records: [{ facultyId: FACULTY, semesterKey: S1 }, { facultyId: FACULTY, semesterKey: S2 }] });
  assert.equal(await carryOverSchedules(), 0);
  setUp({ semesterKey: null, records: [] });
  assert.equal(await carryOverSchedules(), 0);
  assert.deepEqual(sent, []);
});
