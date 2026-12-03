const express = require('express');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Car = require('../models/Car');
const authMiddleware = require('../middleware/authMiddleware');
const { adminMiddleware } = require('../middleware/authMiddleware');
const { getRentalDays, calculateBookingTotal, SERVICE_NAMES } = require('../utils/bookingRules');
const { sendBookingEmails, updateBookingStatusEmail } = require('../services/emailService');

const router = express.Router();
const EMAIL_FIELDS = ['owner', 'customer'];
const carBookingQueues = new Map();
 
async function withCarLock(carId, task) {
  const key = String(carId);
  const previous = carBookingQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  carBookingQueues.set(key, current);
  await previous;
  try { return await task(); }
  finally {
    release();
    if (carBookingQueues.get(key) === current) carBookingQueues.delete(key);
  }
}

function validEmail(value) {
  return /^\S+@\S+\.\S+$/.test(String(value || '').trim());
}

function normalizeDate(date) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

// Customers can view their own bookings without seeing anyone else's details.
router.get('/mine', authMiddleware, async (req, res) => {
  try {
    const bookings = await Booking.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(100);
    res.json(bookings);
  } catch (error) {
    console.error('Could not load customer bookings:', error.message);
    res.status(500).json({ error: 'Could not load your bookings right now.' });
  }
});

// Create the booking first, then send both confirmation emails right away.
router.post('/', authMiddleware, async (req, res) => {
  try {
    const {
      name, email, phone, car_id, car_model, pickup_date, dropoff_date,
      pickup_location, dropoff_location, services,
    } = req.body || {};

    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = String(phone || '').trim();
    const cleanPickup = String(pickup_location || '').trim();
    const cleanDropoff = String(dropoff_location || '').trim();

    if (!cleanName || !cleanEmail || !cleanPhone || !pickup_date || !dropoff_date || !cleanPickup || !cleanDropoff || (!car_id && !car_model)) {
      return res.status(400).json({ error: 'Please fill in all the required booking details.' });
    }
    if (cleanName.length > 100 || !validEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid name and email address.' });
    }
    if (!/^[+\d][\d\s().-]{6,24}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Please enter a valid phone number.' });
    }
    if (cleanPickup.length > 100 || cleanDropoff.length > 100) {
      return res.status(400).json({ error: 'Please enter valid pickup and drop-off locations.' });
    }

    let days;
    try {
      days = getRentalDays(String(pickup_date), String(dropoff_date));
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const todayParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const todayValues = Object.fromEntries(todayParts.map((part) => [part.type, part.value]));
    const todayText = `${todayValues.year}-${todayValues.month}-${todayValues.day}`;
    if (String(pickup_date) < todayText) {
      return res.status(400).json({ error: 'Pickup date cannot be in the past.' });
    }

    const selectedServices = Array.isArray(services) ? [...new Set(services.map(String))] : [];
    if (selectedServices.some((service) => !SERVICE_NAMES.includes(service))) {
      return res.status(400).json({ error: 'One or more selected services are not available.' });
    }

    let car = null;
    if (car_id && mongoose.isValidObjectId(car_id)) car = await Car.findById(car_id);
    if (!car && car_model) car = await Car.findOne({ name: String(car_model).trim() });
    if (!car) return res.status(404).json({ error: 'This car is no longer available. Please refresh the fleet and choose another car.' });

    const pickup = normalizeDate(String(pickup_date));
    const dropoff = normalizeDate(String(dropoff_date));
    // The amount shown in the browser is only a preview. The server calculates the final amount.
    const totalAmount = calculateBookingTotal(car.pricePerDay, days, selectedServices);
    let booking;
    try {
      booking = await withCarLock(car._id, async () => {
        const overlappingBooking = await Booking.findOne({
          $and: [
            { $or: [{ car: car._id }, { car: null, car_model: car.name }] },
            { status: { $nin: ['cancelled', 'completed'] } },
            { pickup_date: { $lt: dropoff } },
            { dropoff_date: { $gt: pickup } },
          ],
        }).select('_id');

        if (overlappingBooking) {
          const conflict = new Error('This car is already booked for some or all of those dates. Please choose different dates.');
          conflict.statusCode = 409;
          throw conflict;
        }

        return Booking.create({
          user: req.user.id,
          car: car._id,
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          car_model: car.name,
          pickup_date: pickup,
          dropoff_date: dropoff,
          pickup_location: cleanPickup,
          dropoff_location: cleanDropoff,
          services: selectedServices,
          total_amount: totalAmount,
          status: 'confirmed',
          emailNotifications: {
            owner: { status: 'pending', attempts: 0 },
            customer: { status: 'pending', attempts: 0 },
          },
        });
      });
    } catch (error) {
      if (error.statusCode === 409) return res.status(409).json({ error: error.message });
      throw error;
    }

    const emails = await sendBookingEmails(booking, EMAIL_FIELDS);
    return res.status(201).json({
      message: 'Your booking is confirmed.',
      booking: {
        _id: booking._id,
        car_model: booking.car_model,
        pickup_date: booking.pickup_date,
        dropoff_date: booking.dropoff_date,
        total_amount: booking.total_amount,
        status: booking.status,
      },
      emails,
    });
  } catch (error) {
    console.error('Could not create booking:', error.message);
    return res.status(500).json({ error: 'We could not save your booking. Please try again.' });
  }
});

// Admin booking summary for the dashboard.
router.get('/stats', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const [total, confirmed, cancelled, completed, recent] = await Promise.all([
      Booking.countDocuments(),
      Booking.countDocuments({ $or: [{ status: 'confirmed' }, { status: { $exists: false } }] }),
      Booking.countDocuments({ status: 'cancelled' }),
      Booking.countDocuments({ status: 'completed' }),
      Booking.find().sort({ createdAt: -1 }).limit(6).lean(),
    ]);
    res.json({ total, confirmed, cancelled, completed, recent });
  } catch (error) {
    console.error('Could not load booking stats:', error.message);
    res.status(500).json({ error: 'Could not load dashboard information.' });
  }
});

// All bookings are only visible to an administrator.
router.get('/', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const bookings = await Booking.find().sort({ createdAt: -1 }).limit(500).lean();
    res.json(bookings);
  } catch (error) {
    console.error('Could not fetch bookings:', error.message);
    res.status(500).json({ error: 'Could not load bookings.' });
  }
});

router.patch('/:id/status', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid booking ID.' });
    const allowedStatuses = ['confirmed', 'cancelled', 'completed'];
    const status = String(req.body.status || '').toLowerCase();
    if (!allowedStatuses.includes(status)) return res.status(400).json({ error: 'Choose a valid booking status.' });
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    const previousStatus = booking.status || 'confirmed';

    if (status === 'confirmed' && previousStatus !== 'confirmed') {
      try {
        await withCarLock(booking.car || booking.car_model, async () => {
          const overlap = await Booking.findOne({
            $and: [
              { _id: { $ne: booking._id } },
              { $or: [{ car: booking.car || null }, { car: null, car_model: booking.car_model }] },
              { status: { $nin: ['cancelled', 'completed'] } },
              { pickup_date: { $lt: booking.dropoff_date } },
              { dropoff_date: { $gt: booking.pickup_date } },
            ],
          }).select('_id');
          if (overlap) {
            const conflict = new Error('This car has another active booking for those dates. The booking cannot be confirmed again.');
            conflict.statusCode = 409;
            throw conflict;
          }
          booking.status = status;
          await booking.save();
        });
      } catch (error) {
        if (error.statusCode === 409) return res.status(409).json({ error: error.message });
        throw error;
      }
    } else {
      booking.status = status;
      await booking.save();
    }

    let statusEmail = null;
    if (previousStatus !== status) statusEmail = await updateBookingStatusEmail(booking, status);
    res.json({
      message: statusEmail?.status === 'failed'
        ? 'Booking status updated, but the customer email could not be sent.'
        : 'Booking status updated.',
      booking,
      statusEmail,
    });
  } catch (error) {
    console.error('Could not update booking:', error.message);
    res.status(500).json({ error: 'Could not update this booking.' });
  }
});

router.post('/:id/retry-status-email', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid booking ID.' });
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    const status = booking.statusNotification?.bookingStatus;
    if (!['confirmed', 'cancelled', 'completed'].includes(status) || booking.statusNotification?.status !== 'failed') {
      return res.status(400).json({ error: 'There is no failed status email to retry.' });
    }
    const result = await updateBookingStatusEmail(booking, status);
    const failed = result.status !== 'sent';
    res.status(failed ? 502 : 200).json({
      message: failed ? 'The customer status email could not be sent.' : 'Customer status email sent.',
      statusEmail: result,
    });
  } catch (error) {
    console.error('Could not retry booking status email:', error.message);
    res.status(500).json({ error: 'Could not retry the status email right now.' });
  }
});

router.post('/:id/retry-email', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid booking ID.' });
    const recipient = req.body.recipient || 'both';
    const requestedRecipients = recipient === 'both' ? EMAIL_FIELDS : [recipient];
    if (requestedRecipients.some((item) => !EMAIL_FIELDS.includes(item))) return res.status(400).json({ error: 'Choose owner, customer or both.' });
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    const recipients = requestedRecipients.filter((item) => booking.emailNotifications?.[item]?.status === 'failed');
    if (!recipients.length) return res.status(400).json({ error: 'There are no failed booking emails to retry.' });
    const emails = await sendBookingEmails(booking, recipients);
    const failed = Object.values(emails).some((item) => item.status !== 'sent');
    res.status(failed ? 502 : 200).json({ message: failed ? 'One or more emails could not be sent.' : 'Email sent successfully.', emails });
  } catch (error) {
    console.error('Could not retry booking email:', error.message);
    res.status(500).json({ error: 'Could not retry the email right now.' });
  }
});

module.exports = router;
