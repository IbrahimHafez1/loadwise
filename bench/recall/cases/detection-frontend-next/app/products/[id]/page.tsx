// Product page. The seller request needs the product body, so the second await is a real dependency;
// the reviews request is gated by an existence check, which changes behaviour if parallelised.
import { notFound } from 'next/navigation';

const API = 'https://api.example.com';

export default async function ProductPage({ params }: { params: { id: string } }) {
  const product = await (await fetch(`${API}/products/${params.id}`)).json();
  const seller = await (await fetch(`${API}/sellers/${product.sellerId}`)).json(); // clean: next-server-fetch-waterfall
  if (!seller) notFound();
  const reviews = await (await fetch(`${API}/products/${params.id}/reviews`)).json(); // clean: next-server-fetch-waterfall
  return <pre>{JSON.stringify({ product, seller, reviews })}</pre>;
}
