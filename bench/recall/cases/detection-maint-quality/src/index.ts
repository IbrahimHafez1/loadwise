import { quoteShipping, shippingLabel, priceCart } from './pricing/shipping.js';
import { importRows, parseCsvLine, summarizeImports } from './import/csv-import.js';
import { normalizeEmail, normalizeUsername, legacyNormalizeEmail } from './admin/normalize.js';
import { createUser, createAuditEntry, createInvite, UserImporter } from './admin/users.js';
import { exportOrders, exportInvoices } from './admin/exports.js';

export const api = {
  quoteShipping,
  shippingLabel,
  priceCart,
  importRows,
  parseCsvLine,
  summarizeImports,
  UserImporter,
  normalizeEmail,
  normalizeUsername,
  legacyNormalizeEmail,
  createUser,
  createAuditEntry,
  createInvite,
  exportOrders,
  exportInvoices,
};
