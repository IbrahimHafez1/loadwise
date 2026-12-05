// Docs section layout names every page below it.
import type { ReactNode } from 'react';

export const metadata = {
  title: { template: '%s | Trip Docs', default: 'Trip Docs' },
};

export default function DocsLayout({ children }: { children: ReactNode }) {
  return <section>{children}</section>;
}
