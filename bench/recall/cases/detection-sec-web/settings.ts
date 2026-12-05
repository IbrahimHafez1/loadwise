// Settings API: merges client-supplied objects into stored settings and echoes names back.
import express from 'express';

const app = express();
const settings: Record<string, any> = {};
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EDITABLE_KEYS = new Set(['theme', 'language', 'timezone']);

function merge(target: Record<string, any>, source: Record<string, any>) {
  for (const key of Object.keys(source)) {
    if (typeof source[key] === 'object' && source[key] !== null) {
      target[key] = target[key] ?? {}; // clean: prototype-pollution
      merge(target[key], source[key]);
    } else {
      target[key] = source[key]; // expect: prototype-pollution
    }
  }
}

app.post('/settings', (req, res) => {
  merge(settings, req.body); // expect: prototype-pollution
  res.json(settings);
});

app.post('/settings/:section', (req, res) => {
  const section = req.params.section;
  settings[section][req.body.key] = req.body.value; // expect: prototype-pollution
  res.json(settings);
});

app.post('/settings/safe/:key', (req, res) => {
  const key = req.params.key;
  if (BLOCKED_KEYS.has(key)) return res.status(400).end();
  settings[key] = req.body.value; // clean: prototype-pollution
  res.json(settings);
});

app.post('/settings/listed/:key', (req, res) => {
  const key = req.params.key;
  if (!EDITABLE_KEYS.has(key)) return res.status(400).end();
  settings[key] = req.body.value; // clean: prototype-pollution
  res.json(settings);
});

app.get('/hello', (req, res) => {
  res.send(`<h1>Hello ${req.query.name}</h1>`); // expect: reflected-xss-response
});

app.get('/hello/json', (req, res) => {
  res.json({ greeting: `Hello ${req.query.name}` }); // clean: reflected-xss-response
});

app.get('/hello/count', (req, res) => {
  res.send(`<p>${Number(req.query.count)} items</p>`); // clean: reflected-xss-response
});

app.listen(3000);
