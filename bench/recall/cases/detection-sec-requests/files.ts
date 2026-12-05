// Download, proxy and redirect routes for a small file-sharing service.
import express from 'express';
import fs from 'node:fs';
import { readAvatar, readReport, readUpload, readUploadSafely } from './storage.js';

const app = express();
const API_ORIGIN = 'https://api.partner.example.com';
const ALLOWED_HOSTS = new Set(['images.example.com', 'cdn.example.com']);

app.get('/files/:name', async (req, res) => {
  res.send(await readUpload(req.params.name));
});

app.get('/files/safe/:name', async (req, res) => {
  res.send(await readUploadSafely(req.params.name));
});

app.get('/avatars/:name', (req, res) => {
  res.send(readAvatar(req.params.name));
});

app.get('/reports', (req, res) => {
  res.send(readReport(String(req.query.kind)));
});

app.get('/logs', (req, res) => {
  res.send(fs.readFileSync(`/var/log/app/${req.query.file}`, 'utf8')); // expect: path-traversal
});

app.get('/proxy', async (req, res) => {
  const upstream = await fetch(String(req.query.url)); // expect: ssrf-request-url
  res.send(await upstream.text());
});

app.post('/webhooks/test', async (req, res) => {
  const target: string = req.body.callbackUrl;
  await fetch(target, { method: 'POST', body: JSON.stringify({ ping: true }) }); // expect: ssrf-request-url
  res.json({ ok: true });
});

app.get('/images', async (req, res) => {
  const target = new URL(String(req.query.src));
  if (!ALLOWED_HOSTS.has(target.hostname)) return res.status(400).end();
  const image = await fetch(target); // clean: ssrf-request-url
  res.send(await image.arrayBuffer());
});

app.get('/partner/items/:id', async (req, res) => {
  const item = await fetch(`${API_ORIGIN}/items/${encodeURIComponent(req.params.id)}`); // clean: ssrf-request-url
  res.json(await item.json());
});

app.get('/login/done', (req, res) => {
  res.redirect(String(req.query.next)); // expect: open-redirect
});

// `/\evil.example` passes both prefix checks and browsers read the backslash as a slash.
app.get('/logout/done', (req, res) => {
  const next = String(req.query.next ?? '/');
  const target = next.startsWith('/') && !next.startsWith('//') ? next : '/';
  res.redirect(target); // expect: open-redirect
});

app.get('/signup/done', (req, res) => {
  const next = String(req.query.next ?? '/');
  if (!next.startsWith('/') || next.startsWith('//') || /[\\\t\r\n]/.test(next)) return res.redirect('/');
  res.redirect(next); // clean: open-redirect
});

app.get('/settings/done', (req, res) => {
  const next = new URL(String(req.query.next ?? '/'), 'https://app.example.com');
  if (next.origin !== 'https://app.example.com') return res.redirect('/');
  res.redirect(next.href); // clean: open-redirect
});

app.get('/home', (_req, res) => {
  res.redirect('/dashboard'); // clean: open-redirect
});

app.listen(3000);
