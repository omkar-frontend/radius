import { ApiError } from './error.js';

/** Validates req[source] with a zod schema and replaces it with the parsed value. */
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      message: i.message,
    }));
    return next(new ApiError(422, 'Check the highlighted fields.', details));
  }
  req[source === 'query' ? 'validatedQuery' : source] = result.data;
  next();
};
