// Product listing endpoints on pg. Positives return every row; negatives cap or pin the result.
import express from 'express';
import { Pool } from 'pg';

const pool = new Pool();
export const router = express.Router();

router.get('/products', async (_req, res) => {
  const { rows } = await pool.query('SELECT id, name, price FROM products WHERE active = true'); // expect: unbounded-list-query
  res.json(rows);
});

router.get('/products/page', async (req, res) => {
  const pageSize = Math.min(Number(req.query.pageSize) || 20, 100);
  const { rows } = await pool.query('SELECT id, name, price FROM products ORDER BY id LIMIT $1', [pageSize]); // clean: unbounded-list-query
  res.json(rows);
});

router.get('/products/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, price FROM products WHERE id = $1', [req.params.id]); // clean: unbounded-list-query
  res.json(rows[0] ?? null);
});

router.get('/products/count', async (_req, res) => {
  const { rows } = await pool.query('SELECT count(*) AS total FROM products'); // clean: unbounded-list-query
  res.json(rows[0]);
});
