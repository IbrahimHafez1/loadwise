import express from 'express';
import { placeOrder } from './orders/order-service.js';
import { renderInvoice } from './billing/invoice.js';
import { priceWithTax } from './billing/tax.js';
import { listProducts } from './catalog/index.js';
import { DEFAULT_STATUS } from './orders/order-config.js';
import { notifyAll } from './notifications/notify.js';
import * as reports from './reports/index.js';
import { formatMoney } from './shared/format.js';
import { registry } from './plugins/registry.js';
import { pluginCount } from './plugins/metrics-plugin.js';
import { resolveTheme, settings } from './settings/settings.js';
import { isRightToLeft } from './settings/locales.js';

const app = express();

app.post('/orders', async (req, res) => {
  const order = await placeOrder(req.body.customerId, req.body.items);
  await notifyAll(req.body.email, 'Order received');
  res.json({ order, status: DEFAULT_STATUS, total: formatMoney(order.total) });
});

app.get('/invoices/:id', (req, res) => {
  res.send(renderInvoice({ id: req.params.id, customerId: 'c1', total: priceWithTax(100) }));
});

app.get('/products', (_req, res) => {
  res.json(listProducts());
});

app.get('/reports/daily', (_req, res) => {
  res.json(reports.dailySummary());
});

app.get('/status', (_req, res) => {
  res.json({ plugins: [...registry.keys()], count: pluginCount(), theme: resolveTheme(), settings, isRightToLeft });
});

app.listen(3000);
