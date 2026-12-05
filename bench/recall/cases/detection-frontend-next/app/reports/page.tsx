// Reports page: independent requests start together; the token request feeds the next header, so the
// second fetch depends on the first.
const API = 'https://api.example.com';

async function loadSummary() {
  const [daily, weekly] = await Promise.all([
    fetch(`${API}/reports/daily`).then((response) => response.json()), // clean: next-server-fetch-waterfall
    fetch(`${API}/reports/weekly`).then((response) => response.json()), // clean: next-server-fetch-waterfall
  ]);
  return { daily, weekly };
}

export default async function ReportsPage() {
  const tokenResponse = await fetch(`${API}/token`, { cache: 'no-store' });
  const { token } = await tokenResponse.json();
  const exportsResponse = await fetch(`${API}/exports`, { headers: { authorization: token } }); // clean: next-server-fetch-waterfall
  const summary = await loadSummary();
  const archive = await fetch(`${API}/archive`, { method: 'POST' }); // clean: next-server-fetch-waterfall
  return <pre>{JSON.stringify({ exports: exportsResponse.status, summary, archive: archive.status })}</pre>;
}
