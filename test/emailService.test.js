const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeHtml } = require('../services/emailService');

test('escapes customer text before adding it to email HTML', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});


test('sends both booking emails through Brevo and stores delivery results', async () => {
  const oldEnv = {
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    EMAIL_FROM_ADDRESS: process.env.EMAIL_FROM_ADDRESS,
    EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
    ADMIN_NOTIFY_EMAIL: process.env.ADMIN_NOTIFY_EMAIL,
  };
  const oldFetch = global.fetch;
  process.env.BREVO_API_KEY = 'test-api-key';
  process.env.EMAIL_FROM_ADDRESS = 'bookings@example.com';
  process.env.EMAIL_FROM_NAME = 'DriveNova';
  process.env.ADMIN_NOTIFY_EMAIL = 'owner@example.com';
  let calls = 0;
  global.fetch = async (url, options) => {
    calls += 1;
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['api-key'], 'test-api-key');
    return { ok: true, json: async () => ({ messageId: `message-${calls}` }) };
  };

  try {
    const { sendBookingEmails } = require('../services/emailService');
    const booking = {
      _id: 'booking-test-123', name: 'Test Customer', email: 'customer@example.com', phone: '+91 9876543210',
      car_model: 'BMW 5 Series', pickup_date: new Date('2026-12-10T00:00:00Z'),
      dropoff_date: new Date('2026-12-12T00:00:00Z'), pickup_location: 'Delhi', dropoff_location: 'Delhi',
      services: ['GPS Navigation'], total_amount: 9000, status: 'confirmed',
      emailNotifications: { owner: { status: 'pending', attempts: 0 }, customer: { status: 'pending', attempts: 0 } },
      async save() {},
    };
    const result = await sendBookingEmails(booking);
    assert.equal(calls, 2);
    assert.equal(result.owner.status, 'sent');
    assert.equal(result.customer.status, 'sent');
    assert.equal(booking.emailNotifications.owner.attempts, 1);
    assert.equal(booking.emailNotifications.customer.attempts, 1);
  } finally {
    global.fetch = oldFetch;
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('sends verification and password reset links using the configured website address', async () => {
  const oldEnv = {
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    EMAIL_FROM_ADDRESS: process.env.EMAIL_FROM_ADDRESS,
    EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
    FRONTEND_URL: process.env.FRONTEND_URL,
  };
  const oldFetch = global.fetch;
  process.env.BREVO_API_KEY = 'test-api-key';
  process.env.EMAIL_FROM_ADDRESS = 'bookings@example.com';
  process.env.EMAIL_FROM_NAME = 'DriveNova';
  process.env.FRONTEND_URL = 'https://drivenova.example';
  const messages = [];
  global.fetch = async (url, options) => {
    messages.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ messageId: `account-message-${messages.length}` }) };
  };

  try {
    const { sendVerificationEmail, sendPasswordResetEmail } = require('../services/emailService');
    await sendVerificationEmail({ username: '<Customer>', email: 'customer@example.com' }, 'a'.repeat(64));
    await sendPasswordResetEmail({ username: 'Customer', email: 'customer@example.com' }, 'b'.repeat(64));
    assert.equal(messages.length, 2);
    assert.match(messages[0].htmlContent, /verify_email=a{64}/);
    assert.match(messages[0].htmlContent, /&lt;Customer&gt;/);
    assert.match(messages[1].htmlContent, /reset_token=b{64}/);
  } finally {
    global.fetch = oldFetch;
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
 