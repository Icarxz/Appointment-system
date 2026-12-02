// Pure rules for group consultations (project decision, Nov 29):
//  - A group is linked appointments (one per student) that share a groupId. Maximum GROUP_CAP students.
//  - The first student's request starts the group; it must be APPROVED before others may join.
//  - Joiners need the same faculty, date, start time and purpose ("Others" never groups). They start PENDING.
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

module.exports = { GROUP_CAP, isGroupable, seatsTaken, starterOf, canJoin, joinOffers };
