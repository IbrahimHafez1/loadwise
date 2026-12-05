// Settings page that awaits two independent requests one after the other.
export default async function SettingsPage() {
  const profile = await fetch('https://api.example.com/profile');
  const plans = await fetch('https://api.example.com/plans'); // expect: next-server-fetch-waterfall
  return <pre>{JSON.stringify({ profile: profile.status, plans: plans.status })}</pre>;
}
