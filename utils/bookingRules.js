const SERVICE_PRICES = Object.freeze({
  'Professional Driver': 1500,
  'GPS Navigation': 500,
  'Extended Insurance': 500,
});

const SERVICE_NAMES = Object.keys(SERVICE_PRICES);

function parseDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('Please select valid pickup and drop-off dates.');
  }

  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('Please select valid pickup and drop-off dates.');
  }
  return date;
}

function getRentalDays(pickupDate, dropoffDate) {
  const pickup = parseDateOnly(pickupDate);
  const dropoff = parseDateOnly(dropoffDate);
  const days = Math.round((dropoff.getTime() - pickup.getTime()) / 86400000);
  if (days < 1) throw new Error('Drop-off date must be after the pickup date.');
  if (days > 90) throw new Error('A booking cannot be longer than 90 days.');
  return days;
}

function calculateBookingTotal(pricePerDay, days, services) {
  const price = Number(pricePerDay);
  if (!Number.isFinite(price) || price <= 0) throw new Error('This car does not have a valid daily price.');
  const selectedServices = Array.isArray(services) ? [...new Set(services)] : [];
  const unknownServices = selectedServices.filter((service) => !SERVICE_NAMES.includes(service));
  if (unknownServices.length) throw new Error('One or more selected services are not available.');
  const servicePerDay = selectedServices.reduce((sum, service) => sum + SERVICE_PRICES[service], 0);
  return Math.round((price + servicePerDay) * days * 100) / 100;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { SERVICE_PRICES, SERVICE_NAMES, parseDateOnly, getRentalDays, calculateBookingTotal, escapeRegex };
 