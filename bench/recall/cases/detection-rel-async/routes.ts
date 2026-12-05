// Express 4 routes. An async handler without try/catch leaves a rejected promise Express 4 never sees;
// negatives catch and forward to next(), or wrap the handler.
import express, { type NextFunction, type Request, type Response } from 'express';
import { Pool } from 'pg';

const pool = new Pool({ connectionTimeoutMillis: 5000 });
const router = express.Router();

const asyncHandler =
  (handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    handler(req, res, next).catch(next);

router.get('/users/:id', async (req, res) => {
  // expect: async-route-unhandled-rejection
  const { rows } = await pool.query('SELECT id, email FROM users WHERE id = $1', [req.params.id]);
  res.json(rows[0]);
});

router.post('/invoices', async function createInvoice(req, res) {
  // expect: async-route-unhandled-rejection
  const { rows } = await pool.query('INSERT INTO invoices (total) VALUES ($1) RETURNING id', [req.body.total]);
  res.status(201).json(rows[0]);
});

router.get('/orders/:id', async (req, res, next) => {
  // clean: async-route-unhandled-rejection
  try {
    const { rows } = await pool.query('SELECT id, total FROM orders WHERE id = $1', [req.params.id]);
    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.get(
  '/teams/:id',
  asyncHandler(async (req, res) => {
    // clean: async-route-unhandled-rejection
    const { rows } = await pool.query('SELECT id, name FROM teams WHERE id = $1', [req.params.id]);
    res.json(rows[0]);
  }),
);

router.get('/health', (_req, res) => {
  // clean: async-route-unhandled-rejection
  res.json({ ok: true });
});

// The preferences payload is a JSON string column a client posts; bad input throws a SyntaxError.
router.post('/preferences', (req, res) => {
  const preferences = JSON.parse(req.body.preferences); // expect: json-parse-unguarded
  res.json(preferences);
});

router.post('/filters', (req, res) => {
  const raw = req.query.filter as string;
  const filter = JSON.parse(raw); // expect: json-parse-unguarded
  res.json({ filter });
});

router.post('/settings', (req, res) => {
  let settings: unknown;
  try {
    settings = JSON.parse(req.body.settings); // clean: json-parse-unguarded
  } catch {
    res.status(400).json({ error: 'Invalid settings' });
    return;
  }
  res.json(settings);
});

const DEFAULTS = JSON.parse('{"pageSize":20,"theme":"light"}'); // clean: json-parse-unguarded

router.get('/defaults', (_req, res) => {
  res.json(DEFAULTS);
});

export default router;
