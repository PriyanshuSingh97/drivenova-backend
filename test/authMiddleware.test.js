const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const secret = 'test-jwt-secret-that-is-long-enough-for-tests';
process.env.JWT_SECRET = secret;

const userRecord = {
  _id: '507f1f77bcf86cd799439011',
  username: 'Test Admin',
  email: 'admin@example.com',
  role: 'admin',
  passwordChangedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
  isEmailVerified: true,
};

const resolved = require.resolve('../models/User');
const original = require.cache[resolved];
require.cache[resolved] = {
  id: resolved,
  filename: resolved,
  loaded: true,
  exports: {
    findById: () => ({ select: async () => userRecord }),
  },
};
const authMiddleware = require('../middleware/authMiddleware');

test('rejects tokens created before the account password was changed', async () => {
  const oldToken = jwt.sign({ id: userRecord._id, iat: Math.floor(Date.now() / 1000) - 120 }, secret);
  const req = { headers: { authorization: `Bearer ${oldToken}` } };
  let nextCalled = false;
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  await authMiddleware(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.match(res.body.error, /password has changed/i);
});

test('allows a new token after the password change', async () => {
  const newToken = jwt.sign({ id: userRecord._id }, secret, { expiresIn: '1h' });
  const req = { headers: { authorization: `Bearer ${newToken}` } };
  let nextCalled = false;
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  await authMiddleware(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.user.role, 'admin');
});
 
require.cache[resolved] = original || undefined;
delete require.cache[require.resolve('../middleware/authMiddleware')];
