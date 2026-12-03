const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const crypto = require('node:crypto');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-that-is-long-enough-for-tests';

const users = [];
let nextId = 1;
let verificationTokenSent = '';
let passwordResetTokenSent = '';
const oauthCodeRecords = new Map();

class MockUser {
  constructor(data) {
    Object.assign(this, data);
    this._id = String(nextId++).padStart(24, '0');
  }

  async save() {
    const index = users.findIndex((item) => item._id === this._id);
    if (index >= 0) users[index] = this;
    else users.push(this);
    return this;
  }

  static async create(data) {
    const user = new MockUser(data);
    users.push(user);
    return user;
  }

  static async findOne(query = {}) {
    return users.find((user) => {
      if (query.email && user.email !== query.email) return false;
      if (query.emailVerificationToken && user.emailVerificationToken !== query.emailVerificationToken) return false;
      if (query.passwordResetToken && user.passwordResetToken !== query.passwordResetToken) return false;
      if (query.emailVerificationExpires?.$gt && !(user.emailVerificationExpires > query.emailVerificationExpires.$gt)) return false;
      if (query.passwordResetExpires?.$gt && !(user.passwordResetExpires > query.passwordResetExpires.$gt)) return false;
      return true;
    }) || null;
  }

  static async findById(id) {
    return users.find((user) => user._id === String(id)) || null;
  }
}


class MockOAuthLoginCode {
  static async create(data) {
    oauthCodeRecords.set(data.codeHash, data);
    return data;
  }

  static async findOneAndDelete(query) {
    const record = oauthCodeRecords.get(query.codeHash);
    if (!record || record.expiresAt <= query.expiresAt.$gt) return null;
    oauthCodeRecords.delete(query.codeHash);
    return record;
  }
}

function replaceModule(modulePath, exportsValue) {
  const resolved = require.resolve(modulePath);
  const original = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
  return () => {
    if (original) require.cache[resolved] = original;
    else delete require.cache[resolved];
  };
}

const restoreUser = replaceModule('../models/User', MockUser);
const restoreOAuthCode = replaceModule('../models/OAuthLoginCode', MockOAuthLoginCode);
const restoreAuth = replaceModule('../middleware/authMiddleware', (req, res, next) => {
  req.user = { id: '000000000000000000000001', role: 'user' };
  next();
});
const restoreEmail = replaceModule('../services/emailService', {
  sendVerificationEmail: async (user, token) => { verificationTokenSent = token; return { messageId: 'verify-message' }; },
  sendPasswordResetEmail: async (user, token) => { passwordResetTokenSent = token; return { messageId: 'reset-message' }; },
});

const authRouter = require('../routes/auth');
const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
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
  restoreUser();
  restoreOAuthCode();
  restoreAuth();
  restoreEmail();
  delete require.cache[require.resolve('../routes/auth')];
});

test('registration sends a verification email without blocking account use', async () => {
  await listening;
  users.length = 0;
  verificationTokenSent = '';

  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Test Customer', email: 'new@example.com', password: 'A-strong-password-1' }),
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.verificationEmailSent, true);
  assert.ok(body.token);
  assert.equal(users[0].isEmailVerified, false);
  assert.equal(users[0].emailVerificationToken.length, 64);
  assert.equal(verificationTokenSent.length, 64);
});

test('verification link marks the account as verified and cannot be reused', async () => {
  await listening;
  const response = await fetch(`${baseUrl}/api/auth/verify-email`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: verificationTokenSent }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(users[0].isEmailVerified, true);
  assert.equal(users[0].emailVerificationToken, undefined);

  const repeated = await fetch(`${baseUrl}/api/auth/verify-email`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: verificationTokenSent }),
  });
  assert.equal(repeated.status, 400);
});

test('password reset uses a one-time token and records the password change', async () => {
  await listening;
  passwordResetTokenSent = '';
  const requestResponse = await fetch(`${baseUrl}/api/auth/forgot-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'new@example.com' }),
  });
  assert.equal(requestResponse.status, 200);
  assert.equal(passwordResetTokenSent.length, 64);

  const resetResponse = await fetch(`${baseUrl}/api/auth/reset-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: passwordResetTokenSent, password: 'Another-strong-password-2' }),
  });
  const resetBody = await resetResponse.json();
  assert.equal(resetResponse.status, 200);
  assert.match(resetBody.message, /password has been updated/i);
  assert.ok(users[0].passwordChangedAt instanceof Date);
  assert.equal(users[0].passwordResetToken, undefined);

  const repeated = await fetch(`${baseUrl}/api/auth/reset-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: passwordResetTokenSent, password: 'Another-strong-password-2' }),
  });
  assert.equal(repeated.status, 400);
});


test('OAuth exchange uses an expiring one-time code stored outside the running process', async () => {
  await listening;
  const code = 'a'.repeat(64);
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  oauthCodeRecords.set(codeHash, {
    codeHash,
    user: users[0]._id,
    expiresAt: new Date(Date.now() + 60 * 1000),
  });

  const response = await fetch(`${baseUrl}/api/auth/oauth/exchange`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.token);
  assert.equal(oauthCodeRecords.has(codeHash), false);

  const repeated = await fetch(`${baseUrl}/api/auth/oauth/exchange`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  assert.equal(repeated.status, 400);

  const expiredCode = 'b'.repeat(64);
  const expiredHash = crypto.createHash('sha256').update(expiredCode).digest('hex');
  oauthCodeRecords.set(expiredHash, {
    codeHash: expiredHash,
    user: users[0]._id,
    expiresAt: new Date(Date.now() - 60 * 1000),
  });
  const expired = await fetch(`${baseUrl}/api/auth/oauth/exchange`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: expiredCode }),
  });
  assert.equal(expired.status, 400);
});

test('a customer account cannot use the admin login endpoint', async () => {
  await listening;
  const response = await fetch(`${baseUrl}/api/auth/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'new@example.com', password: 'Another-strong-password-2' }),
  });
  assert.equal(response.status, 403);
});
 