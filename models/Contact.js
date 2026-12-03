const mongoose = require('mongoose');

const contactSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, required: true, trim: true, maxlength: 25 },
  message: { type: String, required: true, trim: true, maxlength: 3000 },
  emailNotification: {
    status: { type: String, enum: ['pending', 'sent', 'failed'], default: 'pending' },
    sentAt: { type: Date, default: null },
    messageId: { type: String, default: '' },
    lastError: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
  }, 
}, { timestamps: true });

contactSchema.index({ createdAt: -1 });
module.exports = mongoose.models.Contact || mongoose.model('Contact', contactSchema); 
