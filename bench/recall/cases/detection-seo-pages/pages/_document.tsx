// Custom document with a robots tag left over from the pre-launch site.
import { Head, Html, Main, NextScript } from 'next/document';

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <meta name="robots" content="noindex, nofollow" /> {/* expect: next-sitewide-noindex */}
        <meta name="description" content="Recipes for busy weeknights." />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
