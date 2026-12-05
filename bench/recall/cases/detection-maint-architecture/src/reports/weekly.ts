import type { Order } from '../orders/order-service.js';
import { formatMoney } from '../shared/format.js';
import { products } from '../catalog/products.js';

type ProductList = typeof products;

export function weeklyRevenue(orders: Order[]): string {
  return formatMoney(orders.reduce((sum, order) => sum + order.total, 0));
}

export function productCount(list: ProductList): number {
  return list.length;
}
