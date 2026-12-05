import { orderTotal, type Order } from './order-service.js';

const orders = new Map<string, Order>();

export async function saveOrder(order: Order): Promise<void> {
  orders.set(order.id, { ...order, total: orderTotal(order.lines) });
}

export async function findOrdersByCustomer(customerId: string): Promise<Order[]> {
  return [...orders.values()].filter((order) => order.customerId === customerId);
}
