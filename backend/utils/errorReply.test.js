// Run from backend/: node --test utils/errorReply.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const { UserError, sendError, errorHandler } = require('./errorReply');

// Sends one error through a real express app; returns the reply and what was written to the server log.
async function replyTo(error, viaHandler = false) {
  const app = express();
  app.get('/x/:token', (req, res, next) => (viaHandler ? next(error) : sendError(res, error, 'Could not save it.')));
  app.use(errorHandler);
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  const logged = [];
  const { error: original } = console;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/x/private-token`);
    return { status: res.status, body: await res.json(), log: logged.join('\n') };
  } finally { console.error = original; server.close(); }
}

test('a sentence written for the user is sent as it is', async () => {
  const { status, body, log } = await replyTo(new UserError('The spreadsheet is empty.'));
  assert.deepEqual([status, body, log], [400, { error: 'The spreadsheet is empty.' }, '']);
});

test('any other error is logged, and the user gets only the safe sentence', async () => {
  const { status, body, log } = await replyTo(new Error('connect ECONNREFUSED 10.0.0.5:27017'));
  assert.deepEqual([status, body], [500, { error: 'Could not save it.' }]);
  assert.match(log, /10\.0\.0\.5/);
  assert.doesNotMatch(log, /private-token/); // the log names the route, not what was in the address
});

test('an ID that breaks the format rule still gets its own sentence, without the field name', async () => {
  const user = new User({ role: 'STUDENT', name: 'Maria Santos', email: 'm@test.invalid', programPosition: 'BS INFO 3A', schoolId: 'WRONG' });
  const { status, body } = await replyTo(await user.validate().catch((e) => e));
  assert.equal(status, 400);
  assert.match(body.error, /^The School ID must look like /);
});

test("the database library's own validation text is not sent", async () => {
  const user = new User({ role: 'STUDENT', name: 'Maria Santos', email: 'm@test.invalid' }); // no programPosition
  const { status, body } = await replyTo(await user.validate().catch((e) => e));
  assert.deepEqual([status, body], [400, { error: 'Could not save it.' }]);
});

test('a malformed id is the sender\'s mistake, not a server error', async () => {
  const { status, body } = await replyTo(new mongoose.Error.CastError('ObjectId', 'abc', '_id'));
  assert.deepEqual([status, body], [400, { error: 'Could not save it.' }]);
});

test('an error no route caught becomes a safe JSON reply', async () => {
  const { status, body, log } = await replyTo(new Error('secret detail'), true);
  assert.equal(status, 500);
  assert.equal(body.error, 'Something went wrong on our side. Please try again. If it keeps happening, tell your administrator.');
  assert.match(log, /secret detail/);
});
