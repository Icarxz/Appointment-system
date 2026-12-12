import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWeekGrid, cellKey } from './weekGrid.ts';

// Monday, December 14, 2026 in Manila.
const DAY = '2026-12-14';
const at = (time) => Date.parse(`${DAY}T${time}:00+08:00`);
const session = (seatsLeft) => ({ groupId: 'g', reason: 'Thesis Consultation', duration: 60, seatsLeft });
const booked = (start, end, seatsLeft) => ({ date: DAY, start, end, type: 'BOOKED', ...(seatsLeft === undefined ? {} : { session: session(seatsLeft) }) });
const cell = (hour, now, { slots = [], busy = [] } = {}) =>
  buildWeekGrid({ slots, busy, weekStart: DAY, nowMs: at(now), leadHours: 1 }).cells[cellKey(DAY, hour)].parts[0];

test('an hour that has started is Past; one starting in less than an hour is Too soon', () => {
  assert.equal(cell(9, '10:00').state, 'PAST');
  assert.equal(cell(10, '10:00').state, 'PAST'); // starts right now
  assert.equal(cell(11, '10:01').state, 'SOON');
  assert.equal(cell(11, '10:00').state, 'NONE'); // exactly one hour ahead is still open, if the server sent a slot
});

test('a group session can be opened to join until one hour before it starts', () => {
  const busy = [booked('13:00', '14:00', 2)];
  assert.equal(cell(13, '12:00', { busy }).session?.seatsLeft, 2);
  assert.deepEqual(cell(13, '12:01', { busy }), { state: 'SOON' });
  assert.deepEqual(cell(13, '13:20', { busy }), { state: 'PAST' });
});

test('a long group session that has started is not offered in its later hours', () => {
  const part = cell(14, '13:20', { busy: [booked('13:00', '15:00', 1)] });
  assert.equal(part.session, undefined);
});

test('a full session stays Full until it starts, then it is Past', () => {
  assert.equal(cell(13, '12:30', { busy: [booked('13:00', '14:00', 0)] }).state, 'BOOKED');
  assert.equal(cell(13, '12:30', { busy: [booked('13:00', '14:00')] }).state, 'BOOKED');
  assert.equal(cell(13, '13:30', { busy: [booked('13:00', '14:00')] }).state, 'PAST');
});

test('a class stays Class, also after it started', () => {
  assert.equal(cell(9, '10:00', { busy: [{ date: DAY, start: '09:00', end: '10:00', type: 'CLASS' }] }).state, 'CLASS');
});
