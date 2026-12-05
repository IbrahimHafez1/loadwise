import { customerName } from './customer.js'; // clean: dependency-cycle

export interface Invoice {
  id: string;
  customerId: string;
  total: number;
}

export function renderInvoice(invoice: Invoice): string {
  return `Invoice ${invoice.id} for ${customerName(invoice.customerId)}: ${invoice.total}`;
}
