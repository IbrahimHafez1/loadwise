'use client';
// Signed-in dashboard: client-side data is fine, search engines never see it.
import { useEffect, useState } from 'react';

export default function DashboardPage() {
  const [orders, setOrders] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/orders') // clean: next-client-fetched-page-content
      .then((response) => response.json())
      .then(setOrders);
  }, []);

  return <p>{orders.length} open orders</p>;
}
