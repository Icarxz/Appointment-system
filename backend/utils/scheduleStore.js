// Mongo-backed store for utils/scheduleSwap.js. Only Schedule and ConsultationHours: added consultation hours, notes and appointments are not touched.
// Doc 1: a store works on ONE semester of the faculty's schedule, so an import for one semester never removes another
// semester's rows. semesterKey null means the legacy rows written before scripts/migrateScheduleSemesters.js.
// Imported rows are every-week rows (weekSet 'ALL'); the PDF has no Set A / Set B.
const mongoose = require('mongoose');
const Schedule = require('../models/Schedule');
const ConsultationHours = require('../models/ConsultationHours');

function storeFor(semesterKey = null) {
  const scope = semesterKey ? { semesterKey, weekSet: 'ALL' } : {};
  return {
    semesterKey,
    async load(facultyId) {
      const f = { facultyId, semesterKey: semesterKey || null };
      const [classes, hours] = await Promise.all([Schedule.find(f).lean(), ConsultationHours.find(f).lean()]);
      return { classes, hours };
    },
    // Ids are made here first so a failed insert can be undone exactly (insertMany may stop half way).
    async insert(facultyId, classes, hours) {
      const classDocs = classes.map(c => ({ ...c, ...scope, facultyId, _id: new mongoose.Types.ObjectId() }));
      const hourDocs = hours.map(h => ({ ...h, ...scope, facultyId, _id: new mongoose.Types.ObjectId() }));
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

module.exports = { storeFor };
