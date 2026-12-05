// Cart and filter components. Positives mutate state in place or set state from an effect on every render;
// negatives copy before setting, use updater functions, or give the effect dependencies.
import { useEffect, useState } from 'react';

interface CartItem {
  id: string;
  quantity: number;
}

export function Cart({ incoming }: { incoming: CartItem }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [totals, setTotals] = useState({ count: 0, cents: 0 });
  const [tags, setTags] = useState<string[]>([]);

  const addItem = (item: CartItem) => {
    items.push(item);
    setItems(items); // expect: react-state-mutated-in-place
  };

  const bumpQuantity = (id: string) => {
    const target = items.find((item) => item.id === id);
    if (!target) return;
    target.quantity += 1;
    setItems(items); // expect: react-state-mutated-in-place
  };

  const recount = (cents: number) => {
    totals.count = items.length;
    totals.cents = cents;
    setTotals(totals); // expect: react-state-mutated-in-place
  };

  const sortTags = () => {
    setTags(tags.sort()); // expect: react-state-mutated-in-place
  };

  const addItemSafely = (item: CartItem) => {
    setItems([...items, item]); // clean: react-state-mutated-in-place
  };

  const removeItem = (id: string) => {
    const next = items.filter((item) => item.id !== id);
    next.push({ id: 'placeholder', quantity: 0 });
    setItems(next); // clean: react-state-mutated-in-place
  };

  const sortTagsSafely = () => {
    setTags([...tags].sort()); // clean: react-state-mutated-in-place
  };

  useEffect(() => {
    setItems((previous) => [...previous, incoming]); // clean: react-effect-sets-state-every-render
  }, [incoming]);

  return (
    <ul onClick={() => addItemSafely(incoming)}>
      {items.map((item) => (
        <li key={item.id} onClick={() => bumpQuantity(item.id)}>
          {item.id} x {item.quantity}
        </li>
      ))}
      <li onClick={() => addItem(incoming)}>{totals.count}</li>
      <li onClick={() => recount(0)}>{tags.join(',')}</li>
      <li onClick={() => removeItem(incoming.id)} />
      <li onClick={sortTags} />
      <li onClick={sortTagsSafely} />
    </ul>
  );
}

export function Filters({ query }: { query: string }) {
  const [results, setResults] = useState<string[]>([]);
  const [width, setWidth] = useState(0);
  const [title, setTitle] = useState('');
  const [filters, setFilters] = useState({ query: '', page: 1 });

  useEffect(() => {
    setResults([query]); // expect: react-effect-sets-state-every-render
  });

  useEffect(() => {
    setFilters({ query, page: 1 }); // expect: react-effect-sets-state-every-render
  });

  // A primitive equal to the current value lets React bail out, so this settles after one extra render.
  useEffect(() => {
    setTitle(`Search: ${query}`); // clean: react-effect-sets-state-every-render
  });

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth); // clean: react-effect-sets-state-every-render
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });

  useEffect(() => {
    if (results.length === 0) setResults([query]); // clean: react-effect-sets-state-every-render
  });

  useEffect(() => {
    setTitle(query); // clean: react-effect-sets-state-every-render
  }, [query]);

  return (
    <p>
      {title} {width} {results.length} {filters.page}
    </p>
  );
}
