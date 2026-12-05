import type { Order } from './order-service.js'; // clean: dependency-cycle

export interface OrderLine {
  sku: string;
  price: number;
  quantity: number;
}

export type OrderSummary = Pick<Order, 'id' | 'total'>; // expect: unused-export
