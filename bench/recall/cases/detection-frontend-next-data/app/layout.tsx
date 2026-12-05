// Root layout. A classic script in <head> blocks parsing and first paint until it downloads and
// runs; async, defer and module scripts, scripts at the end of <body> and next/script do not.
import Script from 'next/script';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script src="https://cdn.example-analytics.com/tag.js"></script> {/* expect: frontend-render-blocking-script */}
        <script src="/vendor/polyfills.js" /> {/* expect: frontend-render-blocking-script */}
        <script async src="https://cdn.example-ads.com/ads.js"></script> {/* clean: frontend-render-blocking-script */}
        <script defer src="https://cdn.example-chat.com/widget.js"></script>{' '}
        {/* clean: frontend-render-blocking-script */}
        <script type="module" src="/vendor/islands.js"></script> {/* clean: frontend-render-blocking-script */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: '{}' }} />{' '}
        {/* clean: frontend-render-blocking-script */}
      </head>
      <body>
        {children}
        <script src="https://cdn.example-support.com/footer.js"></script> {/* clean: frontend-render-blocking-script */}
        <Script src="https://cdn.example-maps.com/maps.js" strategy="lazyOnload" />{' '}
        {/* clean: frontend-render-blocking-script */}
      </body>
    </html>
  );
}
