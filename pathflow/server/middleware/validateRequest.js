/**
 * Joi-based request validation.
 *
 *   router.get("/", validateRequest({ query: schema }), handler)
 *
 * Validated, defaulted and stripped values are exposed on `req.valid`
 * ({ body, params, query }). Express 5 makes `req.query` read-only, so handlers
 * should read from `req.valid` rather than `req.query`. `req.body` is also replaced.
 */
export const validateRequest = ({ body, params, query } = {}) => (req, res, next) => {
  const valid = {};
  const messages = [];

  for (const [key, schema] of Object.entries({ body, params, query })) {
    if (!schema) continue;
    const { value, error } = schema.validate(req[key] ?? {}, {
      abortEarly: false,
      stripUnknown: true,
      convert: true,
    });
    if (error) {
      error.details.forEach((d) => messages.push(`${key}: ${d.message}`));
    } else {
      valid[key] = value;
    }
  }

  if (messages.length) {
    return res.status(400).json({ success: false, error: messages.join("; ") });
  }

  if (valid.body) req.body = valid.body;
  req.valid = valid;
  next();
};

export default validateRequest;
