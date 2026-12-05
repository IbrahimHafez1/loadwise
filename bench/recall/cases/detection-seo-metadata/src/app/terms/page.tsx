// Terms page sets Open Graph data but still no title or description.
export const metadata = {
  openGraph: { type: 'article' },
};

const TermsPage = () => <article>Terms of service</article>; // expect: next-missing-route-metadata

export default TermsPage;
