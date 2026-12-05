// Routes pass request input into the repository helpers in db.ts and into shell commands.
import express from 'express';
import { exec, execFile } from 'node:child_process';
import mongoose from 'mongoose';
import {
  archiveOrder,
  countRows,
  deleteOrder,
  findCustomerByEmail,
  findCustomerById,
  findProductsByCategory,
  findProductsByName,
  listProductsSorted,
} from './db.js';

const app = express();
const User = mongoose.model('User', new mongoose.Schema({ email: String, passwordHash: String }));

app.get('/products', async (req, res) => {
  res.json(await findProductsByName(String(req.query.q)));
});

app.get('/products/category', async (req, res) => {
  res.json(await findProductsByCategory(String(req.query.category)));
});

app.get('/products/sorted', async (req, res) => {
  res.json(await listProductsSorted(String(req.query.sort)));
});

app.post('/orders/delete', async (req, res) => {
  await deleteOrder(req.body.orderId);
  res.json({ ok: true });
});

app.post('/orders/archive', async (req, res) => {
  await archiveOrder(req.body.orderId);
  res.json({ ok: true });
});

app.get('/customers/lookup', async (req, res) => {
  res.json(await findCustomerByEmail(String(req.query.email)));
});

app.get('/customers/:id', async (req, res) => {
  res.json(await findCustomerById(req.params.id));
});

app.get('/stats', async (req, res) => {
  const table = req.query.table === 'orders' ? 'orders' : 'customers';
  res.json({ total: await countRows(table) });
});

app.get('/tools/ping', (req, res) => {
  exec(`ping -c 1 ${req.query.host}`, (_error, stdout) => res.send(stdout)); // expect: command-injection
});

app.get('/tools/lookup', (req, res) => {
  execFile('nslookup', [String(req.query.host)], (_error, stdout) => res.send(stdout)); // clean: command-injection
});

app.post('/tools/convert', (req, res) => {
  const name: string = req.body.name;
  exec('convert uploads/' + name + ' out/thumb.png', () => res.json({ ok: true })); // expect: command-injection
});

app.post('/tools/archive', (req, res) => {
  const name = String(req.body.name);
  if (!/^[a-z0-9-]{1,40}$/.test(name)) return res.status(400).end();
  exec(`tar -czf backups/${name}.tgz data`, () => res.json({ ok: true })); // clean: command-injection
});

app.get('/tools/uptime', (_req, res) => {
  exec('uptime', (_error, stdout) => res.send(stdout)); // clean: command-injection
});

app.post('/login', async (req, res) => {
  const user = await User.findOne({ email: req.body.email }); // expect: nosql-operator-injection
  res.json({ found: Boolean(user) });
});

app.post('/login/strict', async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email) }); // clean: nosql-operator-injection
  res.json({ found: Boolean(user) });
});

app.post('/login/eq', async (req, res) => {
  const user = await User.findOne({ email: { $eq: req.body.email } }); // clean: nosql-operator-injection
  res.json({ found: Boolean(user) });
});

app.listen(3000);
