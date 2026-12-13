// Pure rules for group consultations (project decision, Nov 29):
//  - A group is linked appointments (one per student) that share a groupId. Maximum GROUP_CAP students.
//  - The first student's request starts the group; it must be APPROVED before others may join.
//  - Joiners need the same faculty, date, start time and purpose ("Others" never groups). They start PENDING.
//  - The faculty member may also approve 2 or 3 waiting requests with the same date, start time and purpose together, or add
//    waiting ones to a session already approved for that time (owner decision, Dec 12, 2026).
//  - If the starter leaves (cancelled / missed), the group continues: the earliest approved member becomes the starter.
const { normalizeReason } = require('./duplicateRequest');

const GROUP_CAP = 3;
const OPEN_MEMBER = ['PENDING', 'APPROVED'];
const NEVER_GROUPS = 'others';

const isGroupable = (reason) => {
  const r = normalizeReason(reason);
  return r !== '' && r !== NEVER_GROUPS;
};

// Members still holding a seat.
const seatsTaken = (members) => members.filter(m => OPEN_MEMBER.includes(m.status)).length;

// The starter: earliest-created APPROVED member (null when nobody is approved yet).
function starterOf(members) {
  const approved = members.filter(m => m.status === 'APPROVED');
  if (!approved.length) return null;
  return approved.reduce((a, b) => (new Date(a.createdAt || 0) <= new Date(b.createdAt || 0) ? a : b));
}

/**
 * Can `wanted` ({facultyId,date,time,reason}) join this group? `members` are the group's appointments.
 * @returns {{ok:true}|{ok:false, code:string}}
 */
function canJoin(members, wanted) {
  if (!members.length) return { ok: false, code: 'NO_GROUP' };
  if (!isGroupable(wanted.reason)) return { ok: false, code: 'NOT_GROUPABLE' };
  if (!starterOf(members)) return { ok: false, code: 'NOT_APPROVED_YET' };
  const ref = starterOf(members);
  const same = String(ref.facultyId) === String(wanted.facultyId) && ref.date === wanted.date && ref.time === wanted.time
    && normalizeReason(ref.reason) === normalizeReason(wanted.reason);
  if (!same) return { ok: false, code: 'MISMATCH' };
  if (seatsTaken(members) >= GROUP_CAP) return { ok: false, code: 'FULL' };
  return { ok: true };
}

// Approved, same-day, same-purpose, same-faculty sessions at a DIFFERENT time that still have a seat: the "join instead?" offer.
function joinOffers(approved, wanted) {
  if (!isGroupable(wanted.reason)) return [];
  const byGroup = new Map();
  for (const a of approved) {
    if (String(a.facultyId) !== String(wanted.facultyId) || a.date !== wanted.date) continue;
    if (normalizeReason(a.reason) !== normalizeReason(wanted.reason)) continue;
    const key = String(a.groupId || a._id);
    byGroup.set(key, [...(byGroup.get(key) || []), a]);
  }
  return [...byGroup.entries()]
    .map(([groupId, members]) => ({ groupId, time: members[0].time, duration: members[0].duration, seatsLeft: GROUP_CAP - seatsTaken(members), members }))
    .filter(o => o.time !== wanted.time && o.seatsLeft > 0 && members_hasApproved(o.members))
    .map(({ members, ...offer }) => offer); // never expose names: only time and seats left
}
const members_hasApproved = (ms) => ms.some(m => m.status === 'APPROVED');

const groupKey = (apt) => String(apt.groupId || apt._id);
const oldestFirst = (a, b) => (new Date(a.createdAt || 0) - new Date(b.createdAt || 0)) || String(a._id).localeCompare(String(b._id));
const sameSlotAndPurpose = (a, b) => String(a.facultyId) === String(b.facultyId) && a.date === b.date && a.time === b.time
  && normalizeReason(a.reason) === normalizeReason(b.reason);

// The session already approved for this request's date, start time and purpose: { key, members } or null.
function approvedSessionFor(apt, appointments) {
  const approved = starterOf(appointments.filter(a => sameSlotAndPurpose(a, apt)));
  if (!approved) return null;
  const key = groupKey(approved);
  return { key, starter: approved, members: appointments.filter(a => groupKey(a) === key && OPEN_MEMBER.includes(a.status)) };
}

/**
 * What a waiting request can be approved with, for the faculty member's list. `appointments`: that person's appointments.
 * groupIds: the students of the approved session (none: a new group would start); pendingIds: the other waiting requests
 * that match, oldest first; seatsLeft: how many students can still be chosen. null when there is nothing to group.
 */
function groupOptionsFor(apt, appointments) {
  if (apt.status !== 'PENDING' || !isGroupable(apt.reason)) return null;
  const session = approvedSessionFor(apt, appointments);
  if (session && groupKey(apt) === session.key) return null; // already asked to join it: the normal Approve does that
  const inSession = session ? session.members : [];
  const pending = appointments.filter(a => a.status === 'PENDING' && String(a._id) !== String(apt._id) && sameSlotAndPurpose(a, apt)
    && !inSession.includes(a)).sort(oldestFirst);
  const seatsLeft = GROUP_CAP - seatsTaken(inSession);
  if (seatsLeft <= 0 || (!session && !pending.length)) return null;
  return { groupIds: inSession.map(a => String(a._id)), pendingIds: pending.map(a => String(a._id)), seatsLeft };
}

/**
 * Can these waiting requests be approved as one group? `sameDay`: the faculty member's open appointments on that date.
 * @returns {{ok:true, key:string, starter:object|null}} starter: the approved session they join (null: they start a group)
 *        | {{ok:false, code:'TOO_FEW'|'CHANGED'|'MISMATCH'|'FULL'}}
 */
function planGroup(selected, sameDay) {
  if (!selected.length) return { ok: false, code: 'TOO_FEW' };
  if (selected.some(a => a.status !== 'PENDING')) return { ok: false, code: 'CHANGED' };
  const [first] = [...selected].sort(oldestFirst);
  if (!isGroupable(first.reason) || selected.some(a => !sameSlotAndPurpose(a, first))) return { ok: false, code: 'MISMATCH' };
  const session = approvedSessionFor(first, sameDay);
  if (!session && selected.length < 2) return { ok: false, code: 'TOO_FEW' };
  const chosen = new Set(selected.map(a => String(a._id)));
  const others = session ? session.members.filter(a => !chosen.has(String(a._id))) : [];
  if (seatsTaken(others) + selected.length > GROUP_CAP) return { ok: false, code: 'FULL' };
  return { ok: true, key: session ? session.key : String(first._id), starter: session ? session.starter : null };
}

module.exports = { GROUP_CAP, isGroupable, seatsTaken, starterOf, canJoin, joinOffers, oldestFirst, groupOptionsFor, planGroup };
