'use client';
// Product catalogue rendered entirely in the browser.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

interface Product {
  id: string;
  name: string;
}

export default function ProductsPage() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/products') // expect: next-client-fetched-page-content
      .then((response) => response.json())
      .then((items: Product[]) => {
        setProducts(items);
        setLoading(false);
      });
  }, []);

  async function addToCart(id: string) {
    await fetch('/api/cart', { method: 'POST', body: id });
  }

  if (loading) return <p>Loading…</p>;
  return (
    <main>
      <button onClick={() => router.push('/sale')}>Summer sale</button> {/* expect: frontend-navigation-without-link */}
      <ul>
        {products.map((product) => (
          // expect-next: frontend-navigation-without-link
          <li key={product.id} onClick={() => router.push(`/products/${product.id}`)}>
            {product.name}
            <button onClick={() => addToCart(product.id)}>Add to cart</button>{' '}
            {/* clean: frontend-navigation-without-link */}
          </li>
        ))}
      </ul>
      <button
        onClick={async () => {
          // clean: frontend-navigation-without-link
          await addToCart('gift-card');
          router.push('/cart');
        }}
      >
        Buy a gift card
      </button>
    </main>
  );
}
