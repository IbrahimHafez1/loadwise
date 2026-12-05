import type { Invoice } from './invoice.js'; // clean: dependency-cycle

const names = new Map([['c1', 'Acme Ltd']]);

export function customerName(customerId: string): string {
  return names.get(customerId) ?? 'Unknown customer';
}

export function latestInvoice(invoices: Invoice[]): Invoice | undefined {
  // expect: unused-export
  return invoices.at(-1);
}
