// Profile screens. Positives leak effects or recreate the context value on every render;
// negatives abort, ignore stale results, clean up or memoize.
import { createContext, useEffect, useMemo, useState } from 'react';

const ThemeContext = createContext({ theme: 'light', setTheme: (_theme: string) => {} });

export function UserCard({ userId }: { userId: string }) {
  const [user, setUser] = useState(null);
  useEffect(() => {
    fetch(`/api/users/${userId}`) // expect: react-fetch-in-effect-no-abort
      .then((response) => response.json())
      .then(setUser);
  }, [userId]);
  return <pre>{JSON.stringify(user)}</pre>;
}

export function UserCardAborted({ userId }: { userId: string }) {
  const [user, setUser] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/users/${userId}`, { signal: controller.signal }) // clean: react-fetch-in-effect-no-abort
      .then((response) => response.json())
      .then(setUser);
    return () => controller.abort();
  }, [userId]);
  return <pre>{JSON.stringify(user)}</pre>;
}

export function UserCardIgnored({ userId }: { userId: string }) {
  const [user, setUser] = useState(null);
  useEffect(() => {
    let ignore = false;
    fetch(`/api/users/${userId}`) // clean: react-fetch-in-effect-no-abort
      .then((response) => response.json())
      .then((body) => {
        if (!ignore) setUser(body);
      });
    return () => {
      ignore = true;
    };
  }, [userId]);
  return <pre>{JSON.stringify(user)}</pre>;
}

export function Clock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setInterval(() => setNow(Date.now()), 1000); // expect: react-missing-cleanup
  }, []);
  return <time>{now}</time>;
}

export function ClockCleaned() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000); // clean: react-missing-cleanup
    return () => clearInterval(timer);
  }, []);
  return <time>{now}</time>;
}

export function WindowWidth() {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    window.addEventListener('resize', () => setWidth(window.innerWidth)); // expect: react-missing-cleanup
  }, []);
  return <span>{width}</span>;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState('light');
  return (
    // expect-next: react-context-value-recreated
    <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>
  );
}

export function MemoThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState('light');
  const value = useMemo(() => ({ theme, setTheme }), [theme]);
  return (
    // clean-next: react-context-value-recreated
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
