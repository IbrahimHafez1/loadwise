---
section: Fixed
---

- `react-component-defined-in-component` recognizes React wrapper aliases and resolves returned JSX locals by binding. It ignores nested components referenced only from unused helpers and still detects components rendered by called helpers and callbacks.
- `angular-ngfor-missing-trackby` recognizes static computed template keys and distinguishes an actual `trackBy` binding from local names and quoted text.
