// English shell with a fixed page language.
export default function EnglishLayout({ children }: { children: React.ReactNode }) {
  return (
    // clean-next: a11y-html-missing-lang
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
