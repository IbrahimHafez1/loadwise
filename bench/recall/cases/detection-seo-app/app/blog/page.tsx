'use client';
// Blog index rendered as static markup; the effect only records a view.
import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function BlogPage() {
  const [recorded, setRecorded] = useState(false);

  useEffect(() => {
    fetch('/api/views', { method: 'POST' }).then(() => setRecorded(true)); // clean: next-client-fetched-page-content
  }, []);

  return (
    <main data-recorded={recorded}>
      {/* clean-next: frontend-navigation-without-link */}
      <Link href="/blog/launch" onClick={() => console.log('open')}>
        Launch week
      </Link>{' '}
      {/* clean-next: frontend-navigation-without-link */}
      <a onClick={() => (window.location.href = '/blog/archive')}>Archive</a>{' '}
      {/* clean-next: frontend-navigation-without-link */}
      <button onClick={() => (window.location.href = 'https://status.example.com')}>Status</button>{' '}
      {/* expect-next: frontend-navigation-without-link */}
      <button onClick={() => window.location.assign('/blog/rss')}>RSS</button>{' '}
    </main>
  );
}
