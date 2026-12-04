---
section: Fixed
---

`js-yaml-unsafe-schema` no longer goes silent when js-yaml is not installed: it judges the call as js-yaml 4 and reports an explicit `DEFAULT_SCHEMA.extend(...)` schema with the js-yaml-js-types aggregate, an API only version 4 has. Other forms still need the installed version.
