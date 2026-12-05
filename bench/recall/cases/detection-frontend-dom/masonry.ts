// Vanilla DOM masonry grid. Positives interleave layout reads with style writes per item, attach an
// unthrottled scroll handler that measures and writes, or add document listeners that can never be
// removed; negatives batch reads before writes, schedule work in requestAnimationFrame, or pass a
// signal or `once`.

export function equalizeHeights(cards: HTMLElement[]): void {
  for (const card of cards) {
    const height = card.offsetHeight; // expect: dom-layout-thrashing
    card.style.minHeight = `${height + 16}px`;
  }
}

export function equalizeWithForEach(grid: HTMLElement): void {
  grid.querySelectorAll<HTMLElement>('.card').forEach((card) => {
    const width = card.getBoundingClientRect().width; // expect: dom-layout-thrashing
    card.style.height = `${width * 0.75}px`;
  });
}

export function equalizeArrayCallback(cards: HTMLElement[]): void {
  cards.forEach(function resize(card) {
    card.classList.toggle('wide', card.clientWidth > 320); // expect: dom-layout-thrashing
  });
}

export function equalizeBatched(cards: HTMLElement[]): void {
  const heights = cards.map((card) => card.offsetHeight); // clean: dom-layout-thrashing
  cards.forEach((card, index) => {
    card.style.minHeight = `${heights[index] + 16}px`;
  });
}

export function readOnlyLayout(cards: HTMLElement[]): number {
  let total = 0;
  cards.forEach((card) => {
    total += card.offsetHeight; // clean: dom-layout-thrashing
  });
  return total;
}

export function stickyHeader(header: HTMLElement): void {
  // The named function expression is only in scope inside itself, so nothing outside can remove it.
  // expect-next: dom-unthrottled-scroll-resize expect-next: dom-listener-without-cleanup
  window.addEventListener('scroll', function onScroll() {
    const offset = document.documentElement.scrollTop;
    header.style.transform = `translateY(${Math.min(offset, 64)}px)`;
  });
}

export function stickyHeaderScheduled(header: HTMLElement): void {
  let queued = false;
  // clean-next: dom-unthrottled-scroll-resize expect-next: dom-listener-without-cleanup
  window.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      header.style.transform = `translateY(${Math.min(document.documentElement.scrollTop, 64)}px)`;
      queued = false;
    });
  });
}

export function openShortcutHelp(dialog: HTMLDialogElement): void {
  // expect-next: dom-listener-without-cleanup
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') dialog.close();
  });
}

export function openShortcutHelpAbortable(dialog: HTMLDialogElement, signal: AbortSignal): void {
  // clean-next: dom-listener-without-cleanup
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') dialog.close();
    },
    { signal },
  );
  // clean-next: dom-listener-without-cleanup
  dialog.addEventListener('close', () => dialog.remove());
  // clean-next: dom-listener-without-cleanup
  window.addEventListener('load', () => dialog.showModal(), { once: true });
}
