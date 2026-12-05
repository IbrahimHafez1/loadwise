// Team layout. The members request needs the team id from the first response, so the order is required.
export default async function TeamLayout({ children }: { children: React.ReactNode }) {
  const team = await (await fetch('https://api.example.com/team/current')).json();
  const members = await (await fetch(`https://api.example.com/teams/${team.id}/members`)).json(); // clean: next-server-fetch-waterfall
  return (
    <section>
      <aside>{members.length} members</aside>
      {children}
    </section>
  );
}
