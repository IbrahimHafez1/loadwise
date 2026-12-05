// Pages Router catalog page. getStaticProps fetches independent lists in sequence at build and
// revalidation time; getStaticPaths has a single request.
export const getStaticProps = async () => {
  const categories = await (await fetch('https://api.example.com/categories')).json();
  const featured = await (await fetch('https://api.example.com/products/featured')).json(); // expect: next-server-fetch-waterfall
  return { props: { categories, featured }, revalidate: 300 };
};

export async function getStaticPaths() {
  const slugs = await (await fetch('https://api.example.com/categories/slugs')).json(); // clean: next-server-fetch-waterfall
  return { paths: slugs.map((slug: string) => ({ params: { slug } })), fallback: 'blocking' };
}

export default function CatalogPage({ categories, featured }: { categories: unknown[]; featured: unknown[] }) {
  return (
    <main>
      {categories.length} categories, {featured.length} featured
    </main>
  );
}
