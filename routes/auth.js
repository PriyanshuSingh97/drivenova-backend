const express = require('express');
const passport = require('passport');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const User = require('../models/User');
const OAuthLoginCode = require('../models/OAuthLoginCode');
const authMiddleware = require('../middleware/authMiddleware');
const rateLimiter = require('../middleware/rateLimiter');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../services/emailService');
 
const router = express.Router();
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5500';
const authRateLimit = rateLimiter({ windowMs: 15 * 60 * 1000, max: 12, message: 'Too many sign-in attempts. Please try again in 15 minutes.' });
const recoveryRateLimit = rateLimiter({ windowMs: 60 * 60 * 1000, max: 5, message: 'Too many requests. Please try again later.' });

function createToken(user) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured.');
  return jwt.sign({ id: user._id, username: user.username, email: user.email }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

function authResponse(user, token) {
  return {
    message: 'Login successful.',
    token,
    user: { id: user._id, username: user.username, email: user.email, role: user.role, isEmailVerified: user.isEmailVerified },
  };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createRawToken() {
  return crypto.randomBytes(32).toString('hex');
}

router.post('/register', authRateLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!username || !email || !password) return res.status(400).json({ error: 'Name, email and password are required.' });
    if (username.length > 60 || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid name and email address.' });
    if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    if (await User.findOne({ email })) return res.status(409).json({ error: 'An account with this email already exists.' });

    const rawToken = createRawToken();
    const user = await User.create({
      username,
      email,
      password: await bcrypt.hash(password, 12),
      role: 'user',
      isEmailVerified: false,
      emailVerificationToken: hashToken(rawToken),
      emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    let verificationEmailSent = false;
    try {
      await sendVerificationEmail(user, rawToken);
      verificationEmailSent = true;
    } catch (emailError) {
      console.error('Account verification email could not be sent:', emailError.message);
    }

    return res.status(201).json({
      message: verificationEmailSent
        ? 'Account created. A verification link has been sent to your email. You can use your account while you verify it.'
        : 'Account created. Email verification could not be sent right now, but you can still use your account.',
      token: createToken(user),
      user: { id: user._id, username: user.username, email: user.email, role: user.role, isEmailVerified: false },
      verificationEmailSent,
    });
  } catch (error) {
    console.error('Registration failed:', error.message);
    if (error.code === 11000) return res.status(409).json({ error: 'An account with this email already exists.' });
    return res.status(500).json({ error: 'Could not create your account. Please try again.' });
  }
});

async function checkPasswordLogin(req, res, adminOnly) {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
    const user = await User.findOne({ email });
    if (!user || !user.password || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: 'The email or password is incorrect.' });
    }
    if (adminOnly && user.role !== 'admin') {
      return res.status(403).json({ error: 'This account does not have administrator access.' });
    }
    return res.status(200).json(authResponse(user, createToken(user)));
  } catch (error) {
    console.error('Login failed:', error.message);
    return res.status(500).json({ error: 'Could not sign in. Please try again.' });
  }
}

router.post('/login', authRateLimit, (req, res) => checkPasswordLogin(req, res, false));
router.post('/admin/login', authRateLimit, (req, res) => checkPasswordLogin(req, res, true));

router.post('/verify-email', recoveryRateLimit, async (req, res) => {
  try {
    const token = String(req.body.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ error: 'This verification link is not valid.' });
    const user = await User.findOne({ emailVerificationToken: hashToken(token), emailVerificationExpires: { $gt: new Date() } });
    if (!user) return res.status(400).json({ error: 'This verification link has expired or has already been used.' });
    user.isEmailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpires = undefined;
    await user.save();
    return res.json({ message: 'Your email address has been verified.' });
  } catch (error) {
    console.error('Email verification failed:', error.message);
    return res.status(500).json({ error: 'Could not verify your email. Please try again.' });
  }
});

router.post('/resend-verification', authMiddleware, recoveryRateLimit, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    if (user.isEmailVerified) return res.json({ message: 'Your email is already verified.' });
    const token = createRawToken();
    user.emailVerificationToken = hashToken(token);
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();
    await sendVerificationEmail(user, token);
    return res.json({ message: 'A new verification link has been sent.' });
  } catch (error) {
    console.error('Could not resend verification email:', error.message);
    return res.status(502).json({ error: 'Could not send the verification email. Please try again later.' });
  }
});

router.post('/forgot-password', recoveryRateLimit, async (req, res) => {
  const genericMessage = 'If an account matches that email, a password reset link will be sent.';
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return res.json({ message: genericMessage });
    const user = await User.findOne({ email });
    if (!user || !user.password) return res.json({ message: genericMessage });

    const token = createRawToken();
    user.passwordResetToken = hashToken(token);
    user.passwordResetExpires = new Date(Date.now() + 30 * 60 * 1000);
    await user.save();
    try {
      await sendPasswordResetEmail(user, token);
    } catch (emailError) {
      user.passwordResetToken = undefined;
      user.passwordResetExpires = undefined;
      await user.save().catch(() => {});
      console.error('Password reset email could not be sent:', emailError.message);
    }
    return res.json({ message: genericMessage });
  } catch (error) {
    console.error('Password reset request failed:', error.message);
    return res.json({ message: genericMessage });
  }
});

router.post('/reset-password', recoveryRateLimit, async (req, res) => {
  try {
    const token = String(req.body.token || '');
    const password = String(req.body.password || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ error: 'This password reset link is not valid.' });
    if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    const user = await User.findOne({ passwordResetToken: hashToken(token), passwordResetExpires: { $gt: new Date() } });
    if (!user) return res.status(400).json({ error: 'This password reset link has expired or has already been used.' });

    user.password = await bcrypt.hash(password, 12);
    user.passwordChangedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();
    return res.json({ message: 'Your password has been updated. Please sign in again.' });
  } catch (error) {
    console.error('Password reset failed:', error.message);
    return res.status(500).json({ error: 'Could not reset your password. Please try again.' });
  }
});

async function issueOAuthCode(user, res) {
  const code = createRawToken();
  await OAuthLoginCode.create({
    codeHash: hashToken(code),
    user: user._id,
    expiresAt: new Date(Date.now() + 60 * 1000),
  });

  const redirectUrl = new URL(FRONTEND_URL);
  // Keep the short-lived code in the URL fragment so it is not sent in HTTP requests or referrer headers.
  redirectUrl.hash = new URLSearchParams({ oauth_code: code }).toString();
  res.redirect(redirectUrl.toString());
}

router.post('/oauth/exchange', authRateLimit, async (req, res) => {
  try {
    const code = String(req.body.code || '');
    if (!/^[a-f0-9]{64}$/i.test(code)) {
      return res.status(400).json({ error: 'This sign-in link has expired. Please try again.' });
    }

    // Deleting the code as part of the lookup makes it one-time, even if two requests arrive together.
    const record = await OAuthLoginCode.findOneAndDelete({
      codeHash: hashToken(code),
      expiresAt: { $gt: new Date() },
    });
    if (!record) return res.status(400).json({ error: 'This sign-in link has expired or has already been used. Please try again.' });

    const user = await User.findById(record.user);
    if (!user) return res.status(400).json({ error: 'This account could not be found. Please sign in again.' });
    return res.json({ token: createToken(user) });
  } catch (error) {
    console.error('OAuth code exchange failed:', error.message);
    return res.status(500).json({ error: 'Could not complete sign-in. Please try again.' });
  }
});

router.get('/google', (req, res, next) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.redirect(`${FRONTEND_URL}?error=google_not_configured`);
  }
  return passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
});

router.get('/google/callback', passport.authenticate('google', { failureRedirect: `${FRONTEND_URL}?error=google_login_failed`, session: false }), async (req, res) => {
  try {
    if (!req.user) return res.redirect(`${FRONTEND_URL}?error=user_not_found`);
    await issueOAuthCode(req.user, res);
  } catch (error) {
    console.error('Google callback failed:', error.message);
    res.redirect(`${FRONTEND_URL}?error=google_login_failed`);
  }
});

router.get('/github', (req, res, next) => {
  if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) {
    return res.redirect(`${FRONTEND_URL}?error=github_not_configured`);
  }
  return passport.authenticate('github', { scope: ['user:email'] })(req, res, next);
});

router.get('/github/callback', passport.authenticate('github', { failureRedirect: `${FRONTEND_URL}?error=github_login_failed`, session: false }), async (req, res) => {
  try {
    if (!req.user) return res.redirect(`${FRONTEND_URL}?error=user_not_found`);
    await issueOAuthCode(req.user, res);
  } catch (error) {
    console.error('GitHub callback failed:', error.message);
    res.redirect(`${FRONTEND_URL}?error=github_login_failed`);
  }
});

router.get('/me', authMiddleware, (req, res) => res.json({ user: req.user }));

module.exports = router;
