import { DEFAULT_CURRENCY } from './order-config.js';

export const STATUS_LABELS = {
  pending: `Awaiting payment (${DEFAULT_CURRENCY})`,
  paid: 'Paid',
  shipped: 'Shipped',
};
