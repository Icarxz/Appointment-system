// CCIS Sync 16: what the Master Schedule weekly grid draws. Run from frontend/: node --test src/utils/masterScheduleEvents.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMasterEvents, gridHours, blockPosition, durationOf, clockLabel } from './masterScheduleEvents.ts';

// The week of Monday Dec 28, 2026 (invented data throughout).
const week = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
const apt = (over) => ({ _id: 'a', date: '2026-12-29', time: '13:00', duration: 60, status: 'APPROVED', studentName: 'Sample Student', studentSection: 'BS INFO 3A', reason: 'Grade Consultation', ...over });
const only = (events, kind) => events.filter((e) => e.kind === kind);

test('30, 60 and 90 minute consultations end at their real time', () => {
  const ev = buildMasterEvents({ weekDates: week, appointments: [apt({ _id: 'a30', duration: 30 }), apt({ _id: 'a60', time: '14:00' }), apt({ _id: 'a90', date: '2026-12-31', duration: 90 })] });
  const end = Object.fromEntries(ev.map((e) => [e.id, e.end - e.start]));
  assert.deepEqual(end, { a30: 30, a60: 60, a90: 90 });
  const px = (id) => blockPosition(ev.find((e) => e.id === id), 7, 30).height;
  assert.deepEqual([px('a30'), px('a60'), px('a90')], [28, 58, 88]);
  assert.equal(blockPosition(ev.find((e) => e.id === 'a30'), 7, 30).top, 360); // 1 PM is 6 hours below 7 AM
});

test('a missing or broken duration counts as 60 minutes; a block never runs past midnight', () => {
  assert.equal(durationOf({}), 60);
  assert.equal(durationOf({ duration: 0 }), 60);
  assert.equal(durationOf({ duration: 'x' }), 60);
  const [late] = buildMasterEvents({ weekDates: week, appointments: [apt({ time: '23:30', duration: 90 })] });
  assert.equal(late.end, 24 * 60);
});

test('pending requests are drawn (as their own kind); completed are marked; rejected, cancelled and missed are not drawn', () => {
  const statuses = ['PENDING', 'APPROVED', 'COMPLETED', 'REJECTED', 'CANCELLED BY STUDENT', 'MISSED (STUDENT)'];
  const ev = buildMasterEvents({ weekDates: week, appointments: statuses.map((status, i) => apt({ _id: status, status, time: `${8 + i * 2}:00`.padStart(5, '0') })) });
  assert.deepEqual(ev.map((e) => [e.id, e.kind, !!e.completed]), [['PENDING', 'pending', false], ['APPROVED', 'appointment', false], ['COMPLETED', 'appointment', true]]);
});

test('added hours: every week on its weekday; "This week only" on its own date, and only in that week', () => {
  const added = [
    { _id: 'w', dayOfWeek: 3, startTime: '10:00', endTime: '12:00', repeat: true },
    { _id: 'o', dayOfWeek: 4, startTime: '16:00', endTime: '17:00', repeat: false, date: '2026-12-31' },
    { _id: 'next', dayOfWeek: 4, startTime: '16:00', endTime: '17:00', repeat: false, date: '2027-01-07' },
    { _id: 'old', dayOfWeek: 2, startTime: '10:00', endTime: '11:00' }, // written before "repeat" existed: every week
  ];
  const ev = only(buildMasterEvents({ weekDates: week, added }), 'added');
  assert.deepEqual(ev.map((e) => [e.id, e.column, e.date ?? null]), [['w', 2, null], ['o', 3, '2026-12-31'], ['old', 1, null]]);
  assert.ok(ev.every((e) => e.layer === 0 && e.title === 'Added Consultation Hours'));
});

test('week boundary: Monday and Sunday land in the first and last column; dates outside the week are left out', () => {
  const ev = buildMasterEvents({ weekDates: week, appointments: [apt({ _id: 'mon', date: '2026-12-28' }), apt({ _id: 'sun', date: '2027-01-03' }), apt({ _id: 'before', date: '2026-12-27' }), apt({ _id: 'after', date: '2027-01-04' })] });
  assert.deepEqual(ev.map((e) => [e.id, e.column]), [['mon', 0], ['sun', 6]]);
});

test('Manila dates: the stored date string decides the column, whatever the browser time zone', () => {
  const tz = process.env.TZ;
  try {
    for (const zone of ['America/Los_Angeles', 'Asia/Manila', 'UTC']) {
      process.env.TZ = zone;
      const [e] = buildMasterEvents({ weekDates: week, appointments: [apt({ date: '2027-01-01', time: '07:30' })] });
      assert.equal(e.column, 4, zone);
    }
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('classes and official hours keep their place; "Subject (Section)" splits', () => {
  const ev = buildMasterEvents({ weekDates: week,
    classes: [{ _id: 'c', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'TEST 171 (BLIS 1-A)', room: 'RM 171' }],
    official: [{ _id: 'h', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' }] });
  assert.deepEqual(ev.map((e) => [e.kind, e.column, e.title, e.section, e.room, e.layer]), [['teaching', 0, 'TEST 171', 'BLIS 1-A', 'RM 171', 0], ['consultation', 1, 'Consultation Hours', '', '', 0]]);
});

test('notes: drawn on their date with the whole text, in the top layer', () => {
  const text = 'Department meeting about the invented test plan, room to be announced later';
  const [n] = buildMasterEvents({ weekDates: week, notes: [{ _id: 'n', date: '2026-12-28', startTime: '15:00', endTime: '16:00', text }, { _id: 'x', date: '2027-02-01', startTime: '15:00', endTime: '16:00', text: 'other week' }] });
  assert.deepEqual([n.kind, n.column, n.title, n.layer, n.start, n.end], ['note', 0, text, 1, 900, 960]);
});

test('overlap: consultation hours stay behind at full width; overlapping top blocks share the width, consultation first', () => {
  const ev = buildMasterEvents({ weekDates: week,
    official: [{ _id: 'h', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' }],
    added: [{ _id: 'w', dayOfWeek: 3, startTime: '10:00', endTime: '12:00' }],
    appointments: [apt({ _id: 'a1', time: '13:00', duration: 90 }), apt({ _id: 'p', status: 'PENDING', time: '14:00' }), apt({ _id: 'a2', time: '14:30' }), apt({ _id: 'w1', date: '2026-12-30', time: '10:00' })],
    notes: [{ _id: 'n', date: '2026-12-30', startTime: '10:00', endTime: '11:00', text: 'Note on added hours' }] });
  const by = Object.fromEntries(ev.map((e) => [e.id, [e.layer, e.lane, e.lanes]]));
  assert.deepEqual(by.h, [0, 0, 1]);
  assert.deepEqual(by.w, [0, 0, 1]);
  // Tuesday: a1 13:00-14:30, p 14:00-15:00, a2 14:30-15:30 -> two lanes; a2 reuses a1's lane once it ends.
  assert.deepEqual([by.a1, by.p, by.a2], [[1, 0, 2], [1, 1, 2], [1, 0, 2]]);
  // Wednesday: the consultation takes the left lane, the note the right.
  assert.deepEqual([by.w1, by.n], [[1, 0, 2], [1, 1, 2]]);
});

test('blocks that only touch do not share the width', () => {
  const ev = buildMasterEvents({ weekDates: week, appointments: [apt({ _id: 'a', time: '13:00' }), apt({ _id: 'b', time: '14:00' })] });
  assert.deepEqual(ev.map((e) => e.lanes), [1, 1]);
});

test('grid hours: 7 AM to 8 PM by default, stretched to whole hours around earlier or later blocks', () => {
  assert.deepEqual(gridHours([]), { startHour: 7, endHour: 20 });
  assert.deepEqual(gridHours([{ start: 8 * 60, end: 19 * 60 }]), { startHour: 7, endHour: 20 });
  assert.deepEqual(gridHours([{ start: 6 * 60 + 30, end: 7 * 60 }, { start: 19 * 60 + 30, end: 20 * 60 + 15 }]), { startHour: 6, endHour: 21 });
  const ev = buildMasterEvents({ weekDates: week, appointments: [apt({ time: '19:30', duration: 90 })] });
  assert.equal(gridHours(ev).endHour, 21);
});

test('clock labels for hover text', () => {
  assert.deepEqual([clockLabel(0), clockLabel(7 * 60 + 30), clockLabel(12 * 60), clockLabel(13 * 60 + 5)], ['12:00 AM', '7:30 AM', '12:00 PM', '1:05 PM']);
});
