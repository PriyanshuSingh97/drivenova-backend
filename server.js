require('dotenv').config();
const express = require('express');
const cors = require('cors');
const securityHeaders = require('./middleware/securityHeaders');
const session = require('express-session');
const passport = require('passport');
const MongoStore = require('connect-mongo');
const mongoose = require('mongoose');
const connectDB = require('./db');
const rateLimiter = require('./middleware/rateLimiter');
const carRoutes = require('./routes/cars');
const authRoutes = require('./routes/auth');
const bookingRoutes = require('./routes/bookings');
const contactRoutes = require('./routes/contact');
const emailRoutes = require('./routes/email');

require('./config/passport');

const app = express(); 
const PORT = process.env.PORT || 5000;
 
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

const localOrigins = [
  'http://127.0.0.1:5500', 'http://localhost:5500',
  'http://127.0.0.1:5501', 'http://localhost:5501',
];
const configuredOrigins = String(process.env.ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
const allowedOrigins = new Set([
  ...localOrigins,
  process.env.FRONTEND_URL,
  process.env.ADMIN_URL,
  ...configuredOrigins,
].filter(Boolean));

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error('This website is not allowed to access the DriveNova API.'));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
  maxAge: 86400,
}));

app.use(rateLimiter({ windowMs: 15 * 60 * 1000, max: 300 }));

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is missing from the backend environment.');
  process.exit(1);
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error('SESSION_SECRET is missing or too short. Add a random value with at least 32 characters.');
  process.exit(1);
}
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET is missing or too short. Add a different random value with at least 32 characters.');
  process.exit(1);
}

app.use(session({
  name: 'drivenova.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({
    mongoUrl: process.env.MONGODB_URI,
    collectionName: 'sessions',
    ttl: 14 * 24 * 60 * 60,
  }),
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 14 * 24 * 60 * 60 * 1000,
  },
}));

app.use(passport.initialize());
app.use(passport.session());

app.use('/api/cars', carRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/email', emailRoutes);
app.use('/api/auth', authRoutes);

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    uptime: Math.round(process.uptime()),
  });
});

app.get('/', (req, res) => {
  res.json({
    message: 'DriveNova API is running.',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    emailConfigured: Boolean(process.env.BREVO_API_KEY && process.env.EMAIL_FROM_ADDRESS && process.env.ADMIN_NOTIFY_EMAIL),
  });
});

app.use((req, res) => res.status(404).json({ error: `Route not found: ${req.originalUrl}` }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request body.' });
  }
  if (error.message && error.message.includes('not allowed to access')) return res.status(403).json({ error: error.message });
  console.error('Request failed:', error.message);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

async function startServer() {
  try {
    await connectDB();
    const server = app.listen(PORT, '0.0.0.0', () => console.log(`DriveNova API is running on port ${PORT}.`));

    const shutdown = (signal) => {
      console.log(`${signal} received. Closing server...`);
      server.close(async () => {
        await mongoose.disconnect().catch(() => {});
        process.exit(0);
      });
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    console.error('DriveNova could not start:', error.message);
    process.exit(1);
  }
} 

startServer();
