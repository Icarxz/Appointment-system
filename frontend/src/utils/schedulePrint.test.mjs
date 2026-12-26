import test from 'node:test';
import assert from 'node:assert/strict';
import { blockLines, dayBlocks, draftPrintEntries, printDays, printHours, printedOn, subjectWithSection } from './schedulePrint.ts';

const cls = (dayOfWeek, startTime, endTime, extra = {}) => ({ type: 'class', dayOfWeek, startTime, endTime, subject: 'TEST 101 (BLIS 1-A)', room: 'RM 301', ...extra });

test('days: Monday to Friday; a weekend column only when something is on it', () => {
  assert.deepEqual(printDays([cls(1, '08:00', '09:30')]), [1, 2, 3, 4, 5]);
  assert.deepEqual(printDays([cls(6, '08:00', '09:30')]), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(printDays([cls(0, '08:00', '09:30'), cls(6, '08:00', '09:30')]), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(printDays([]), [1, 2, 3, 4, 5]);
});

test('hours: 7 AM to 7 PM, wider to the whole hour for an early or late entry', () => {
  assert.deepEqual(printHours([cls(1, '08:00', '09:30')]), { first: 420, last: 1140 });
  assert.deepEqual(printHours([cls(1, '06:30', '08:00'), cls(2, '19:15', '20:30')]), { first: 360, last: 1260 });
  assert.deepEqual(printHours([]), { first: 420, last: 1140 });
});

test('block words: class with room (the owner\'s own copy), consultation hours, added hours, Set A / B', () => {
  assert.deepEqual(blockLines(cls(1, '08:00', '09:30')), ['TEST 101 (BLIS 1-A)', '8:00 AM - 9:30 AM', 'RM 301']);
  assert.deepEqual(blockLines(cls(1, '13:00', '14:30', { room: '' })), ['TEST 101 (BLIS 1-A)', '1:00 PM - 2:30 PM']);
  assert.deepEqual(blockLines({ type: 'consultation', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' }), ['Consultation hours', '1:00 PM - 3:00 PM']);
  assert.deepEqual(blockLines({ type: 'added', dayOfWeek: 3, startTime: '15:00', endTime: '16:00', repeat: true }), ['Added consultation hours', '3:00 PM - 4:00 PM', 'Every week']);
  assert.deepEqual(blockLines({ type: 'added', dayOfWeek: 3, startTime: '15:00', endTime: '16:00', repeat: false, date: '2026-12-30' }), ['Added consultation hours', '3:00 PM - 4:00 PM', 'Dec 30, 2026 only']);
  assert.deepEqual(blockLines(cls(1, '08:00', '09:30', { weekSet: 'B' })).at(-1), 'Set B');
});

test('blocks of a day: in time order, placed in % of the hours', () => {
  const hours = { first: 420, last: 1140 }; // 12 hours
  const blocks = dayBlocks([cls(1, '13:00', '14:30'), cls(1, '07:00', '08:30'), cls(2, '08:00', '09:00')], 1, hours);
  assert.deepEqual(blocks.map(b => [b.entry.startTime, Math.round(b.top * 100) / 100, Math.round(b.height * 100) / 100]), [['07:00', 0, 12.5], ['13:00', 50, 12.5]]);
});

test('printed date in Manila', () => {
  assert.equal(printedOn(new Date('2026-12-26T17:00:00Z')), 'Printed Dec 27, 2026');
});

test('the New schedule in the review prints as it will be saved: subject with section, room, official hours', () => {
  assert.equal(subjectWithSection('LIS 6', 'BLIS 2-A'), 'LIS 6 (BLIS 2-A)');
  assert.equal(subjectWithSection('LIS 6 BLIS 2-A', 'blis 2-a'), 'LIS 6 BLIS 2-A');
  assert.equal(subjectWithSection('LIS 6', ''), 'LIS 6');
  assert.deepEqual(draftPrintEntries([{ dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'TEST 101', section: 'BLIS 1-A', room: 'RM 301' }], [{ dayOfWeek: 2, startTime: '13:00', endTime: '15:00' }]), [
    { type: 'class', dayOfWeek: 1, startTime: '08:00', endTime: '09:30', subject: 'TEST 101 (BLIS 1-A)', room: 'RM 301' },
    { type: 'consultation', dayOfWeek: 2, startTime: '13:00', endTime: '15:00' },
  ]);
});

test('blocks that overlap (Set A and Set B at the same hour) sit side by side; the rest keep the full width', () => {
  const hours = { first: 420, last: 1140 };
  const blocks = dayBlocks([cls(1, '08:00', '09:30', { weekSet: 'A' }), cls(1, '08:00', '09:30', { weekSet: 'B' }), cls(1, '13:00', '14:00')], 1, hours);
  assert.deepEqual(blocks.map(b => [b.entry.startTime, b.lane, b.lanes]), [['08:00', 0, 2], ['08:00', 1, 2], ['13:00', 0, 1]]);
  const chain = dayBlocks([cls(2, '08:00', '10:00'), cls(2, '09:00', '11:00'), cls(2, '10:00', '12:00')], 2, hours);
  assert.deepEqual(chain.map(b => [b.lane, b.lanes]), [[0, 2], [1, 2], [0, 2]]);
});
