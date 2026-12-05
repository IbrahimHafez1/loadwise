// Token verification for the API. Each verify must pin the algorithms it signs with.
import express from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

const app = express();
const publicKey = process.env.JWT_PUBLIC_KEY ?? '';

app.get('/me', (req, res) => {
  const token = String(req.query.token);
  const claims = jwt.verify(token, publicKey); // expect: jwt-verify-without-algorithms
  res.json({ id: claims.sub });
});

app.get('/me/strict', (req, res) => {
  const token = String(req.query.token);
  const claims = jwt.verify(token, publicKey, { algorithms: ['RS256'] }); // clean: jwt-verify-without-algorithms
  res.json({ id: claims.sub });
});

const VERIFY_OPTIONS = { algorithms: ['HS256'] };

app.get('/admin', (req, res) => {
  const claims = jwt.verify(String(req.query.token), config.jwtSecret, VERIFY_OPTIONS); // clean: jwt-verify-without-algorithms
  res.json({ admin: claims.admin === true });
});

export function readRefreshToken(token: string) {
  return jwt.verify(token, config.jwtSecret, {}); // expect: jwt-verify-without-algorithms
}

app.listen(3000);
