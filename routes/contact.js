const express = require('express');
const mongoose = require('mongoose');
const Contact = require('../models/Contact');
const authMiddleware = require('../middleware/authMiddleware');
const { adminMiddleware } = require('../middleware/authMiddleware');
const rateLimiter = require('../middleware/rateLimiter');
const { sendContactEmail } = require('../services/emailService');

const router = express.Router();
const contactRateLimit = rateLimiter({ windowMs: 15 * 60 * 1000, max: 6, message: 'Too many messages from this connection. Please try again later.' });
 
router.post('/', contactRateLimit, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = String(req.body.phone || '').trim();
    const message = String(req.body.message || '').trim();
    if (!name || !email || !phone || !message) return res.status(400).json({ error: 'Please fill in all the fields.' });
    if (name.length > 100 || message.length > 3000 || !/^\S+@\S+\.\S+$/.test(email) || !/^[+\d][\d\s().-]{6,24}$/.test(phone)) {
      return res.status(400).json({ error: 'Please check your name, email, phone number and message.' });
    }

    const contact = await Contact.create({
      name, email, phone, message,
      emailNotification: { status: 'pending', attempts: 0 },
    });

    try {
      const result = await sendContactEmail(contact);
      contact.emailNotification.status = 'sent';
      contact.emailNotification.sentAt = new Date();
      contact.emailNotification.messageId = result.messageId;
      contact.emailNotification.attempts = 1;
    } catch (emailError) {
      contact.emailNotification.status = 'failed';
      contact.emailNotification.lastError = String(emailError.message || 'Email could not be sent').slice(0, 500);
      contact.emailNotification.attempts = 1;
      console.error('Contact notification email failed:', contact.emailNotification.lastError);
    }
    try {
      await contact.save();
    } catch (saveError) {
      console.error('Contact message was saved, but its email status could not be updated:', saveError.message);
    }

    res.status(201).json({
      message: 'Your message has been saved.',
      emailStatus: contact.emailNotification.status,
    });
  } catch (error) {
    console.error('Could not save contact message:', error.message);
    res.status(500).json({ error: 'Could not send your message. Please try again.' });
  }
});


router.post('/:id/retry-email', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid message ID.' });
    const contact = await Contact.findById(req.params.id);
    if (!contact) return res.status(404).json({ error: 'Contact message not found.' });

    const notification = contact.emailNotification || { attempts: 0 };
    if (notification.status !== 'failed') return res.status(400).json({ error: 'There is no failed contact notification to retry.' });
    notification.attempts = Number(notification.attempts || 0) + 1;
    try {
      const result = await sendContactEmail(contact);
      notification.status = 'sent';
      notification.sentAt = new Date();
      notification.messageId = result.messageId;
      notification.lastError = '';
    } catch (emailError) {
      notification.status = 'failed';
      notification.lastError = String(emailError.message || 'Email could not be sent').slice(0, 500);
    }
    contact.emailNotification = notification;
    try { await contact.save(); }
    catch (saveError) { console.error('Contact email status could not be saved:', saveError.message); }

    const failed = contact.emailNotification.status !== 'sent';
    res.status(failed ? 502 : 200).json({
      message: failed ? 'The email could not be sent. Check your email settings and try again.' : 'Contact notification email sent.',
      emailStatus: contact.emailNotification.status,
    });
  } catch (error) {
    console.error('Could not retry contact email:', error.message);
    res.status(500).json({ error: 'Could not retry this email right now.' });
  }
});

router.get('/', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const messages = await Contact.find().sort({ createdAt: -1 }).limit(200).lean();
    res.json(messages);
  } catch (error) {
    console.error('Could not load contact messages:', error.message);
    res.status(500).json({ error: 'Could not load contact messages.' });
  }
});

module.exports = router;
