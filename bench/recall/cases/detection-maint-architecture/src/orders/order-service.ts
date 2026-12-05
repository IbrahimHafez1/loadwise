import { saveOrder, findOrdersByCustomer } from './order-repository.js'; // clean: dependency-cycle
import type { OrderLine } from './order-types.js';

export interface Order {
  id: string;
  customerId: string;
  lines: OrderLine[];
  total: number;
}

export function orderTotal(lines: OrderLine[]): number {
  return lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
}

export async function placeOrder(customerId: string, lines: OrderLine[]): Promise<Order> {
  const previous = await findOrdersByCustomer(customerId);
  const order = { id: `o-${previous.length + 1}`, customerId, lines, total: orderTotal(lines) };
  await saveOrder(order);
  return order;
}
