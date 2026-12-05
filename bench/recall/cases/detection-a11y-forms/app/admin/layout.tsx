// Admin shell rendered by the framework as the document root; it never sets the page language.
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    // expect-next: a11y-html-missing-lang
    <html>
      <body>{children}</body>
    </html>
  );
}
