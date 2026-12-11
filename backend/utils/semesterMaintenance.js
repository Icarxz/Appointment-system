// Pure planning for the two semester maintenance jobs (Doc 1 sections 5 and 6). The database parts live in
// jobs/semesterCarryOver.js and scripts/migrateScheduleSemesters.js; these functions decide WHAT they do.

// Carry-over: on a semester's start, every faculty member with a schedule in an earlier semester but none prepared for
// this one keeps the schedule of the latest earlier semester (with its Set A / Set B setting). No rows are copied.
//   todayKey:  the semester that is active today
//   people:    [facultyId]
//   semesters: FacultySemester rows [{ facultyId, semesterKey, alternation }]
// Returns [{ facultyId, fromKey, alternation }].
function planCarryOver(todayKey, people = [], semesters = []) {
  if (!todayKey) return [];
  const byPerson = new Map(people.map(id => [String(id), []]));
  for (const s of semesters) {
    const list = byPerson.get(String(s.facultyId));
    if (list) list.push(s);
  }
  const plan = [];
  for (const [facultyId, list] of byPerson) {
    if (list.some(s => s.semesterKey === todayKey)) continue;                 // prepared (or already handled)
    const earlier = list.filter(s => s.semesterKey < todayKey).sort((a, b) => b.semesterKey.localeCompare(a.semesterKey))[0];
    if (!earlier) continue;                                                     // nothing to carry
    plan.push({ facultyId, fromKey: earlier.semesterKey, alternation: Boolean(earlier.alternation), keepSet: earlier.alternation ? null : (earlier.keepSet || null) });
  }
  return plan;
}

// Migration: rows without a semesterKey become the every-week schedule of targetKey. Day and time never change.
//   rows: { classes, official, added } [{ _id, facultyId, semesterKey?, weekSet?, dayOfWeek, startTime, endTime, subject?, room? }]
// Returns { counts: { classes|official|added: { total, toMigrate, alreadyMigrated } }, facultyIds: [ids needing a semester row] }.
function planMigration(rows = {}, targetKey) {
  const counts = {};
  const faculty = new Set();
  for (const kind of ['classes', 'official', 'added']) {
    const list = rows[kind] || [];
    const todo = list.filter(r => !r.semesterKey);
    counts[kind] = { total: list.length, toMigrate: todo.length, alreadyMigrated: list.length - todo.length };
    for (const r of todo) faculty.add(String(r.facultyId));
    for (const r of list) if (r.semesterKey === targetKey) faculty.add(String(r.facultyId));
  }
  return { targetKey, counts, facultyIds: [...faculty].sort() };
}

// What must be identical before and after the migration, per faculty: every row's kind, day, times, subject and room.
function scheduleFingerprints(rows = {}, keep = () => true) {
  const out = new Map();
  for (const kind of ['classes', 'official', 'added']) {
    for (const r of (rows[kind] || []).filter(keep)) {
      const id = String(r.facultyId);
      if (!out.has(id)) out.set(id, []);
      out.get(id).push([kind, Number(r.dayOfWeek), r.startTime, r.endTime, r.subject || '', r.room || ''].join('|'));
    }
  }
  for (const [id, list] of out) out.set(id, list.sort().join('\n'));
  return out;
}

// Compares fingerprints; returns the faculty ids whose schedule differs (should be empty).
function fingerprintDiff(before, after) {
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].filter(id => (before.get(id) || '') !== (after.get(id) || '')).sort();
}

module.exports = { planCarryOver, planMigration, scheduleFingerprints, fingerprintDiff };
