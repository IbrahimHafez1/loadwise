---
section: Fixed
---

Security rules `dom-xss-sink`, `frontend-storage-secret-token`, `postmessage-missing-origin-check`, `angular-bypass-security-trust`, `react-dangerously-set-inner-html` and `vue-v-html-unsanitized` read bracket members like dot members: `el['innerHTML'] = ...`, `document['write'](...)`, `localStorage['setItem'](...)`, `window['postMessage'](...)`, `window['addEventListener']('message', ...)` and URL sources such as `location['hash']` are checked, a message handler that reads `event['origin']` counts as checking the sender, and static computed keys such as `['__html']` and `['innerHTML']` are read. Dynamic keys and objects that are not DOM receivers stay quiet.
