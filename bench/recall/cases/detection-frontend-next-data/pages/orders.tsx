// Pages Router orders page. getServerSideProps runs on every request, and its two requests are independent.
export async function getServerSideProps() {
  const ordersResponse = await fetch('https://api.example.com/orders?limit=20');
  const orders = await ordersResponse.json();
  const statsResponse = await fetch('https://api.example.com/orders/stats'); // expect: next-server-fetch-waterfall
  const stats = await statsResponse.json();
  return { props: { orders, stats } };
}

export default function OrdersPage({ orders, stats }: { orders: unknown[]; stats: { total: number } }) {
  return (
    <main>
      {orders.length} of {stats.total}
    </main>
  );
}
