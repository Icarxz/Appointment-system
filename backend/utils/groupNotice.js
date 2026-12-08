// Doc 5 Q3 (owner decision C, Dec 8 2026): the students of a group consultation are told when someone joins or leaves.
//  - "joins": a joiner's request is approved (that is when the student takes part in the session).
//  - "leaves": an approved member's consultation is cancelled before it starts (by the student, the faculty or in bulk).
// Only the other APPROVED members are told; the faculty member already gets their own notice. Names are never shown.
//
// Pure: the caller loads the group's appointments (after the change) and sends the notices.
const { GROUP_CAP, seatsTaken } = require('./groupRequest');

const spotsText = (n) => (n <= 0 ? 'The group is now full.' : `${n} ${n === 1 ? 'spot' : 'spots'} left.`);

//   kind:    'JOINED' | 'LEFT'
//   members: every appointment of the group, as saved after the change [{ _id, status, ... }]
//   changed: the appointment that joined or left
//   when:    "Dec 9, 2026 at 3:30 PM" (the session's date and time, formatted by the caller)
// Returns [{ appointment, title, message }] for each other approved member (empty when there is nobody to tell).
function groupChangeNotices(kind, members, changed, when) {
  if (kind !== 'JOINED' && kind !== 'LEFT') return [];
  const changedId = String(changed && changed._id);
  const left = GROUP_CAP - seatsTaken(members);
  const message = kind === 'JOINED'
    ? `One more student joined your group consultation on ${when}. ${spotsText(left)}`
    : `One student left your group consultation on ${when}. ${spotsText(left)}`;
  return members
    .filter(m => m.status === 'APPROVED' && String(m._id) !== changedId)
    .map(m => ({ appointment: m, title: 'Group consultation updated', message }));
}

module.exports = { groupChangeNotices };
