---
section: Changed
---

Security taint tracking follows request data through three more local shapes: elements appended to a local array with `push` or `unshift` before it is read (including values taken with `shift` or `pop`), getters on object literals and classes plus fields a class constructor assigns when the instance is created in the same function (`new Box(input).value`), and a nested function that returns a value captured from the call that created it (`const read = capture(input); read()`). A sanitized or constant value in the same shape stays clean.
