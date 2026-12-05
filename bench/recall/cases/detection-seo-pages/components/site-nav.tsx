// Embedded react-router widget navigation.
import { Link, useNavigate } from 'react-router-dom';

declare function signOut(): Promise<void>;

export function SiteNav() {
  const navigate = useNavigate();
  return (
    <nav>
      <span onClick={() => navigate('/recipes')}>Recipes</span> {/* expect: frontend-navigation-without-link */}
      <Link to="/about">About</Link>
      <button onClick={() => navigate(-1)}>Back</button> {/* clean: frontend-navigation-without-link */}
      <button onClick={() => signOut().then(() => navigate('/'))}>Sign out</button>{' '}
      {/* clean: frontend-navigation-without-link */}
    </nav>
  );
}
