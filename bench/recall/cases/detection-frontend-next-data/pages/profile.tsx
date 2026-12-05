// Pages Router profile page. The second request is built from the first response, so it must wait.
export async function getServerSideProps() {
  const sessionResponse = await fetch('https://api.example.com/session');
  const session = await sessionResponse.json();
  const profile = await (await fetch(`https://api.example.com/users/${session.userId}`)).json(); // clean: next-server-fetch-waterfall
  return { props: { profile } };
}

export default function ProfilePage({ profile }: { profile: { name: string } }) {
  return <main>{profile.name}</main>;
}
