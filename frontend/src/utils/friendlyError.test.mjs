import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyError, responseError } from './friendlyError.ts';

const NO_ACCOUNT = 'No account was found for this email. Please contact the System Administrator to create your account.';
const WEEKLY = 'You have already used your 5 consultation requests with Maria Cruz for that week. Please choose a date in another week.';
const error = (status, message) => responseError({ status }, message);

test('a refused log in shows why (owner, Dec 11 2026)', () => {
  assert.equal(friendlyError(error(403, NO_ACCOUNT), 'Try again.', [403]), NO_ACCOUNT);
});

test('a log in Google cannot confirm is not called an expired session; elsewhere a 401 still is', () => {
  const text = 'Google could not confirm your log in. Please try again.';
  assert.equal(friendlyError(error(401, text), 'Try again.', [401, 403]), text);
  assert.equal(friendlyError(error(401, 'Invalid or expired token'), 'Try again.'), 'Your session expired. Please log in again.');
});

test('the weekly request limit is explained, not called "too many attempts"', () => {
  assert.equal(friendlyError(error(429, WEEKLY), 'Try again.', [429]), WEEKLY);
});

test('everywhere else the general text stays, so a raw "Forbidden" is never shown', () => {
  assert.equal(friendlyError(error(403, 'Forbidden'), 'Try again.'), "You don't have permission to do that.");
  assert.equal(friendlyError(error(429, 'Too many'), 'Try again.'), 'Too many attempts. Please wait a minute and try again.');
  assert.equal(friendlyError(error(403, 'Forbidden'), 'Try again.', [429]), "You don't have permission to do that."); // only the listed status
  assert.match(friendlyError(error(500, 'Server error'), 'Try again.', [403]), /went wrong on our side/);
});

test('an allowed status still never shows an empty or technical text', () => {
  assert.equal(friendlyError(error(403, ''), 'Try again.', [403]), "You don't have permission to do that.");
  assert.equal(friendlyError(error(403, '<!doctype html>'), 'Try again.', [403]), 'Try again.');
});

test('a request that never reaches the server does not blame the internet connection', () => {
  const text = friendlyError(new TypeError('Failed to fetch'), 'Could not log in.');
  assert.equal(text, "Can't reach the server right now. Try again in a few minutes, or from another network.");
  assert.doesNotMatch(text, /internet connection/);
});
