import { isProd } from '../config/env.js';

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Wraps an async route so rejected promises reach the error handler. */
export const asyncRoute = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

/** Turns a PostgREST/Supabase error into something an HTTP client understands. */
export function fromSupabase(error, fallback = 'Something went wrong') {
  if (!error) return null;
  const map = {
    '23505': [409, 'That already exists.'],
    '23503': [400, 'Referenced record does not exist.'],
    '23514': [400, 'That value is out of range.'],
    '42501': [403, 'You do not have permission to do that.'],
    'PGRST116': [404, 'Not found.'],
  };
  const [status, message] = map[error.code] ?? [400, error.message || fallback];
  return new ApiError(status, message, isProd ? undefined : { code: error.code, hint: error.hint });
}

export function notFound(_req, res) {
  res.status(404).json({ error: 'No route here.' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 && isProd ? 'Internal server error' : err.message,
    ...(err.details ? { details: err.details } : {}),
  });
}
