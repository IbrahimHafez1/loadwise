// Root layout copied from a staging branch: the robots block shipped to production with it.
import type { ReactNode } from 'react';

export const metadata = {
  title: { template: '%s | Acme Store', default: 'Acme Store' },
  description: 'Outdoor gear shipped across Europe.',
  robots: { index: false, follow: false }, // expect: next-sitewide-noindex
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {process.env.VERCEL_ENV !== 'production' && <meta name="robots" content="noindex" />}{' '}
        {/* clean: next-sitewide-noindex */}
        <meta name="robots" content="index, follow" /> {/* clean: next-sitewide-noindex */}
      </head>
      <body>{children}</body>
    </html>
  );
}
