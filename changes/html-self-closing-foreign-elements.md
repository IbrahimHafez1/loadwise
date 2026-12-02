---
section: Fixed
---

Treat self-closing `<svg/>` and `<math/>` tags as closed in `htmlScriptEntries` so subsequent `<script>` entry points remain reachable while nested foreign-element scripts stay inert.
