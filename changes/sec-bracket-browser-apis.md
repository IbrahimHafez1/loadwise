---
section: Fixed
---

`frontend-storage-secret-token` and `postmessage-missing-origin-check` read bracket calls with a literal method name like dot calls: `localStorage['setItem'](...)`, `window['postMessage'](...)` and `window['addEventListener']('message', ...)`. A message handler that reads `event['data']` is checked, and one that reads `event['origin']` or `event['source']` counts as checking the sender.
