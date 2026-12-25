const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Car = require('../models/Car');
const Booking = require('../models/Booking');
const authMiddleware = require('../middleware/authMiddleware');
const { adminMiddleware } = require('../middleware/authMiddleware');
const cloudinary = require('../config/cloudinary');
const { escapeRegex } = require('../utils/bookingRules');

const editableFields = ['name', 'brand', 'plate', 'pricePerDay', 'features', 'category', 'imageUrl', 'imagePublicId', 'specs'];

function cleanCarData(body, { partial = false } = {}) {
  const data = {};
  for (const field of editableFields) {
    if (Object.prototype.hasOwnProperty.call(body, field)) data[field] = body[field];
  }

  if (!partial || data.name !== undefined) data.name = String(data.name || '').trim();
  if (!partial || data.brand !== undefined) data.brand = String(data.brand || '').trim();
  if (!partial || data.plate !== undefined) data.plate = String(data.plate || '').trim().toUpperCase();
  if (data.pricePerDay !== undefined || !partial) data.pricePerDay = Number(data.pricePerDay);
  if (data.features !== undefined || !partial) {
    if (typeof data.features === 'string') data.features = data.features.split(',').map((item) => item.trim()).filter(Boolean);
    if (!Array.isArray(data.features)) throw new Error('Features must be provided as a list.');
    data.features = data.features.map((item) => String(item).trim()).filter(Boolean).slice(0, 30);
  }
  if (!partial || data.category !== undefined) data.category = String(data.category || '').toLowerCase().trim();
  if (!partial || data.imageUrl !== undefined) data.imageUrl = String(data.imageUrl || '').trim();
  if (data.imagePublicId !== undefined) data.imagePublicId = String(data.imagePublicId || '').trim() || null;
  if (data.specs !== undefined || !partial) {
    const specs = data.specs || {};
    data.specs = {
      fuel: String(specs.fuel || 'petrol').toLowerCase(),
      transmission: String(specs.transmission || 'Manual'),
      seats: Number(specs.seats || 5),
    };
  }

  if (data.pricePerDay !== undefined && (!Number.isFinite(data.pricePerDay) || data.pricePerDay <= 0)) throw new Error('Price per day must be greater than zero.');
  if (data.imageUrl !== undefined && !/^https?:\/\/.+/i.test(data.imageUrl)) throw new Error('Please provide a valid image URL.');
  return data;
}

// Public car list. Search text is escaped so users cannot send raw regular expressions to MongoDB.
router.get('/', async (req, res) => {
  try {
    const filter = {};
    const category = String(req.query.category || '').trim().toLowerCase();
    const name = String(req.query.name || '').trim().slice(0, 80);
    const minPrice = req.query.minPrice === undefined || req.query.minPrice === '' ? null : Number(req.query.minPrice);
    const maxPrice = req.query.maxPrice === undefined || req.query.maxPrice === '' ? null : Number(req.query.maxPrice);

    if (category) {
      const allowedCategories = ['sedan', 'suv', 'luxury', 'electric', 'truck', 'other'];
      if (!allowedCategories.includes(category)) return res.status(400).json({ error: 'Choose a valid car category.' });
      filter.category = category;
    }
    if (name) filter.name = { $regex: escapeRegex(name), $options: 'i' };
    if (minPrice !== null || maxPrice !== null) {
      filter.pricePerDay = {};
      if (minPrice !== null && Number.isFinite(minPrice)) filter.pricePerDay.$gte = minPrice;
      if (maxPrice !== null && Number.isFinite(maxPrice)) filter.pricePerDay.$lte = maxPrice;
      if (!Object.keys(filter.pricePerDay).length) delete filter.pricePerDay;
    }

    const cars = await Car.find(filter).sort({ createdAt: -1 }).limit(300).lean();
    res.json(cars);
  } catch (error) {
    console.error('Could not fetch cars:', error.message);
    res.status(500).json({ error: 'Could not load cars right now.' });
  }
});

// Create a short-lived signature so images can be uploaded directly to Cloudinary without exposing its secret.
router.post('/upload-signature', authMiddleware, adminMiddleware, (req, res) => {
  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = 'drivenova/cars';
    const signature = cloudinary.utils.api_sign_request({ folder, timestamp }, process.env.CLOUDINARY_API_SECRET);
    res.json({
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
      timestamp,
      folder,
      signature,
    });
  } catch (error) {
    console.error('Could not create image upload signature:', error.message);
    res.status(500).json({ error: 'Could not prepare the image upload.' });
  }
});

router.post('/', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const data = cleanCarData(req.body);
    if (!data.name || !data.brand || !data.plate || !data.pricePerDay || !data.category || !data.imageUrl) {
      return res.status(400).json({ error: 'Please complete all required car details.' });
    }
    const savedCar = await Car.create(data);
    res.status(201).json(savedCar);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'A car with this license plate already exists.' });
    if (error.name === 'ValidationError' || !error.code) return res.status(400).json({ error: error.message || 'Car details are not valid.' });
    console.error('Could not add car:', error.message);
    res.status(500).json({ error: 'Could not add this car.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid car ID.' });
    const car = await Car.findById(req.params.id);
    if (!car) return res.status(404).json({ error: 'Car not found.' });
    res.json(car);
  } catch (error) {
    console.error('Could not fetch car:', error.message);
    res.status(500).json({ error: 'Could not load this car.' });
  }
});

router.put('/:id', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid car ID.' });
    const data = cleanCarData(req.body, { partial: true });
    if (!Object.keys(data).length) return res.status(400).json({ error: 'There are no car details to update.' });

    const currentCar = await Car.findById(req.params.id);
    if (!currentCar) return res.status(404).json({ error: 'Car not found.' });
    const oldImagePublicId = currentCar.imagePublicId;
    const updatedCar = await Car.findByIdAndUpdate(req.params.id, { $set: data }, { new: true, runValidators: true });
    if (oldImagePublicId && data.imagePublicId !== undefined && data.imagePublicId !== oldImagePublicId) {
      try { await cloudinary.uploader.destroy(oldImagePublicId); }
      catch (imageError) { console.error('Old Cloudinary image could not be removed:', imageError.message); }
    }
    res.json(updatedCar);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'Another car already uses this license plate.' });
    if (error.name === 'ValidationError' || !error.code) return res.status(400).json({ error: error.message || 'Car details are not valid.' });
    console.error('Could not update car:', error.message);
    res.status(500).json({ error: 'Could not update this car.' });
  }
});

router.delete('/:id', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid car ID.' });
    const car = await Car.findById(req.params.id);
    if (!car) return res.status(404).json({ error: 'Car not found.' });

    const hasFutureBookings = await Booking.exists({
      $and: [
        { $or: [{ car: car._id }, { car: null, car_model: car.name }] },
        { status: { $nin: ['cancelled', 'completed'] } },
        { dropoff_date: { $gt: new Date() } },
      ],
    });
    if (hasFutureBookings) return res.status(409).json({ error: 'This car has an active or upcoming booking. Cancel or complete the booking before deleting the car.' });

    await Car.findByIdAndDelete(req.params.id);
    if (car.imagePublicId) {
      try { await cloudinary.uploader.destroy(car.imagePublicId); }
      catch (imageError) { console.error('Cloudinary image cleanup failed:', imageError.message); }
    }
    res.json({ message: 'Car deleted successfully.' });
  } catch (error) {
    console.error('Could not delete car:', error.message);
    res.status(500).json({ error: 'Could not delete this car.' });
  }
});

module.exports = router;
