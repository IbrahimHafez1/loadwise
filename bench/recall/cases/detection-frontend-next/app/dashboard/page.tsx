// Dashboard Server Component. Each request is independent of the previous one, so awaiting them in
// sequence adds their latencies together.
const API = 'https://api.example.com';

export default async function DashboardPage() {
  const statsResponse = await fetch('https://api.example.com/stats', { next: { revalidate: 60 } });
  const stats = await statsResponse.json();
  const ordersResponse = await fetch('https://api.example.com/orders?limit=10', { cache: 'no-store' }); // expect: next-server-fetch-waterfall
  const orders = await ordersResponse.json();
  const alerts = await fetch(`${API}/alerts`).then((response) => response.json()); // expect: next-server-fetch-waterfall
  const team = await (await fetch(`${API}/team`)).json(); // expect: next-server-fetch-waterfall
  return (
    <main>
      <pre>{JSON.stringify({ stats, orders, alerts, team })}</pre>
    </main>
  );
}
