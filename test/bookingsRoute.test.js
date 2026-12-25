const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');

const records = [];
let overlapFound = false;
let emailResult = { owner: { status: 'sent' }, customer: { status: 'sent' } };
let emailCalls = 0;
let statusEmailCalls = 0;
const car = {
  _id: '507f1f77bcf86cd799439011',
  name: 'DriveNova Test Car',
  pricePerDay: 3000,
};

class MockBooking {
  constructor(data) {
    Object.assign(this, data);
    this._id = `00000000000000000000000${records.length + 1}`;
  }

  async save() {
    return this;
  }

  static async create(data) {
    const booking = new MockBooking(data);
    records.push(booking);
    return booking;
  }

  static findOne() {
    return {
      select: async () => overlapFound ? { _id: 'existing-booking' } : null,
    };
  }

  static async findById(id) {
    return records.find((record) => String(record._id) === String(id)) || null;
  }
}

function replaceModule(modulePath, exportsValue) {
  const resolved = require.resolve(modulePath);
  const original = require.cache[resolved];
  require.cache[resolved] = {
    id: resolved,
    filename: resolved,
    loaded: true,
    exports: exportsValue,
  };
  return () => {
    if (original) require.cache[resolved] = original;
    else delete require.cache[resolved];
  };
}

const restoreBooking = replaceModule('../models/Booking', MockBooking);
const restoreCar = replaceModule('../models/Car', {
  findById: async () => car,
  findOne: async () => car,
});
const restoreAuth = replaceModule('../middleware/authMiddleware', Object.assign(
  (req, res, next) => {
    req.user = { id: '507f1f77bcf86cd799439012', role: 'user' };
    next();
  },
  { adminMiddleware: (req, res, next) => next() },
));
const restoreEmail = replaceModule('../services/emailService', {
  sendBookingEmails: async (booking, recipients) => {
    emailCalls += 1;
    assert.equal(booking.status, 'confirmed');
    assert.deepEqual(recipients, ['owner', 'customer']);
    return emailResult;
  },
  updateBookingStatusEmail: async (booking, status) => {
    statusEmailCalls += 1;
    booking.statusNotification = { status: 'sent', bookingStatus: status, attempts: statusEmailCalls };
    return { status: 'sent' };
  },
});

const bookingsRouter = require('../routes/bookings');
const app = express();
app.use(express.json());
app.use('/api/bookings', bookingsRouter);

const server = http.createServer(app);
let baseUrl;
const listening = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
});

after(async () => {
  await listening;
  await new Promise((resolve) => server.close(resolve));
  restoreBooking();
  restoreCar();
  restoreAuth();
  restoreEmail();
  delete require.cache[require.resolve('../routes/bookings')];
});

function futureDate(daysAhead) {
  const date = new Date(Date.now() + daysAhead * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

const TEST_PICKUP = futureDate(7);
const TEST_DROPOFF = futureDate(9);

test('creates a confirmed booking using the server price and immediately attempts both emails', async () => {
  await listening;

  records.length = 0;
  overlapFound = false;
  emailResult = { owner: { status: 'sent' }, customer: { status: 'sent' } };
  emailCalls = 0;
  statusEmailCalls = 0;

  const response = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Customer',
      email: 'customer@example.com',
      phone: '+91 9876543210',
      car_id: car._id,
      car_model: car.name,
      pickup_date: TEST_PICKUP,
      dropoff_date: TEST_DROPOFF,
      pickup_location: 'Delhi',
      dropoff_location: 'Delhi',
      services: ['Professional Driver', 'GPS Navigation'],
      total_amount: 1,
    }),
  });

  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.booking.status, 'confirmed');
  assert.equal(body.booking.total_amount, 10000);
  assert.equal(emailCalls, 1);
  assert.equal(records.length, 1);
  assert.equal(records[0].emailNotifications.owner.status, 'pending');
  assert.equal(records[0].emailNotifications.customer.status, 'pending');
});

test('emails the customer when an admin changes a booking to cancelled', async () => {
  const booking = records[0];
  const response = await fetch(`${baseUrl}/api/bookings/${booking._id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'cancelled' }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.booking.status, 'cancelled');
  assert.equal(body.statusEmail.status, 'sent');
  assert.equal(statusEmailCalls, 1);
});

test('checks availability and emails the customer when a cancelled booking is re-confirmed', async () => {
  overlapFound = false;
  const booking = records[0];
  const response = await fetch(`${baseUrl}/api/bookings/${booking._id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'confirmed' }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.booking.status, 'confirmed');
  assert.equal(body.statusEmail.status, 'sent');
  assert.equal(statusEmailCalls, 2);
});

test('rejects overlapping bookings before sending emails', async () => {
  overlapFound = true;
  const previousCalls = emailCalls;
  const response = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Customer', email: 'customer@example.com', phone: '+91 9876543210',
      car_id: car._id, car_model: car.name,
      pickup_date: TEST_PICKUP, dropoff_date: TEST_DROPOFF,
      pickup_location: 'Delhi', dropoff_location: 'Delhi', services: [], total_amount: 1,
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.match(body.error, /already booked/i);
  assert.equal(emailCalls, previousCalls);
});

test('keeps a saved booking confirmed when email delivery reports failure', async () => {
  overlapFound = false;
  emailResult = { owner: { status: 'failed' }, customer: { status: 'sent' } };
  const response = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Customer', email: 'customer@example.com', phone: '+91 9876543210',
      car_id: car._id, car_model: car.name,
      pickup_date: TEST_PICKUP, dropoff_date: TEST_DROPOFF,
      pickup_location: 'Delhi', dropoff_location: 'Delhi', services: [], total_amount: 1,
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.booking.status, 'confirmed');
  assert.equal(body.emails.owner.status, 'failed');
});
