// Browser widgets that render text from the URL and from the API into the page.
import DOMPurify from 'dompurify';

export function showSearchTerm(output: HTMLElement) {
  const term = new URLSearchParams(location.search).get('q') ?? '';
  output.innerHTML = `Results for <b>${term}</b>`; // expect: dom-xss-sink
}

export function showSearchTermSafely(output: HTMLElement) {
  const term = new URLSearchParams(location.search).get('q') ?? '';
  output.textContent = `Results for ${term}`; // clean: dom-xss-sink
}

export function showAnchor(output: HTMLElement) {
  output.innerHTML = decodeURIComponent(location.hash.slice(1)); // expect: dom-xss-sink
}

export function showSanitizedAnchor(output: HTMLElement) {
  output.innerHTML = DOMPurify.sanitize(decodeURIComponent(location.hash.slice(1))); // clean: dom-xss-sink
}

export function showEmptyState(output: HTMLElement) {
  output.innerHTML = '<p class="empty">No results yet</p>'; // clean: dom-xss-sink
}

export async function showComment(output: HTMLElement, commentId: string) {
  const response = await fetch(`/api/comments/${commentId}`);
  const comment = await response.json();
  output.insertAdjacentHTML('beforeend', comment.body); // expect: dom-xss-sink
}
