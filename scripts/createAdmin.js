require('dotenv').config();
const bcrypt = require('bcryptjs');
const connectDB = require('../db');
const User = require('../models/User');

async function createAdmin() {
  const email = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_BOOTSTRAP_PASSWORD || '');
  const username = String(process.env.ADMIN_BOOTSTRAP_USERNAME || 'DriveNova Admin').trim();

  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error('Set a valid ADMIN_BOOTSTRAP_EMAIL in your local .env file.');
  if (password.length < 8) throw new Error('Set an ADMIN_BOOTSTRAP_PASSWORD with at least 8 characters.');

  await connectDB();
  let user = await User.findOne({ email });
  const hashedPassword = await bcrypt.hash(password, 12);

  if (user) {
    user.username = username || user.username;
    user.password = hashedPassword;
    user.role = 'admin';
    user.isEmailVerified = true;
    user.passwordChangedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    await user.save();
    console.log(`Admin access updated for ${email}.`);
  } else {
    user = await User.create({
      username: username || 'DriveNova Admin',
      email,
      password: hashedPassword,
      role: 'admin',
      isEmailVerified: true,
      passwordChangedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
    });
    console.log(`Admin account created for ${email}.`);
  }
  console.log('You can now sign in through the DriveNova admin website.');
}

createAdmin()
  .catch((error) => {
    console.error('Could not set up the admin account:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    const mongoose = require('mongoose');
    await mongoose.disconnect().catch(() => {});
  });
 