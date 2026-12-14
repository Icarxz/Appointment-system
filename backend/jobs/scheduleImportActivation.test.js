// An import kept for a later date is applied by the timed job: its History entry lists what changed on that day (comment 4).
// Only the database calls are replaced. Run from backend/: node --test jobs/scheduleImportActivation.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { manilaNow } = require('../utils/manilaTime');

const FACULTY = '64b000000000000000000002', ONE = '64b0000000000000000000a1';
const today = manilaNow().dateStr;
const query = (value) => { const q = { select: () => q, lean: () => q, sort: () => q, then: (a, b) => Promise.resolve(value).then(a, b) }; return q; };
const events = [], notices = [];
const log = [{ mode: 'SINGLE', setIds: [ONE], from: '2026-01-01', to: null }];
const oldClass = { _id: 'c1', dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: 'CS 101', room: 'R1' };
const hours = [{ _id: 'h1', dayOfWeek: 2, startTime: '13:00', endTime: '17:00' }];
const imp = {
  _id: 'i1', facultyId: FACULTY, uploadedBy: FACULTY, uploaderRole: 'FACULTY', status: 'SCHEDULED', effectivityDate: today, scheduleSetId: ONE, semesterKey: 'x', identityConfirmedByReviewer: true,
  classes: [{ dayOfWeek: 1, startTime: '10:00', endTime: '11:00', subject: 'CS 101', room: 'R1' }], consultationHours: [{ dayOfWeek: 2, startTime: '13:00', endTime: '17:00' }],
};
imp.toObject = () => ({ ...imp });

const ScheduleImport = require('../models/ScheduleImport');
ScheduleImport.find = () => query([imp]);
ScheduleImport.findOneAndUpdate = async () => imp;
ScheduleImport.updateOne = async () => ({}); ScheduleImport.updateMany = async () => ({});
require('../models/User').findOne = () => query({ _id: FACULTY, name: 'Maria Santos' });
require('../models/Appointment').find = () => query([]);
const ScheduleSet = require('../models/ScheduleSet');
ScheduleSet.exists = async () => true;
ScheduleSet.updateOne = async () => ({});
ScheduleSet.find = () => query([{ _id: ONE, name: 'Schedule 1' }]);
for (const [name, rows] of [['Schedule', [oldClass]], ['ConsultationHours', hours]]) {
  const Model = require(`../models/${name}`);
  Model.find = () => query(rows); Model.insertMany = async (docs) => docs; Model.deleteMany = async () => ({});
}
require('../utils/scheduleSetStore').loadTabContexts = async () => new Map([[FACULTY, { log, defaultSetId: ONE }]]);
const resolver = require('../utils/scheduleResolver');
resolver.touchSemester = async () => {};
resolver.loadDatedSchedule = async () => require('../utils/scheduleSets').makeTabSchedule({ log, defaultSetId: ONE });
require('../utils/scheduleSnapshotStore').appendScheduleEvent = async (e) => { events.push(e); };
require('../utils/historyEvents').appendHistoryEvent = async (e) => { events.push(e); };
require('../utils/notify').notify = async (who, n) => { notices.push(n); };
const { activateDueImports } = require('./scheduleImportActivation');

test('an import applied on its date keeps what changed, the schedule and the date', async () => {
  assert.equal(await activateDueImports(), 1, JSON.stringify(events));
  assert.equal(events.length, 1);
  const { details, eventType } = events[0];
  assert.equal(eventType, 'SCHEDULE_IMPORT_ACTIVATED');
  assert.equal(details.effectiveFrom, today);
  assert.equal(details.scheduleName, 'Schedule 1');
  const row = { dayOfWeek: 1, startTime: '08:00', endTime: '09:00', subject: 'CS 101', room: 'R1' };
  assert.deepEqual(details.scheduleChanges, [{ kind: 'changed', type: 'class', before: row, after: { ...row, startTime: '10:00', endTime: '11:00' } }]);
});
