// CCIS Sync 11: a schedule PDF that was already imported for ANOTHER account is refused; the same file again for the SAME
// account is only a warning (owner, Dec 19, 2026). Files are compared by their SHA-256 (backend/utils/pdfUpload.js).
// Only imports whose schedule is or was in use count (ACTIVE, SCHEDULED, SUPERSEDED, APPLYING), only for an enabled
// Faculty or Dean account. Privacy: a faculty member or Dean is never told whose file it is; the Admin is.
const ScheduleImport = require('../models/ScheduleImport');
const User = require('../models/User');
const { fmtDate } = require('./notify');

const COUNTED = ['ACTIVE', 'SCHEDULED', 'SUPERSEDED', 'APPLYING'];
const DISABLED = ['RESTRICTED', 'ARCHIVED'];
const HASH = /^[0-9a-f]{64}$/;

// records: earlier imports with this hash ({ facultyId, status, effectivityDate }); owners: Map id -> { name, role, accountStatus }.
// Returns { other: { facultyId, name, effectivityDate } | null, mine: { effectivityDate } | null }, newest first.
function classifyFileReuse(records, facultyId, owners) {
  let other = null, mine = null;
  for (const r of records) {
    if (!COUNTED.includes(r.status)) continue;
    const id = String(r.facultyId);
    if (id === String(facultyId)) { if (!mine) mine = { effectivityDate: r.effectivityDate }; continue; }
    const owner = owners.get(id);
    if (!owner || !['FACULTY', 'DEAN'].includes(owner.role) || DISABLED.includes(owner.accountStatus)) continue;
    if (!other) other = { facultyId: id, name: owner.name, effectivityDate: r.effectivityDate };
  }
  return { other, mine };
}

// The words for a refused file: no name for a faculty member or a Dean.
function fileReuseMessage(other, viewerRole) {
  if (viewerRole === 'ADMIN') {
    return `This file was already imported for ${other.name} (schedule from ${fmtDate(other.effectivityDate)}). Choose the PDF of the selected faculty member.`;
  }
  return 'This file was already imported for another account. If it is your schedule, contact the System Administrator.';
}

async function findFileReuse(hash, facultyId) {
  if (typeof hash !== 'string' || !HASH.test(hash)) return { other: null, mine: null };
  const records = await ScheduleImport.find({ fileHash: hash, status: { $in: COUNTED } })
    .select('facultyId status effectivityDate createdAt').sort({ createdAt: -1 }).lean();
  if (!records.length) return { other: null, mine: null };
  const ids = [...new Set(records.map(r => String(r.facultyId)).filter(id => id !== String(facultyId)))];
  const users = ids.length ? await User.find({ _id: { $in: ids } }).select('name role accountStatus').lean() : [];
  return classifyFileReuse(records, facultyId, new Map(users.map(u => [String(u._id), u])));
}

module.exports = { classifyFileReuse, fileReuseMessage, findFileReuse, COUNTED };
