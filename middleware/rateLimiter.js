// A small in-memory rate limiter is enough for the single-instance hobby setup.
// If DriveNova moves to multiple backend instances, use a shared store such as Redis.
function rateLimiter({ windowMs = 15 * 60 * 1000, max = 100, message = 'Too many requests. Please try again later.' } = {}) {
  const clients = new Map();
  let cleanupAt = Date.now() + windowMs;

  return (req, res, next) => {
    const now = Date.now();
    if (now > cleanupAt) {
      for (const [key, record] of clients) {
        if (record.resetAt <= now) clients.delete(key);
      }
      cleanupAt = now + windowMs;
    }

    const key = req.ip || req.socket.remoteAddress || 'unknown';
    let record = clients.get(key);
    if (!record || record.resetAt <= now) {
      record = { count: 0, resetAt: now + windowMs };
      clients.set(key, record);
    }

    record.count += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - record.count)));
    res.setHeader('RateLimit-Reset', String(Math.ceil(record.resetAt / 1000)));

    if (record.count > max) {
      return res.status(429).json({ error: message });
    }
    next();
  };
}

module.exports = rateLimiter;
