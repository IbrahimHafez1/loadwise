---
section: Fixed
---

- Combined JSON reports identify accessibility checks that do not apply to a project without frontend sources. Agent verification accepts that skip and reports incomplete coverage when a checker fails or skips files.
- The native performance checker handles omitted elements in array destructuring when analyzing JSON serialization in callbacks.
