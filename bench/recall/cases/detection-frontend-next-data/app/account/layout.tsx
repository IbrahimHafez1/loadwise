// Account layout. The profile and the plan do not depend on each other, so awaiting them in
// sequence adds both latencies to every account page.
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const profileResponse = await fetch('https://api.example.com/me', { cache: 'no-store' });
  const profile = await profileResponse.json();
  const plan = await fetch('https://api.example.com/billing/plan').then((response) => response.json()); // expect: next-server-fetch-waterfall
  return (
    <section>
      <header>
        {profile.name} ({plan.name})
      </header>
      {children}
    </section>
  );
}
