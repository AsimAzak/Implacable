export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function requireText(value, label, maximumLength) {
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be text.`);
  }

  const text = value.trim();
  if (!text) {
    throw new ValidationError(`${label} is required.`);
  }

  if (text.length > maximumLength) {
    throw new ValidationError(
      `${label} must be ${maximumLength} characters or fewer.`,
    );
  }

  return text;
}

export function optionalText(value, label, maximumLength) {
  if (value === undefined || value === null || value === '') {
    return '';
  }

  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be text.`);
  }

  const text = value.trim();
  if (text.length > maximumLength) {
    throw new ValidationError(
      `${label} must be ${maximumLength} characters or fewer.`,
    );
  }

  return text;
}

export function validateDateOnly(value, label = 'Due date') {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError(`${label} must be a valid calendar date.`);
  }

  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new ValidationError(`${label} must be a valid calendar date.`);
  }

  return value;
}

export function createId() {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0'));

  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10).join(''),
  ].join('-');
}

export function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
