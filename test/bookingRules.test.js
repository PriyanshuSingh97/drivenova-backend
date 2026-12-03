const test = require('node:test');
const assert = require('node:assert/strict');
const { getRentalDays, calculateBookingTotal, escapeRegex } = require('../utils/bookingRules');

test('counts rental days using calendar dates', () => {
  assert.equal(getRentalDays('2026-12-10', '2026-12-13'), 3);
});

test('rejects invalid or reversed rental dates', () => {
  assert.throws(() => getRentalDays('2026-02-30', '2026-03-02'));
  assert.throws(() => getRentalDays('2026-12-13', '2026-12-10'));
});

test('calculates the amount from car price and selected services', () => {
  assert.equal(calculateBookingTotal(4000, 2, ['Professional Driver', 'GPS Navigation']), 12000);
});

test('does not accept unknown add-on services', () => {
  assert.throws(() => calculateBookingTotal(4000, 1, ['Free Fuel']), /not available/i);
});

test('escapes user search input before using it as a regular expression', () => {
  assert.equal(escapeRegex('BMW (M3)+'), 'BMW \\(M3\\)\\+');
  assert.equal(new RegExp(escapeRegex('BMW (M3)+'), 'i').test('BMW M3'), false);
});
 