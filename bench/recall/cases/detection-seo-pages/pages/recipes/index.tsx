// Recipe index that loads its list in the browser after the page shell renders.
import { useEffect, useState } from 'react';

export default function RecipesPage() {
  const [recipes, setRecipes] = useState<string[]>([]);

  useEffect(() => {
    async function load() {
      const response = await fetch('/api/recipes'); // expect: next-client-fetched-page-content
      setRecipes(await response.json());
    }
    load();
  }, []);

  return (
    <ul>
      {recipes.map((recipe) => (
        <li key={recipe}>{recipe}</li>
      ))}
    </ul>
  );
}
