const jwt = require('jsonwebtoken');
const User = require('../models/User');

async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Please sign in to continue.' });
    }

    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('_id username email role passwordChangedAt isEmailVerified');
    if (!user) return res.status(401).json({ error: 'Your account could not be found. Please sign in again.' });
    if (user.passwordChangedAt && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      return res.status(401).json({ error: 'Your password has changed. Please sign in again.' });
    }

    // Read the role from MongoDB so a removed admin role takes effect on the next request.
    req.user = {
      id: String(user._id),
      username: user.username,
      email: user.email,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
    };
    next();
  } catch (error) {
    if (error.name !== 'TokenExpiredError' && error.name !== 'JsonWebTokenError') {
      console.error('Authentication check failed:', error.message);
    }
    return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
  }
}

function adminMiddleware(req, res, next) {
  if (req.user && req.user.role === 'admin') return next();
  return res.status(403).json({ error: 'This page is only available to DriveNova administrators.' });
}

module.exports = authMiddleware;
module.exports.adminMiddleware = adminMiddleware;
 