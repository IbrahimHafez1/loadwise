---
section: Fixed
---

`a11y-button-missing-name` no longer reports a `<button />` template passed to a Base UI style `render` prop, written as `render={<button />}`, as `{ render: <button /> }` in story args, or returned by a local function called as `render={owner()}`. The component fills the button with its own children and label.
