const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');

const savedCars = [];
const updatedValues = [];
const carId = '507f1f77bcf86cd799439011';
const currentCar = { _id: carId, name: 'Old name', imagePublicId: null };

class MockCar {
  static async create(data) {
    const car = { _id: carId, ...data };
    savedCars.push(car);
    return car;
  } 
 
  static async findById(id) {
    return String(id) === carId ? currentCar : null;
  }

  static async findByIdAndUpdate(id, update) {
    updatedValues.push(update.$set);
    return { _id: carId, ...currentCar, ...update.$set };
  }
}

function replaceModule(modulePath, exportsValue) {
  const resolved = require.resolve(modulePath);
  const original = require.cache[resolved];
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
  return () => {
    if (original) require.cache[resolved] = original;
    else delete require.cache[resolved];
  };
}

const restoreCar = replaceModule('../models/Car', MockCar);
const restoreBooking = replaceModule('../models/Booking', { exists: async () => false });
const restoreCloudinary = replaceModule('../config/cloudinary', {
  utils: { api_sign_request: () => 'test-signature' },
  uploader: { destroy: async () => ({ result: 'ok' }) },
});
const restoreAuth = replaceModule('../middleware/authMiddleware', Object.assign(
  (req, res, next) => { req.user = { id: '507f1f77bcf86cd799439012', role: 'admin' }; next(); },
  { adminMiddleware: (req, res, next) => next() },
));

const carsRouter = require('../routes/cars');
const app = express();
app.use(express.json());
app.use('/api/cars', carsRouter);
const server = http.createServer(app);
let baseUrl;
const listening = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
});

after(async () => {
  await listening;
  await new Promise((resolve) => server.close(resolve));
  restoreCar();
  restoreBooking();
  restoreCloudinary();
  restoreAuth();
  delete require.cache[require.resolve('../routes/cars')];
});

test('saves the car specifications selected in the admin panel', async () => {
  await listening;
  savedCars.length = 0;
  const response = await fetch(`${baseUrl}/api/cars`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'DriveNova Electric',
      brand: 'DriveNova',
      plate: 'DL 01 AB 1234',
      pricePerDay: 4500,
      features: ['Air conditioning'],
      category: 'electric',
      imageUrl: 'https://images.example.com/car.jpg',
      specs: { fuel: 'electric', transmission: 'Automatic', seats: 4 },
      role: 'admin',
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.deepEqual(body.specs, { fuel: 'electric', transmission: 'Automatic', seats: 4 });
  assert.equal(Object.hasOwn(body, 'role'), false);
});

test('only updates fields that are part of the car form', async () => {
  await listening;
  updatedValues.length = 0;
  const response = await fetch(`${baseUrl}/api/cars/${carId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Updated name', role: 'admin', password: 'not-allowed' }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(updatedValues[0], { name: 'Updated name' });
});
