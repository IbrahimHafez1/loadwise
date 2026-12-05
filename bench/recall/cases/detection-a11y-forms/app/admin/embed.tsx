// A widget preview that renders a full document into an iframe srcDoc; the empty lang is still missing.
export function WidgetPreview() {
  return (
    // expect-next: a11y-html-missing-lang
    <html lang="">
      <body>Preview</body>
    </html>
  );
}
