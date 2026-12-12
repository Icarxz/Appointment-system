const express = require('express');
const mongoose = require('mongoose');
const Term = require('../models/Term');
const { requireAuth } = require('../middleware/auth');
const { validateTerm, buildTermCalendar } = require('../utils/termCalendar');
const { manilaNow } = require('../utils/manilaTime');
const { appendHistoryEvent } = require('../utils/historyEvents');
const { valueChanges } = require('../utils/accountChanges');

const router = express.Router();
const ALL_ROLES = ['STUDENT', 'FACULTY', 'DEAN', 'ADMIN'];

const termFacts = (term) => ({ term: term.name, academicYear: term.academicYear, startDate: term.startDate, endDate: term.endDate });
const recordTerm = (req, eventType, details) => appendHistoryEvent({
  userId: req.user.userId, actorId: req.user.userId, actorRole: req.user.role, eventType, details,
});

router.get('/', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const terms = await Term.find().sort({ startDate: 1, academicYear: 1, name: 1 }).lean();
    res.json(terms);
  } catch (error) {
    console.error('Term calendar load failed:', error.message);
    res.status(500).json({ error: 'Could not load the term calendar.' });
  }
});

// The default semesters merged with the Admin terms, for the History period control
// (Semester steps) and the weekly consultation forms (term per week). Covers the last
// five academic years, the next one, and every Admin term.
router.get('/calendar', requireAuth(ALL_ROLES), async (req, res) => {
  try {
    const terms = await Term.find().select('academicYear name startDate endDate').lean();
    const year = Number(manilaNow().dateStr.slice(0, 4));
    res.json(buildTermCalendar(terms, { fromYear: year - 5, toYear: year + 1 }));
  } catch (error) {
    console.error('Term calendar list failed:', error.message);
    res.status(500).json({ error: 'Could not load the term calendar.' });
  }
});

router.post('/', requireAuth(['ADMIN']), async (req, res) => {
  try {
    const existing = await Term.find().select('name academicYear startDate endDate').lean();
    const validation = validateTerm(req.body || {}, existing);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const term = await Term.create({ ...validation.value, createdBy: req.user.userId });
    await recordTerm(req, 'TERM_ADDED', termFacts(term));
    res.status(201).json(term);
  } catch (error) {
    console.error('Term creation failed:', error.message);
    res.status(500).json({ error: 'Could not create the term.' });
  }
});

router.put('/:id', requireAuth(['ADMIN']), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid term.' });
    const term = await Term.findById(req.params.id);
    if (!term) return res.status(404).json({ error: 'Term not found.' });

    const existing = await Term.find({ _id: { $ne: term._id } }).select('name academicYear startDate endDate').lean();
    const validation = validateTerm(req.body || {}, existing);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const before = termFacts(term);
    Object.assign(term, validation.value);
    await term.save();
    const changes = valueChanges(before, termFacts(term));
    if (changes.length) await recordTerm(req, 'TERM_UPDATED', { ...termFacts(term), changes });
    res.json(term);
  } catch (error) {
    console.error('Term update failed:', error.message);
    res.status(500).json({ error: 'Could not update the term.' });
  }
});

router.delete('/:id', requireAuth(['ADMIN']), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid term.' });
    const term = await Term.findById(req.params.id);
    if (!term) return res.status(404).json({ error: 'Term not found.' });
    await term.deleteOne();
    await recordTerm(req, 'TERM_DELETED', termFacts(term));
    res.json({ message: 'Term deleted.' });
  } catch (error) {
    console.error('Term deletion failed:', error.message);
    res.status(500).json({ error: 'Could not delete the term.' });
  }
});

module.exports = router;
