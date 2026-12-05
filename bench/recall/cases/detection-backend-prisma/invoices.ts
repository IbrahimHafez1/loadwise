// Invoice API on Prisma. Positives query once per item or return every row; negatives batch or cap.
import express from 'express';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const app = express();

app.get('/invoices/with-customers', async (_req, res) => {
  const invoices = await prisma.invoice.findMany({ take: 50, orderBy: { id: 'desc' } });
  const rows = [];
  for (const invoice of invoices) {
    const customer = await prisma.customer.findFirst({ where: { id: invoice.customerId } }); // expect: prisma-query-in-loop
    rows.push({ ...invoice, customer });
  }
  res.json(rows);
});

app.post('/invoices/mark-paid', async (req, res) => {
  const invoiceIds: number[] = req.body.invoiceIds;
  for (const invoiceId of invoiceIds) {
    await prisma.invoice.update({ where: { id: invoiceId }, data: { paid: true } }); // expect: prisma-query-in-loop
  }
  res.sendStatus(204);
});

app.post('/invoices/mark-paid-batched', async (req, res) => {
  const invoiceIds: number[] = req.body.invoiceIds;
  await prisma.invoice.updateMany({ where: { id: { in: invoiceIds } }, data: { paid: true } }); // clean: prisma-query-in-loop
  res.sendStatus(204);
});

app.get('/invoices', async (_req, res) => {
  const invoices = await prisma.invoice.findMany({ where: { paid: false } }); // expect: unbounded-list-query
  res.json(invoices);
});

app.get('/invoices/search', async (req, res) => {
  const invoices = await prisma.invoice.findMany({ where: { paid: false }, take: Number(req.query.limit) }); // expect: unbounded-list-query
  res.json(invoices);
});

app.get('/invoices/recent', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const invoices = await prisma.invoice.findMany({ orderBy: { id: 'desc' }, take: limit }); // clean: unbounded-list-query
  res.json(invoices);
});

app.get('/invoices/:id', async (req, res) => {
  const invoice = await prisma.invoice.findUnique({ where: { id: Number(req.params.id) } }); // clean: unbounded-list-query
  res.json(invoice);
});
