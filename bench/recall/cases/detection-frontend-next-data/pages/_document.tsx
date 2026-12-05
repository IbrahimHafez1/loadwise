// Custom document. The consent script in <Head> blocks every server-rendered page until it loads.
import { Head, Html, Main, NextScript } from 'next/document';

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <script src="https://cdn.example-consent.com/banner.js"></script>{' '}
        {/* expect: frontend-render-blocking-script */}
        <script async src="https://cdn.example-metrics.com/rum.js"></script>{' '}
        {/* clean: frontend-render-blocking-script */}
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
