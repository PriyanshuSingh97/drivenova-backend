const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { adminMiddleware } = require('../middleware/authMiddleware');
const { sendTestEmail } = require('../services/emailService');

const router = express.Router();
router.post('/test', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const to = String(req.body.to || '').trim().toLowerCase();
    const result = await sendTestEmail(to);
    res.json({ message: 'Test email sent. Check your inbox and spam folder.', messageId: result.messageId });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Test email could not be sent.' });
  } 
});
module.exports = router; 
