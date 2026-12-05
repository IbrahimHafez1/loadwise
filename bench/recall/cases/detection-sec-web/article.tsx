// Article views. Server HTML must be sanitized before it reaches dangerouslySetInnerHTML.
import DOMPurify from 'dompurify';

export function ArticleBody({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />; // expect: react-dangerously-set-inner-html
}

export function SafeArticleBody({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />; // clean: react-dangerously-set-inner-html
}

const LICENSE_HTML = '<p>Licensed under <a href="/license">CC BY 4.0</a></p>';

export function LicenseNote() {
  return <footer dangerouslySetInnerHTML={{ __html: LICENSE_HTML }} />; // clean: react-dangerously-set-inner-html
}

export function Preview({ markdownHtml }: { markdownHtml: string }) {
  const clean = DOMPurify.sanitize(markdownHtml);
  return <section dangerouslySetInnerHTML={{ __html: clean }} />; // clean: react-dangerously-set-inner-html
}
