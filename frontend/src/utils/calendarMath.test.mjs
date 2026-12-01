import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calendarEventPosition,
  calendarTimeAtSlot,
  findClashes,
  findOverlappingIds,
  intervalsOverlap,
  minutesToTime,
  moveInterval,
  resizeInterval,
  snapToStep,
} from './calendarMath.ts';

test('calendar slots cover 07:00 through 18:30 at 30-minute steps', () => {
  assert.equal(calendarTimeAtSlot(0), '07:00');
  assert.equal(calendarTimeAtSlot(23), '18:30');
  assert.equal(calendarTimeAtSlot(24), null);
});

test('overlap math treats touching endpoints and different days as non-overlapping', () => {
  const first = { id: 'a', dayOfWeek: 1, startTime: '08:00', endTime: '09:00' };
  assert.equal(intervalsOverlap(first, { ...first, id: 'b', startTime: '09:00', endTime: '10:00' }), false);
  assert.equal(intervalsOverlap(first, { ...first, id: 'b', dayOfWeek: 2 }), false);
});

test('overlap math marks both events for an actual same-day clash', () => {
  const events = [
    { id: 'class', dayOfWeek: 1, startTime: '08:00', endTime: '09:30' },
    { id: 'consult', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' },
    { id: 'other-day', dayOfWeek: 2, startTime: '09:00', endTime: '10:00' },
  ];
  assert.deepEqual(findOverlappingIds(events), ['class', 'consult']);
});

test('calendar event positions clip to the visible day and reject invalid ranges', () => {
  assert.deepEqual(calendarEventPosition('07:00', '07:30', 24), { top: 0, height: 22 });
  assert.deepEqual(calendarEventPosition('18:30', '19:30', 24), { top: 552, height: 22 });
  assert.deepEqual(calendarEventPosition('06:00', '06:30', 24), { top: 0, height: 22 });
  assert.deepEqual(calendarEventPosition('19:00', '20:00', 24), { top: 552, height: 22 });
  assert.equal(calendarEventPosition('12:00', '11:30', 24), null);
});

const lecture = { id: 'a', dayOfWeek: 1, startTime: '08:00', endTime: '09:30' };

test('snapToStep rounds to the nearest 30 minutes and minutesToTime pads', () => {
  assert.equal(snapToStep(494), 480);
  assert.equal(snapToStep(496), 510);
  assert.equal(minutesToTime(7 * 60 + 5), '07:05');
});

test('moveInterval keeps the length, snaps to the grid and can change the day', () => {
  assert.deepEqual(moveInterval(lecture, 62), { dayOfWeek: 1, startTime: '09:00', endTime: '10:30' });
  assert.deepEqual(moveInterval(lecture, 0, 2), { dayOfWeek: 3, startTime: '08:00', endTime: '09:30' });
});

test('moveInterval stops at the grid edges without shortening the event', () => {
  assert.deepEqual(moveInterval(lecture, -600), { dayOfWeek: 1, startTime: '07:00', endTime: '08:30' });
  assert.deepEqual(moveInterval(lecture, 900), { dayOfWeek: 1, startTime: '17:30', endTime: '19:00' });
});

test('moveInterval rejects bad input and days outside 0-6', () => {
  assert.equal(moveInterval(lecture, 0, 6), null);
  assert.equal(moveInterval(lecture, 0, -2), null);
  assert.equal(moveInterval(lecture, Number.NaN), null);
  assert.equal(moveInterval({ ...lecture, endTime: '07:30' }, 30), null);
  assert.equal(moveInterval({ ...lecture, startTime: '07:00', endTime: '19:30' }, 0), null);
});

test('resizeInterval snaps the dragged edge and keeps at least 30 minutes', () => {
  assert.deepEqual(resizeInterval(lecture, 'end', 11 * 60 + 10), { dayOfWeek: 1, startTime: '08:00', endTime: '11:00' });
  assert.deepEqual(resizeInterval(lecture, 'end', 8 * 60), { dayOfWeek: 1, startTime: '08:00', endTime: '08:30' });
  assert.deepEqual(resizeInterval(lecture, 'start', 9 * 60 + 30), { dayOfWeek: 1, startTime: '09:00', endTime: '09:30' });
});

test('resizeInterval stays inside 07:00-19:00', () => {
  assert.deepEqual(resizeInterval(lecture, 'start', 0), { dayOfWeek: 1, startTime: '07:00', endTime: '09:30' });
  assert.deepEqual(resizeInterval(lecture, 'end', 24 * 60), { dayOfWeek: 1, startTime: '08:00', endTime: '19:00' });
  assert.equal(resizeInterval(lecture, 'end', Number.NaN), null);
});

test('findClashes reports other events a placement would overlap and ignores itself', () => {
  const others = [
    lecture,
    { id: 'b', dayOfWeek: 1, startTime: '09:00', endTime: '10:00' },
    { id: 'c', dayOfWeek: 1, startTime: '09:30', endTime: '10:30' },
    { id: 'd', dayOfWeek: 2, startTime: '09:00', endTime: '10:00' },
  ];
  assert.deepEqual(findClashes({ ...lecture, startTime: '09:00', endTime: '10:00' }, others), ['b', 'c']);
  assert.deepEqual(findClashes({ ...lecture, startTime: '09:30', endTime: '10:00' }, [lecture, ...others]), ['b', 'c']);
});
