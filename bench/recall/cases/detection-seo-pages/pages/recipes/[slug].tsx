// Recipe detail: rendered statically, the effect only refreshes the rating.
import { useEffect, useState } from 'react';

declare function loadRecipe(slug: string): Promise<{ title: string; rating: number }>;

export async function getStaticProps({ params }: { params: { slug: string } }) {
  return { props: { recipe: await loadRecipe(params.slug) } };
}

export default function RecipePage({ recipe }: { recipe: { title: string; rating: number } }) {
  const [rating, setRating] = useState(recipe.rating);

  useEffect(() => {
    fetch(`/api/ratings/${recipe.title}`) // clean: next-client-fetched-page-content
      .then((response) => response.json())
      .then((latest: number) => setRating(latest));
  }, [recipe.title]);

  return (
    <h1>
      {recipe.title} ({rating})
    </h1>
  );
}
