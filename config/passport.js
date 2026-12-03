const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const GitHubStrategy = require('passport-github2').Strategy;
const User = require('../models/User');

const BACKEND_URL = process.env.BACKEND_URL;

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && BACKEND_URL) {
  passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: `${BACKEND_URL}/api/auth/google/callback`,
  }, async (accessToken, refreshToken, profile, done) => {
    try {
      const emailRecord = (profile.emails || []).find((item) => item.value);
      const email = emailRecord?.value?.toLowerCase().trim();
      const isVerified = profile._json?.email_verified === true || emailRecord?.verified === true;
      if (!email || !isVerified) return done(new Error('Use a Google account with a verified email address.'), null);

      let user = await User.findOne({ googleId: profile.id });
      if (!user) {
        user = await User.findOne({ email });
        if (user) {
          if (!isVerified) return done(new Error('The Google email must be verified before linking accounts.'), null);
          user.googleId = profile.id;
          user.isEmailVerified = true;
          user.profileImage = user.profileImage || profile.photos?.[0]?.value || '';
          await user.save();
        } else {
          user = await User.create({
            googleId: profile.id,
            username: profile.displayName || email.split('@')[0],
            email,
            profileImage: profile.photos?.[0]?.value || '',
            role: 'user',
            isEmailVerified: true,
          });
        }
      }
      return done(null, user);
    } catch (error) {
      console.error('Google sign-in failed:', error.message);
      return done(error, null);
    }
  }));
} else {
  console.log('Google sign-in is disabled until its OAuth environment variables are added.');
}

if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET && BACKEND_URL) {
  passport.use(new GitHubStrategy({
    clientID: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    callbackURL: `${BACKEND_URL}/api/auth/github/callback`,
    scope: ['user:email'],
  }, async (accessToken, refreshToken, profile, done) => {
    try {
      // Asking GitHub for /user/emails also works when the address is private.
      const response = await fetch('https://api.github.com/user/emails', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'DriveNova',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('GitHub did not share a verified email address.');
      const emails = await response.json();
      const emailRecord = emails.find((item) => item.primary && item.verified) || emails.find((item) => item.verified);
      const email = emailRecord?.email?.toLowerCase().trim();
      if (!email) return done(new Error('Your GitHub account needs a verified email address.'), null);

      let user = await User.findOne({ githubId: profile.id });
      if (!user) {
        user = await User.findOne({ email });
        if (user) {
          user.githubId = profile.id;
          user.isEmailVerified = true;
          user.profileImage = user.profileImage || profile._json?.avatar_url || '';
          await user.save();
        } else {
          user = await User.create({
            githubId: profile.id,
            username: profile.username || profile.displayName || email.split('@')[0],
            email,
            profileImage: profile._json?.avatar_url || '',
            role: 'user',
            isEmailVerified: true,
          });
        }
      }
      return done(null, user);
    } catch (error) {
      console.error('GitHub sign-in failed:', error.message);
      return done(error, null);
    }
  }));
} else {
  console.log('GitHub sign-in is disabled until its OAuth environment variables are added.');
}

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    done(null, await User.findById(id));
  } catch (error) {
    done(error, null);
  }
});
 