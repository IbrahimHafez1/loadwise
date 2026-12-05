import { STATUS_LABELS } from './order-status.js'; // expect: dependency-cycle

export const DEFAULT_CURRENCY = 'EGP';
export const DEFAULT_STATUS = Object.keys(STATUS_LABELS)[0];
