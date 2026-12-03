# DriveNova backend

This is the API used by my public website and admin panel. It is built with Node.js, Express and MongoDB. I have kept the existing API structure and added the booking, email and admin features around it.

## What it handles

- Customer registration and sign-in with email/password, Google and GitHub.
- Public car listings and admin-only car changes.
- Booking creation, date checks, availability checks and server-side price calculation.
- Immediate owner and customer booking emails through the Brevo API.
- Contact form messages and owner email notifications.
- Admin routes for bookings, booking status, email retry and contact messages. Customers receive a status-update email if a booking is cancelled, completed or re-confirmed. The backend checks availability again before re-confirming a cancelled booking.
- Signed Cloudinary image uploads.

## Local setup

Use Node.js 18 or newer. In this folder, make a private `.env` file from the example:

```powershell
Copy-Item .env.example .env
```

Fill in the values before starting the server. At a minimum, the backend needs MongoDB, Cloudinary, a JWT secret and a session secret. Email keys are needed for the confirmation emails.

Install and run:

```powershell
npm ci
npm run dev
```

The API runs on `http://localhost:5000` by default. To run the automated checks:

```powershell
npm test
```

## Set up the admin account once

The admin panel no longer asks me to copy a JWT token from the browser. It has a normal email and password sign-in page, and the backend checks that the account really has the `admin` role.

To create or promote the admin account, set these three values in my **local** `.env` file:

```env
ADMIN_BOOTSTRAP_EMAIL=my-admin-email@example.com
ADMIN_BOOTSTRAP_PASSWORD=use-a-long-password-here
ADMIN_BOOTSTRAP_USERNAME=DriveNova Admin
```

Then run this command from the backend folder:

```powershell
npm run make-admin
```

The script connects to the MongoDB database in `MONGODB_URI`. If the email already belongs to a DriveNova user, it gives that account the admin role and sets the password entered above. Otherwise, it creates a new admin account. I only run this script when I intentionally need to set up or reset admin access.

Do not add the `ADMIN_BOOTSTRAP_*` values to Render. They are only for the one-time local setup script.

## Email setup with Brevo

I use the Brevo transactional email API over HTTPS. I do not use Gmail SMTP or another SMTP connection from the free Render service. Render blocks outbound SMTP ports on free web services, while an email API call uses HTTPS.

1. Create a Brevo account: <https://www.brevo.com/>.
2. Open the transactional email/senders area and add the sender address that should appear on DriveNova emails.
3. Verify the sender and follow Brevo's domain-authentication instructions. A sender on a domain I own is the better option for real customer emails.
4. Create an API key in Brevo.
5. Add these values to my local `.env` and to the Render backend service's Environment settings:

   ```env
   BREVO_API_KEY=your_brevo_api_key
   EMAIL_FROM_NAME=DriveNova
   EMAIL_FROM_ADDRESS=bookings@your-verified-domain.com
   ADMIN_NOTIFY_EMAIL=my-inbox@example.com
   ```

The owner receives a new-booking email and the customer receives a booking-confirmation email as soon as the booking has been saved. Both sends are attempted straight away. If one fails, the booking remains saved and confirmed. Its delivery status is stored in MongoDB, and I can retry the failed email from the admin panel.

The contact form also saves the message first and sends an email notification to `ADMIN_NOTIFY_EMAIL`. Failed contact notifications can be retried from the Contact Messages page.

Brevo's current Free plan lists 300 email sends per day. Each booking uses two email sends, so the daily quota also has to cover contact messages and test emails. Free-plan branding and provider limits apply. Check the current plan before relying on it for a live business.

Useful pages:

- Brevo pricing and limits: <https://www.brevo.com/pricing/> and <https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan>
- Brevo transactional email API: <https://developers.brevo.com/docs/send-a-transactional-email>
- Render's SMTP restriction: <https://render.com/articles/can-i-send-email-over-smtp-from-render>

## Environment variables

| Variable | Used for |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string |
| `JWT_SECRET` | Signs customer and admin API tokens (at least 32 characters) |
| `SESSION_SECRET` | Protects the Passport OAuth session (at least 32 characters) |
| `FRONTEND_URL` | Public website URL used by OAuth callbacks |
| `ADMIN_URL` | Admin website URL allowed by CORS |
| `BACKEND_URL` | Public Render API URL used by Google/GitHub callbacks |
| `ALLOWED_ORIGINS` | Comma-separated list of extra allowed website origins |
| `BREVO_API_KEY` | Sends transactional emails through HTTPS |
| `EMAIL_FROM_NAME` | Sender name shown in emails |
| `EMAIL_FROM_ADDRESS` | Verified sender address in Brevo |
| `ADMIN_NOTIFY_EMAIL` | Inbox that receives owner notifications |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary account name |
| `CLOUDINARY_API_KEY` | Cloudinary public API key |
| `CLOUDINARY_API_SECRET` | Cloudinary secret used to sign uploads |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google sign-in |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Optional GitHub sign-in |
| `NODE_ENV` | Set to `production` on Render |

The full list with placeholders is in `.env.example`. Do not copy the real `.env` file into GitHub. Email/password accounts also receive a one-time email-verification link; verification is optional for using the site and making a booking. Customers can request a password reset from the login window. Reset links expire after 30 minutes, verification links expire after 24 hours, and a successful password reset signs out existing sessions.

## Render settings

The backend stays in its own `drivenova-backend` GitHub repository.

- Service type: Web Service
- Root directory: repository root (leave blank if Render already uses the backend repository root)
- Build command: `npm ci`
- Start command: `npm start`
- Add the environment variables from `.env.example` in the Render dashboard. Do not add the admin bootstrap password there.

Set `FRONTEND_URL` to the exact public website origin, `ADMIN_URL` to the exact Netlify admin origin, and `BACKEND_URL` to the Render API origin. The same origins must be in `ALLOWED_ORIGINS` if you use that variable.

## API routes used by the websites

| Route | What it does |
|---|---|
| `GET /` | API and database health check |
| `GET /api/cars` | Public car list and filters |
| `POST /api/cars` | Add a car (admin only) |
| `PUT /api/cars/:id` | Update a car (admin only) |
| `DELETE /api/cars/:id` | Delete a car (admin only; blocked when it has an active/upcoming booking) |
| `POST /api/cars/upload-signature` | Create a short-lived Cloudinary signature (admin only) |
| `POST /api/auth/register` | Customer registration |
| `POST /api/auth/login` | Customer sign-in |
| `POST /api/auth/admin/login` | Admin-only sign-in |
| `POST /api/auth/verify-email` | Verify an email/password account |
| `POST /api/auth/resend-verification` | Send a fresh verification link to the signed-in user |
| `POST /api/auth/forgot-password` | Request a password reset link |
| `POST /api/auth/reset-password` | Set a new password using a one-time reset token |
| `GET /api/auth/me` | Get the signed-in account |
| `GET /api/auth/google`, `GET /api/auth/github` | Optional OAuth sign-in |
| `POST /api/auth/oauth/exchange` | Exchange a one-time OAuth code for a token |
| `POST /api/bookings` | Create and confirm a booking; sends both emails immediately |
| `GET /api/bookings/mine` | Get the signed-in customer's bookings |
| `GET /api/bookings`, `GET /api/bookings/stats` | Admin booking list and dashboard summary |
| `PATCH /api/bookings/:id/status` | Change booking status (admin only); emails the customer when it changes |
| `POST /api/bookings/:id/retry-status-email` | Retry a failed booking status email (admin only) |
| `POST /api/bookings/:id/retry-email` | Retry owner/customer booking email (admin only) |
| `POST /api/contact` | Save a contact message and notify the owner |
| `GET /api/contact` | List contact messages (admin only) |
| `POST /api/contact/:id/retry-email` | Retry contact notification (admin only) |
| `POST /api/email/test` | Send a test email to an address (admin only) |

## A note about availability

The backend checks for overlapping bookings for the same car and dates. It also serializes booking checks for the same car while this single backend process is running. This protects the normal single-instance setup. If I later run multiple backend instances, I should move this lock to a shared database/Redis mechanism or use a transaction-based reservation system.

## Security and deployment notes

- Admin status is read from MongoDB on each authenticated request, so removing a user's admin role takes effect without waiting for the old token to expire.
- Login, account recovery and contact routes have rate limits. The backend also adds security headers and limits request size. The backend test suite runs through GitHub Actions on pushes and pull requests to `main`.
- Car updates only accept fields the admin is allowed to edit.
- Search input is escaped before it is used in a MongoDB regular expression.
- The Google/GitHub callback sends a short-lived one-time code in the URL fragment, not the long-lived JWT. The fragment is not sent to the web server in normal HTTP requests, and the code is exchanged once for the API token.
- GitHub sign-in looks up a verified email through GitHub's email API, including private email addresses.
- The admin panel now uses signed Cloudinary uploads. Remove or disable the old unsigned `ml_default` upload preset in Cloudinary after the new version is deployed.
- Customer email verification and password reset are included. Verification is optional for booking; reset links are one-time and expire after 30 minutes.
