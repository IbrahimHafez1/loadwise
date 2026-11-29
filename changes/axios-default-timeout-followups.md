---
section: Fixed
---

`http-call-without-timeout` follows Axios default timeouts more accurately, so these no longer report a limited request: helper writes to replaced `axios.defaults`, calls to empty helpers before setup, `Object.assign` through a defaults alias, hoisted handlers declared above the setup and uncalled functions in multi-variable declarations.
