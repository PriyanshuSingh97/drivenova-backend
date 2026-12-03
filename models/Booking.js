const mongoose = require('mongoose');

const emailAttemptSchema = new mongoose.Schema({
  status: { type: String, enum: ['pending', 'sent', 'failed'], default: 'pending' },
  sentAt: { type: Date, default: null },
  messageId: { type: String, default: '' },
  lastError: { type: String, default: '' },
  attempts: { type: Number, default: 0 },
}, { _id: false });
 
const bookingSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  car: { type: mongoose.Schema.Types.ObjectId, ref: 'Car', default: null, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, required: true, trim: true, maxlength: 25 },
  car_model: { type: String, required: true, trim: true, maxlength: 100 },
  pickup_date: { type: Date, required: true, index: true },
  dropoff_date: { type: Date, required: true },
  pickup_location: { type: String, required: true, trim: true, maxlength: 100 },
  dropoff_location: { type: String, required: true, trim: true, maxlength: 100 },
  services: { type: [String], default: [] },
  total_amount: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['confirmed', 'cancelled', 'completed'], default: 'confirmed', index: true },
  emailNotifications: {
    owner: { type: emailAttemptSchema, default: () => ({}) },
    customer: { type: emailAttemptSchema, default: () => ({}) },
  },
  statusNotification: {
    status: { type: String, enum: ['none', 'pending', 'sent', 'failed'], default: 'none' },
    bookingStatus: { type: String, enum: ['confirmed', 'cancelled', 'completed'], default: null },
    sentAt: { type: Date, default: null },
    messageId: { type: String, default: '' },
    lastError: { type: String, default: '' },
    attempts: { type: Number, default: 0 },
  },
}, { timestamps: true });

bookingSchema.index({ car: 1, pickup_date: 1, dropoff_date: 1, status: 1 });
bookingSchema.index({ createdAt: -1 });

module.exports = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
