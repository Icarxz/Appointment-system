// Doc 4 migration plan: every faculty member's existing rows go into schedule tabs. Pure: no database.
// scripts/migrateScheduleSets.js loads the rows, calls planSetMigration(), prints it, and with --apply writes it.
//
// Rows can come in two shapes:
//   - Before Doc 1 (the live database today): no semesterKey, no weekSet. They all go into "Schedule 1".
//   - Doc 1-3 rows: a semesterKey and a weekSet ('ALL' / 'A' / 'B'). Each semester becomes one tab, or two tabs when
//     it has Set A / Set B rows: tab A gets the every-week rows and the Set A rows, tab B gets COPIES of the every-week
//     rows and the Set B rows. The original every-week rows are re-tagged 'A' and the copies are tagged 'B', so the
//     Doc 1 reader (still running until Doc 4's reads are deployed) sees exactly the same schedule in every week.
// "This week only" added hours (repeat false) belong to their date and get no tab.
//
// The semester in use today comes first (Schedule 1, and Schedule 2 when it alternates) and is made active; other
// semesters follow, oldest first. More than 4 tabs: that faculty member is skipped and listed for a manual look.
// A faculty member who already has tabs (a second run) only gets their leftover rows put into their first tab.

const KINDS = ['classes', 'official', 'added'];
const MAX_TABS = 4;
const isOneTime = (r) => r && r.repeat === false;
const setOf = (r) => (r && (r.weekSet === 'A' || r.weekSet === 'B') ? r.weekSet : 'ALL');
const keyOf = (r) => r.semesterKey || '';
const id = (v) => String(v);

// Which semester is "in use today": the latest one on or before currentKey, else legacy rows (''), else the earliest.
function activeSemester(keys, currentKey) {
  const named = keys.filter(k => k).sort();
  const before = named.filter(k => !currentKey || k <= currentKey);
  if (before.length) return before[before.length - 1];
  if (keys.includes('')) return '';
  return named[0];
}

//   rows:        { classes, official, added } [{ _id, facultyId, scheduleSetId?, semesterKey?, weekSet?, repeat?, ... }]
//   semesters:   FacultySemester rows [{ facultyId, semesterKey, alternation, keepSet }]
//   existingSets ScheduleSet rows [{ _id, facultyId, slot }] (not deleted)
//   currentKey:  today's semester key (utils/semesters.js), or null
//   anchorFor(semesterKey): the Monday of a Set A week for that semester (used when it alternates)
// Returns [{ facultyId, skip?, assignToExisting?, tabs: [{ slot, name, semesterKey, set, assign, retag, copies }], activation }]
//   assign:  [{ kind, id }]            rows that get this tab's id
//   retag:   [{ kind, id, weekSet }]   rows whose weekSet changes (every-week rows of an alternating semester -> 'A')
//   copies:  [{ kind, from, weekSet }] new rows copied from `from` (a row) into this tab with this weekSet
function planSetMigration({ rows = {}, semesters = [], existingSets = [], currentKey = null, anchorFor = () => null } = {}) {
  const byFaculty = new Map();
  const bucket = (f) => { if (!byFaculty.has(f)) byFaculty.set(f, { classes: [], official: [], added: [] }); return byFaculty.get(f); };
  for (const kind of KINDS) for (const r of rows[kind] || []) if (!r.scheduleSetId) bucket(id(r.facultyId))[kind].push(r);
  const semOf = new Map(semesters.map(s => [`${id(s.facultyId)}|${s.semesterKey}`, s]));
  const setsOf = new Map();
  for (const s of existingSets) {
    const f = id(s.facultyId);
    if (!setsOf.has(f)) setsOf.set(f, []);
    setsOf.get(f).push(s);
  }

  const plans = [];
  for (const [facultyId, mine] of [...byFaculty].sort((a, b) => a[0].localeCompare(b[0]))) {
    const weekly = KINDS.flatMap(kind => mine[kind].filter(r => !(kind === 'added' && isOneTime(r))).map(r => ({ kind, r })));
    const own = (setsOf.get(facultyId) || []).sort((a, b) => a.slot - b.slot);

    if (own.length) {
      // Second run: leftover rows (written by old code after the first run) go into the first tab.
      if (weekly.length) plans.push({ facultyId, assignToExisting: { setId: id(own[0]._id), assign: weekly.map(({ kind, r }) => ({ kind, id: id(r._id) })) }, tabs: [], activation: null });
      continue;
    }
    const hasOneTime = mine.added.some(isOneTime);
    if (!weekly.length && !hasOneTime) continue;

    const keys = [...new Set(weekly.map(({ r }) => keyOf(r)))];
    const active = weekly.length ? activeSemester(keys, currentKey) : '';
    const order = [active, ...keys.filter(k => k !== active).sort()];
    const tabs = [];
    let activeTabs = [];
    for (const key of order) {
      const inSem = weekly.filter(({ r }) => keyOf(r) === key);
      const sets = new Set(inSem.map(({ r }) => setOf(r)));
      const first = tabs.length;
      if (!sets.has('A') && !sets.has('B')) {
        tabs.push({ semesterKey: key || null, set: 'ALL', assign: inSem.map(({ kind, r }) => ({ kind, id: id(r._id) })), retag: [], copies: [] });
      } else {
        const every = inSem.filter(({ r }) => setOf(r) === 'ALL');
        tabs.push({
          semesterKey: key || null, set: 'A',
          assign: inSem.filter(({ r }) => setOf(r) !== 'B').map(({ kind, r }) => ({ kind, id: id(r._id) })),
          retag: every.map(({ kind, r }) => ({ kind, id: id(r._id), weekSet: 'A' })),
          copies: [],
        });
        tabs.push({
          semesterKey: key || null, set: 'B',
          assign: inSem.filter(({ r }) => setOf(r) === 'B').map(({ kind, r }) => ({ kind, id: id(r._id) })),
          retag: [],
          copies: every.map(({ kind, r }) => ({ kind, from: r, weekSet: 'B' })),
        });
      }
      if (key === active) activeTabs = tabs.slice(first);
    }
    if (!tabs.length) tabs.push({ semesterKey: null, set: 'ALL', assign: [], retag: [], copies: [] }); // one-time hours only
    if (!activeTabs.length) activeTabs = [tabs[0]];
    tabs.forEach((t, i) => { t.slot = i + 1; t.name = `Schedule ${i + 1}`; });
    if (tabs.length > MAX_TABS) {
      plans.push({ facultyId, skip: `needs ${tabs.length} schedules (most is ${MAX_TABS}); left as it is for a manual look`, tabs: [], activation: null });
      continue;
    }

    let activation = { mode: 'SINGLE', slots: [activeTabs[0].slot], anchorWeekStart: null };
    if (activeTabs.length === 2) {
      const sem = semOf.get(`${facultyId}|${active}`) || {};
      const anchor = sem.alternation ? anchorFor(active || null) : null;
      if (sem.alternation && anchor) activation = { mode: 'ALTERNATE', slots: [activeTabs[0].slot, activeTabs[1].slot], anchorWeekStart: anchor };
      else activation = { mode: 'SINGLE', slots: [sem.keepSet === 'B' ? activeTabs[1].slot : activeTabs[0].slot], anchorWeekStart: null };
    }
    plans.push({ facultyId, tabs, activation });
  }
  return plans;
}

// Totals for the dry-run printout.
function summarize(plans) {
  const s = { faculty: 0, skipped: 0, tabs: 0, alternating: 0, assigned: 0, retagged: 0, copied: 0, leftovers: 0 };
  for (const p of plans) {
    if (p.skip) { s.skipped++; continue; }
    if (p.assignToExisting) { s.leftovers += p.assignToExisting.assign.length; continue; }
    s.faculty++;
    s.tabs += p.tabs.length;
    if (p.activation && p.activation.mode === 'ALTERNATE') s.alternating++;
    for (const t of p.tabs) { s.assigned += t.assign.length; s.retagged += t.retag.length; s.copied += t.copies.length; }
  }
  return s;
}

// What each faculty member sees in a Set A week and in a Set B week of every semester, as the Doc 1 reader shows it.
// Must be identical before and after the migration.
function weekViewFingerprints(rows = {}) {
  const out = new Map();
  for (const kind of KINDS) {
    for (const r of rows[kind] || []) {
      const f = id(r.facultyId);
      if (!out.has(f)) out.set(f, []);
      const base = [kind, keyOf(r), Number(r.dayOfWeek), r.startTime, r.endTime, r.subject || '', r.room || '', r.repeat === false ? `once:${r.date}` : 'weekly'].join('|');
      for (const w of ['A', 'B']) if (setOf(r) === 'ALL' || setOf(r) === w) out.get(f).push(`${w}|${base}`);
    }
  }
  for (const [f, list] of out) out.set(f, list.sort().join('\n'));
  return out;
}

module.exports = { planSetMigration, summarize, weekViewFingerprints, activeSemester, MAX_TABS };
