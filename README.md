# DriveNova Backend

REST API for DriveNova built with Node.js, Express, and MongoDB.

- **Live API:** https://drivenova-backend.onrender.com
- **Live website:** https://drivenova.onrender.com
- **Frontend repo:** https://github.com/PriyanshuSingh97/drive-nova-frontend

## What it does

- Customer registration and login (email/password, Google, and GitHub OAuth).
- Optional email verification and one-time password reset links.
- Public car listings and filters, plus admin-only add/edit/delete routes.
- Signed Cloudinary upload signatures for car images.
- Booking creation with date validation, double-booking checks, and server-side pricing.
- Confirmation, status-change, and contact emails sent over HTTPS via Brevo (with delivery tracking and admin retry routes).
- Contact form storage and admin listing.

## Running locally

Requires Node.js 18+.

1. Create a `.env` file in this folder with your MongoDB, JWT, session, Cloudinary, and Brevo keys (see the table below).
2. Install packages and start the server:

```powershell
npm ci
npm run dev
```

The API listens on `http://localhost:5000` by default. Run tests with:

```powershell
npm test
```

## Creating an admin account

Add these temporarily to your local `.env` and run `npm run make-admin`:

```env
ADMIN_BOOTSTRAP_EMAIL=your-email@example.com
ADMIN_BOOTSTRAP_PASSWORD=your-strong-password
ADMIN_BOOTSTRAP_USERNAME=DriveNova Admin
```

Remove those three values once the script finishes. Do not put them on Render.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `JWT_SECRET` | Random secret (32+ chars) for API tokens |
| `SESSION_SECRET` | Random secret (32+ chars) for OAuth sessions |
| `FRONTEND_URL` | Frontend origin used in OAuth and email links |
| `ADMIN_URL` | Optional separate admin origin allowed by CORS |
| `BACKEND_URL` | Public API URL for OAuth callbacks |
| `ALLOWED_ORIGINS` | Extra comma-separated CORS origins |
| `BREVO_API_KEY` | Brevo transactional email API key |
| `EMAIL_FROM_NAME` | Sender name on outgoing emails |
| `EMAIL_FROM_ADDRESS` | Verified Brevo sender email |
| `ADMIN_NOTIFY_EMAIL` | Inbox for new booking and contact notifications |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google OAuth |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Optional GitHub OAuth |
| `NODE_ENV` | Set to `production` on Render |

## Main routes

| Route | Description |
| --- | --- |
| `GET /` | API status |
| `GET /api/health` | Health check with DB state and uptime |
| `GET /api/cars` | Public car list and filters |
| `POST /api/cars` | Add a car (admin) |
| `PUT /api/cars/:id` | Update a car (admin) |
| `DELETE /api/cars/:id` | Delete a car if no active/upcoming bookings (admin) |
| `POST /api/cars/upload-signature` | Get a signed Cloudinary upload payload (admin) |
| `POST /api/auth/register` | Register a user |
| `POST /api/auth/login` | User login |
| `POST /api/auth/admin/login` | Admin-only login |
| `POST /api/auth/verify-email` | Verify email token |
| `POST /api/auth/resend-verification` | Resend verification link |
| `POST /api/auth/forgot-password` | Request password reset email |
| `POST /api/auth/reset-password` | Reset password with token |
| `GET /api/auth/me` | Current user info |
| `GET /api/auth/google`, `GET /api/auth/github` | OAuth sign-in |
| `POST /api/auth/oauth/exchange` | Exchange one-time OAuth code for JWT |
| `POST /api/bookings` | Create and confirm a booking |
| `GET /api/bookings/mine` | Logged-in user's bookings |
| `GET /api/bookings`, `GET /api/bookings/stats` | All bookings and stats (admin) |
| `PATCH /api/bookings/:id/status` | Update booking status and email customer (admin) |
| `POST /api/bookings/:id/retry-email` | Retry failed booking email (admin) |
| `POST /api/bookings/:id/retry-status-email` | Retry failed status email (admin) |
| `POST /api/contact` | Save message and notify owner |
| `GET /api/contact` | List contact messages (admin) |
| `POST /api/contact/:id/retry-email` | Retry failed contact notification (admin) |
| `POST /api/email/test` | Send a test email (admin) |

## Deployment (Render)

- Service type: Web Service
- Build command: `npm ci`
- Start command: `npm start`
- Add the environment variables above in Render's dashboard.

## Notes

- Admin role is checked in MongoDB on every authenticated request so role changes apply right away.
- Booking availability uses an in-memory per-car lock for a single Render instance.
- Brevo's HTTPS API is used instead of SMTP because Render free instances block outbound SMTP ports.
