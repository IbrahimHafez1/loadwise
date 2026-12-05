// Catalog proxy that calls an upstream API. Positives wait on each request in turn, set no
// timeout or fan out over request input; negatives depend on the previous page, bound the work or set a timeout.
import express from 'express';
import axios from 'axios';
import pLimit from 'p-limit';

const app = express();
const upstream = axios.create({ baseURL: 'https://catalog.example.com', timeout: 5000 });

app.get('/items', async (req, res) => {
  const ids = String(req.query.ids).split(',');
  const items = [];
  for (const id of ids) {
    const response = await fetch(`https://catalog.example.com/items/${id}`, { signal: AbortSignal.timeout(5000) }); // expect: sequential-http-in-loop
    items.push(await response.json());
  }
  res.json(items);
});

export async function fetchAllPages(firstUrl: string) {
  const pages = [];
  let url: string | undefined = firstUrl;
  while (url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) }); // clean: sequential-http-in-loop
    const body = await response.json();
    pages.push(body.items);
    url = body.next;
  }
  return pages;
}

export async function fetchWithRetry(url: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) }); // clean: sequential-http-in-loop
    if (response.ok) return response.json();
  }
  throw new Error(`Upstream failed: ${url}`);
}

app.get('/rates', async (_req, res) => {
  const response = await fetch('https://rates.example.com/latest'); // expect: http-call-without-timeout
  res.json(await response.json());
});

app.get('/stock/:sku', async (req, res) => {
  const { data } = await axios.get(`https://stock.example.com/${req.params.sku}`); // expect: http-call-without-timeout
  res.json(data);
});

app.get('/rates/bounded', async (_req, res) => {
  const response = await fetch('https://rates.example.com/latest', { signal: AbortSignal.timeout(3000) }); // clean: http-call-without-timeout
  res.json(await response.json());
});

app.get('/stock/bounded/:sku', async (req, res) => {
  const { data } = await axios.get(`https://stock.example.com/${req.params.sku}`, { timeout: 3000 }); // clean: http-call-without-timeout
  res.json(data);
});

app.get('/catalog/:sku', async (req, res) => {
  const { data } = await upstream.get(`/products/${req.params.sku}`); // clean: http-call-without-timeout
  res.json(data);
});

async function sendWebhook(target: string) {
  await fetch(target, { method: 'POST', signal: AbortSignal.timeout(5000) });
}

app.post('/webhooks/broadcast', async (req, res) => {
  const targets: string[] = req.body.targets;
  await Promise.all(targets.map((target) => sendWebhook(target))); // expect: unbounded-promise-all
  res.sendStatus(202);
});

app.post('/webhooks/broadcast-limited', async (req, res) => {
  const targets: string[] = req.body.targets;
  const limit = pLimit(5);
  await Promise.all(targets.map((target) => limit(() => sendWebhook(target)))); // clean: unbounded-promise-all
  res.sendStatus(202);
});

app.get('/dashboard', async (_req, res) => {
  const [rates, stock] = await Promise.all([
    // clean: unbounded-promise-all
    upstream.get('/rates'),
    upstream.get('/stock/summary'),
  ]);
  res.json({ rates: rates.data, stock: stock.data });
});
