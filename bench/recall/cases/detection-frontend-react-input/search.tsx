// Search screens. Positives start a request from a text field's change handler, so every keystroke
// sends one; negatives debounce, only store the query, fetch from a click-like input or a custom
// component, or start the request from a timer callback.
import { useCallback, useEffect, useState } from 'react';

declare function debounce<T extends (...args: never[]) => unknown>(callback: T, wait: number): T;

export function ProductSearch() {
  const [results, setResults] = useState<string[]>([]);

  function handleInput(event: { currentTarget: { value: string } }) {
    fetch(`/api/products?q=${encodeURIComponent(event.currentTarget.value)}`)
      .then((response) => response.json())
      .then(setResults);
  }

  const onNotesChange = useCallback(async (event: { target: { value: string } }) => {
    const response = await fetch('/api/notes/preview', { method: 'POST', body: event.target.value });
    setResults(await response.json());
  }, []);

  return (
    <form>
      <input onChange={(event) => fetch(`/api/suggest?q=${event.target.value}`)} />{' '}
      {/* expect: react-unthrottled-input-fetch */}
      <input type="search" onInput={handleInput} /> {/* expect: react-unthrottled-input-fetch */}
      <textarea onChange={onNotesChange} /> {/* expect: react-unthrottled-input-fetch */}
      <ul>
        {results.map((result) => (
          <li key={result}>{result}</li>
        ))}
      </ul>
    </form>
  );
}

const searchLater = debounce((query: string) => fetch(`/api/products?q=${query}`), 300);

export function DebouncedSearch() {
  const [query, setQuery] = useState('');
  let timer: ReturnType<typeof setTimeout> | undefined;

  useEffect(() => {
    const controller = new AbortController();
    const handle = setTimeout(() => fetch(`/api/products?q=${query}`, { signal: controller.signal }), 300);
    return () => {
      clearTimeout(handle);
      controller.abort();
    };
  }, [query]);

  return (
    <form>
      <input onChange={(event) => searchLater(event.target.value)} /> {/* clean: react-unthrottled-input-fetch */}
      <input onChange={(event) => setQuery(event.target.value)} /> {/* clean: react-unthrottled-input-fetch */}
      <input type="checkbox" onChange={() => fetch('/api/subscribe', { method: 'POST' })} />{' '}
      {/* clean: react-unthrottled-input-fetch */}
      <input onBlur={(event) => fetch(`/api/validate?email=${event.target.value}`)} />{' '}
      {/* clean: react-unthrottled-input-fetch */}
      <input
        onChange={(event) => {
          clearTimeout(timer);
          timer = setTimeout(() => fetch(`/api/suggest?q=${event.target.value}`), 300); // clean: react-unthrottled-input-fetch
        }}
      />
      <SearchBox onChange={(value) => fetch(`/api/suggest?q=${value}`)} /> {/* clean: react-unthrottled-input-fetch */}
    </form>
  );
}

function SearchBox(props: { onChange: (value: string) => void }) {
  return <input onChange={(event) => props.onChange(event.target.value)} />;
}
