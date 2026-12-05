// Dynamic route that builds its metadata from the trip.
declare function loadTrip(id: string): Promise<{ name: string; summary: string }>;

export async function generateMetadata({ params }: { params: { id: string } }) {
  const trip = await loadTrip(params.id);
  return { title: trip.name, description: trip.summary };
}

export default async function TripPage({ params }: { params: { id: string } }) {
  // clean: next-missing-route-metadata
  const trip = await loadTrip(params.id);
  return <h1>{trip.name}</h1>;
}
