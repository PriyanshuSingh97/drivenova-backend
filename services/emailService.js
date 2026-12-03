const EMAIL_API_URL = 'https://api.brevo.com/v3/smtp/email';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function emailConfig() {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.EMAIL_FROM_ADDRESS;
  const senderName = process.env.EMAIL_FROM_NAME || 'DriveNova';
  if (!apiKey || !senderEmail) {
    throw new Error('Email is not configured. Add BREVO_API_KEY and EMAIL_FROM_ADDRESS to the backend environment.');
  }
  if (!/^\S+@\S+\.\S+$/.test(senderEmail)) {
    throw new Error('The email sender address is not valid.');
  }
  return { apiKey, sender: { name: senderName, email: senderEmail } };
}

function adminEmailAddress() {
  const email = String(process.env.ADMIN_NOTIFY_EMAIL || '').trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    throw new Error('ADMIN_NOTIFY_EMAIL is missing or is not a valid email address.');
  }
  return email;
}

async function sendEmail({ to, toName, subject, html, text, replyTo }) {
  const config = emailConfig();
  const response = await fetch(EMAIL_API_URL, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': config.apiKey,
    },
    body: JSON.stringify({
      sender: config.sender,
      to: [{ email: to, name: toName || to }],
      subject,
      htmlContent: html,
      textContent: text,
      ...(replyTo && /^\S+@\S+\.\S+$/.test(String(replyTo.email || ''))
        ? { replyTo: { email: replyTo.email, ...(replyTo.name ? { name: replyTo.name } : {}) } }
        : {}),
    }),
    signal: AbortSignal.timeout(15000),
  });

  const responseBody = await response.json().catch(() => ({}));
  if (!response.ok) {
    const providerMessage = responseBody.message || responseBody.code || `Email provider returned ${response.status}`;
    throw new Error(providerMessage);
  }
  return { messageId: responseBody.messageId || '' };
}

function formatDate(value) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(value));
}

function money(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN')}`;
}

function bookingDetails(booking) {
  return {
    id: String(booking._id),
    name: booking.name,
    email: booking.email,
    phone: booking.phone,
    car: booking.car_model,
    pickupDate: formatDate(booking.pickup_date),
    dropoffDate: formatDate(booking.dropoff_date),
    pickupLocation: booking.pickup_location,
    dropoffLocation: booking.dropoff_location,
    services: Array.isArray(booking.services) && booking.services.length ? booking.services.join(', ') : 'None',
    total: money(booking.total_amount),
    status: booking.status || 'confirmed',
  };
}

function bookingEmailHtml(details, audience) {
  const isCustomer = audience === 'customer';
  const intro = isCustomer
    ? 'Your car booking has been confirmed. Here are the details for your trip.'
    : 'A new booking has been placed on the DriveNova website.';
  const greeting = isCustomer ? `Hi ${escapeHtml(details.name)},` : 'Hello, a new booking has come in.';
  const rows = [
    ['Booking ID', details.id], ['Customer', details.name], ['Email', details.email], ['Phone', details.phone],
    ['Car', details.car], ['Pickup', `${details.pickupDate} · ${details.pickupLocation}`],
    ['Drop-off', `${details.dropoffDate} · ${details.dropoffLocation}`], ['Additional services', details.services],
    ['Total amount', details.total], ['Status', details.status.toUpperCase()],
  ];
  const table = rows.map(([label, value]) => `<tr><td style="padding:10px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">${escapeHtml(label)}</td><td style="padding:10px 12px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(value)}</td></tr>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#0f172a;"><div style="max-width:640px;margin:32px auto;background:#fff;border-radius:16px;overflow:hidden;"><div style="padding:26px 30px;background:#111827;color:#fff;"><div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#93c5fd;">DriveNova</div><h1 style="margin:10px 0 0;font-size:25px;">${isCustomer ? 'Your booking is confirmed' : 'New booking received'}</h1></div><div style="padding:28px 30px;"><p style="font-size:15px;line-height:1.6;">${greeting}</p><p style="font-size:14px;line-height:1.6;color:#475569;">${intro}</p><table style="width:100%;border-collapse:collapse;margin-top:22px;">${table}</table><p style="font-size:13px;color:#64748b;line-height:1.6;margin-top:24px;">${isCustomer ? 'Thank you for choosing DriveNova. Keep this email for your booking reference.' : 'Please use the admin panel to review and manage this booking.'}</p></div><div style="padding:18px 30px;background:#f8fafc;color:#64748b;font-size:12px;">DriveNova · Premium car rental</div></div></body></html>`;
}

function bookingEmailText(details, audience) {
  return [
    audience === 'customer' ? `Hi ${details.name}, your DriveNova booking is confirmed.` : 'A new booking has been placed on DriveNova.',
    `Booking ID: ${details.id}`, `Customer: ${details.name}`, `Email: ${details.email}`, `Phone: ${details.phone}`,
    `Car: ${details.car}`, `Pickup: ${details.pickupDate} - ${details.pickupLocation}`,
    `Drop-off: ${details.dropoffDate} - ${details.dropoffLocation}`, `Services: ${details.services}`,
    `Total: ${details.total}`, `Status: ${details.status}`,
  ].join('\n');
}

async function sendBookingEmail(booking, audience) {
  const details = bookingDetails(booking);
  const isCustomer = audience === 'customer';
  return sendEmail({
    to: isCustomer ? details.email : adminEmailAddress(),
    toName: isCustomer ? details.name : 'DriveNova Admin',
    replyTo: isCustomer ? undefined : { email: details.email, name: details.name },
    subject: isCustomer ? `DriveNova booking confirmed · ${details.id}` : `New DriveNova booking · ${details.id}`,
    html: bookingEmailHtml(details, audience),
    text: bookingEmailText(details, audience),
  });
}

async function sendBookingEmails(booking, recipients = ['owner', 'customer']) {
  if (!booking.emailNotifications) booking.emailNotifications = {};
  if (!booking.emailNotifications.owner) booking.emailNotifications.owner = { status: 'pending', attempts: 0 };
  if (!booking.emailNotifications.customer) booking.emailNotifications.customer = { status: 'pending', attempts: 0 };
  const attempts = recipients.map(async (audience) => {
    const field = audience === 'owner' ? 'owner' : 'customer';
    const previous = booking.emailNotifications[field] || {};
    const attempt = {
      status: 'pending',
      sentAt: previous.sentAt || null,
      messageId: previous.messageId || '',
      lastError: '',
      attempts: Number(previous.attempts || 0) + 1,
    };

    try {
      const result = await sendBookingEmail(booking, audience);
      attempt.status = 'sent';
      attempt.sentAt = new Date();
      attempt.messageId = result.messageId;
    } catch (error) {
      attempt.status = 'failed';
      attempt.lastError = String(error.message || 'Email could not be sent').slice(0, 500);
      console.error(`DriveNova ${audience} email failed for booking ${booking._id}:`, attempt.lastError);
    }

    booking.emailNotifications[field] = attempt;
    return { audience, status: attempt.status, error: attempt.lastError || undefined };
  });

  const settled = await Promise.all(attempts);
  try {
    await booking.save();
  } catch (saveError) {
    // The booking itself was already saved. A temporary status-write error must not undo it.
    console.error(`Could not save email delivery status for booking ${booking._id}:`, saveError.message);
  }
  return Object.fromEntries(settled.map(({ audience, ...result }) => [audience, result]));
}

async function sendBookingStatusEmail(booking, status) {
  const details = bookingDetails(booking);
  const statusText = status === 'cancelled' ? 'cancelled' : status === 'completed' ? 'completed' : 'confirmed again';
  const heading = status === 'cancelled'
    ? 'Your booking has been cancelled'
    : status === 'completed'
      ? 'Your rental is marked as completed'
      : 'Your booking has been confirmed again';
  const intro = status === 'cancelled'
    ? 'The status of your DriveNova booking has been updated to cancelled. Please contact our team if you have any questions.'
    : status === 'completed'
      ? 'Your DriveNova rental has been marked as completed. Thank you for choosing us.'
      : 'Your previously cancelled DriveNova booking has been confirmed again. The updated booking details are below.';
  const rows = [
    ['Booking ID', details.id], ['Car', details.car],
    ['Pickup', `${details.pickupDate} · ${details.pickupLocation}`],
    ['Drop-off', `${details.dropoffDate} · ${details.dropoffLocation}`],
    ['Total amount', details.total], ['New status', statusText.toUpperCase()],
  ];
  const table = rows.map(([label, value]) => `<tr><td style="padding:10px 12px;color:#64748b;border-bottom:1px solid #e2e8f0;">${escapeHtml(label)}</td><td style="padding:10px 12px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(value)}</td></tr>`).join('');
  return sendEmail({
    to: details.email,
    toName: details.name,
    subject: `DriveNova booking ${statusText} · ${details.id}`,
    html: `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#0f172a;"><div style="max-width:640px;margin:32px auto;background:#fff;border-radius:16px;overflow:hidden;"><div style="padding:26px 30px;background:#111827;color:#fff;"><div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#93c5fd;">DriveNova</div><h1 style="margin:10px 0 0;font-size:25px;">${heading}</h1></div><div style="padding:28px 30px;"><p>Hi ${escapeHtml(details.name)},</p><p style="font-size:14px;line-height:1.6;color:#475569;">${intro}</p><table style="width:100%;border-collapse:collapse;margin-top:22px;">${table}</table><p style="font-size:13px;color:#64748b;line-height:1.6;margin-top:24px;">DriveNova · Premium car rental</p></div></div></body></html>`,
    text: `Hi ${details.name},\n\n${intro}\n\nBooking ID: ${details.id}\nCar: ${details.car}\nPickup: ${details.pickupDate} - ${details.pickupLocation}\nDrop-off: ${details.dropoffDate} - ${details.dropoffLocation}\nTotal: ${details.total}\nNew status: ${statusText}`,
  });
}

async function updateBookingStatusEmail(booking, status) {
  const previous = booking.statusNotification || {};
  const attempt = {
    status: 'pending',
    bookingStatus: status,
    sentAt: null,
    messageId: '',
    lastError: '',
    attempts: Number(previous.attempts || 0) + 1,
  };
  try {
    const result = await sendBookingStatusEmail(booking, status);
    attempt.status = 'sent';
    attempt.sentAt = new Date();
    attempt.messageId = result.messageId;
  } catch (error) {
    attempt.status = 'failed';
    attempt.lastError = String(error.message || 'Email could not be sent').slice(0, 500);
    console.error(`DriveNova status email failed for booking ${booking._id}:`, attempt.lastError);
  }
  booking.statusNotification = attempt;
  try {
    await booking.save();
  } catch (saveError) {
    console.error(`Could not save status email delivery result for booking ${booking._id}:`, saveError.message);
  }
  return { status: attempt.status, error: attempt.lastError || undefined };
}

async function sendContactEmail(contact) {
  emailConfig();
  const safeName = escapeHtml(contact.name);
  const safeEmail = escapeHtml(contact.email);
  const safePhone = escapeHtml(contact.phone);
  const safeMessage = escapeHtml(contact.message).replace(/\r?\n/g, '<br>');
  const result = await sendEmail({
    to: adminEmailAddress(),
    toName: 'DriveNova Admin',
    replyTo: { email: contact.email, name: contact.name },
    subject: `New website message from ${contact.name}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:20px auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2>New DriveNova contact message</h2><p><strong>Name:</strong> ${safeName}</p><p><strong>Email:</strong> ${safeEmail}</p><p><strong>Phone:</strong> ${safePhone}</p><p><strong>Message:</strong><br>${safeMessage}</p></div>`,
    text: `New DriveNova contact message\nName: ${contact.name}\nEmail: ${contact.email}\nPhone: ${contact.phone}\nMessage: ${contact.message}`,
  });
  return result;
}


function frontendLink(parameter, token) {
  const base = String(process.env.FRONTEND_URL || 'http://localhost:5500').replace(/\/$/, '');
  const url = new URL(base);
  url.searchParams.set(parameter, token);
  return url.toString();
}

async function sendVerificationEmail(user, token) {
  const link = frontendLink('verify_email', token);
  const safeName = escapeHtml(user.username || 'there');
  return sendEmail({
    to: user.email,
    toName: user.username,
    subject: 'Verify your DriveNova email address',
    html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:24px auto;padding:28px;border:1px solid #e2e8f0;border-radius:14px;color:#0f172a;"><p style="letter-spacing:2px;color:#2563eb;font-size:12px;font-weight:bold;">DRIVENOVA</p><h2>Verify your email address</h2><p>Hi ${safeName},</p><p>Please verify your email address so we can keep your DriveNova account details up to date.</p><p style="margin:28px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;">Verify email</a></p><p style="font-size:13px;color:#64748b;">This link expires in 24 hours. You can still use your account and make bookings if you have not verified your email yet.</p></div>`,
    text: `Hi ${user.username},\n\nVerify your DriveNova email address using this link (valid for 24 hours):\n${link}\n\nYou can still use your account and make bookings before verification.`,
  });
}

async function sendPasswordResetEmail(user, token) {
  const link = frontendLink('reset_token', token);
  const safeName = escapeHtml(user.username || 'there');
  return sendEmail({
    to: user.email,
    toName: user.username,
    subject: 'Reset your DriveNova password',
    html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:24px auto;padding:28px;border:1px solid #e2e8f0;border-radius:14px;color:#0f172a;"><p style="letter-spacing:2px;color:#2563eb;font-size:12px;font-weight:bold;">DRIVENOVA</p><h2>Reset your password</h2><p>Hi ${safeName},</p><p>We received a request to reset your DriveNova password. Use the button below to choose a new password.</p><p style="margin:28px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;">Reset password</a></p><p style="font-size:13px;color:#64748b;">This link expires in 30 minutes. If you did not ask to reset your password, you can ignore this email.</p></div>`,
    text: `Hi ${user.username},\n\nReset your DriveNova password using this link (valid for 30 minutes):\n${link}\n\nIf you did not request this, ignore this email.`,
  });
}

async function sendTestEmail(to) {
  if (!/^\S+@\S+\.\S+$/.test(String(to || ''))) throw new Error('Enter a valid test email address.');
  return sendEmail({
    to,
    toName: 'DriveNova Email Test',
    subject: 'DriveNova email setup test',
    html: '<div style="font-family:Arial,sans-serif;padding:24px;"><h2>DriveNova email is working</h2><p>This is a test message from your DriveNova backend.</p></div>',
    text: 'DriveNova email is working. This is a test message from your DriveNova backend.',
  });
}
 
module.exports = { escapeHtml, sendEmail, sendBookingEmails, sendBookingStatusEmail, updateBookingStatusEmail, sendContactEmail, sendVerificationEmail, sendPasswordResetEmail, sendTestEmail };
