---
section: Fixed
---

- Accessibility rule `a11y-button-missing-name` now reports an unnamed icon button rendered by a JSX branch (`open && <button>`) or a list callback (`items.map(...)` or `flatMap`), which render as written; buttons passed as props, render slots, function children or callbacks to other helpers stay unreported because the receiving component may name them.
- `a11y-button-missing-name` now reports a button whose only content is an empty icon-font element or a decorative `<img alt="">`, such as `<i class="fa fa-trash">` or an empty `<span class="icon">`. A span class counts as an icon class only when it is a Font Awesome (`fa`, `fas`, `far`, `fab`, `fal`, `fad`, `fat`, `fa-*`), Bootstrap Icons (`bi`, `bi-*`), Material Design Icons (`mdi`, `mdi-*`) or Glyphicons token, or contains `icon` as a whole segment, so `lexicon` or `fare` does not.
- `a11y-missing-form-label` and `a11y-button-missing-name` no longer accept a blank `aria-label`, `title` or `aria-labelledby` as a name, nor an `aria-labelledby` whose IDs a complete HTML document does not contain.
