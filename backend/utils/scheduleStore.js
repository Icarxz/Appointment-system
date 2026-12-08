// Mongo-backed store for utils/scheduleSwap.js. Only Schedule and ConsultationHours: added consultation hours, notes and appointments are not touched.
//
// Doc 4: a store works on ONE schedule tab, so an import never removes another tab's rows. It loads (for the
// "current schedule" fingerprint) and replaces exactly the rows the readers treat as that tab: its own rows, plus rows
// without a tab when it is the first tab (utils/tabReads.js tabRowFilter). A person with no tabs yet: all their rows.
// Imported rows get the tab's id, and (for the Doc 1-3 editor, until Doc 4 step 3) the semester key, as every-week
// rows (weekSet 'ALL'); the PDF has no Set A / Set B.
const mongoose = require('mongoose');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');
const { loadTabContexts } = require('./scheduleSetStore');
const { resolveActiveSet } = require('./scheduleSets');
const { tabRowFilter } = require('./tabReads');

//   scope: { setId ('' = no tabs), defaultSetId, semesterKey (stamped on new rows, may be null) }
function storeFor({ setId = '', defaultSetId = '', semesterKey = null } = {}) {
  const stamp = { ...(setId ? { scheduleSetId: setId } : {}), ...(semesterKey ? { semesterKey, weekSet: 'ALL' } : {}) };
  return {
    setId,
    defaultSetId,
    semesterKey,
    async load(facultyId) {
      const f = tabRowFilter(facultyId, setId, defaultSetId);
      const [classes, hours] = await Promise.all([Schedule.find(f).lean(), ConsultationHours.find(f).lean()]);
      return { classes, hours };
    },
    // Ids are made here first so a failed insert can be undone exactly (insertMany may stop half way).
    async insert(facultyId, classes, hours) {
      const classDocs = classes.map(c => ({ ...c, ...stamp, facultyId, _id: new mongoose.Types.ObjectId() }));
      const hourDocs = hours.map(h => ({ ...h, ...stamp, facultyId, _id: new mongoose.Types.ObjectId() }));
      const created = { classIds: classDocs.map(d => d._id), hourIds: hourDocs.map(d => d._id) };
      try {
        if (classDocs.length) await Schedule.insertMany(classDocs);
        if (hourDocs.length) await ConsultationHours.insertMany(hourDocs);
      } catch (e) {
        await Schedule.deleteMany({ _id: { $in: created.classIds } }).catch(() => {});
        await ConsultationHours.deleteMany({ _id: { $in: created.hourIds } }).catch(() => {});
        throw e;
      }
      return created;
    },
    async remove({ classIds = [], hourIds = [] }) {
      if (classIds.length) await Schedule.deleteMany({ _id: { $in: classIds } });
      if (hourIds.length) await ConsultationHours.deleteMany({ _id: { $in: hourIds } });
    },
  };
}

// The store for the tab in use on a date (resolveActiveSet), or for a given tab id (an import that already chose one).
async function storeForTab(facultyId, { date, setId, semesterKey = null } = {}) {
  const ctx = (await loadTabContexts([facultyId])).get(String(facultyId));
  const tab = setId ? String(setId) : resolveActiveSet(ctx.log, date, ctx.defaultSetId).setId;
  return storeFor({ setId: tab, defaultSetId: ctx.defaultSetId || '', semesterKey });
}

// The ACTIVE imports of the same tab (superseded when a new import of that tab is applied). Imports from before tabs
// have no scheduleSetId and count as the first tab's; with no tabs, the semester decides as before.
function activeImportsFilter(facultyId, store) {
  if (!store.setId) return { facultyId, status: 'ACTIVE', semesterKey: store.semesterKey || null };
  const own = [{ scheduleSetId: store.setId }];
  if (String(store.setId) === String(store.defaultSetId)) own.push({ scheduleSetId: null });
  return { facultyId, status: 'ACTIVE', $or: own };
}

module.exports = { storeFor, storeForTab, activeImportsFilter };
