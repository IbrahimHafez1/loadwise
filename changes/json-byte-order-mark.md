---
section: Fixed
---

A `package.json` saved with a UTF-8 byte order mark, as some Windows editors do, is now read everywhere loadwise reads one. Before, several checks treated it as unreadable: the `bcryptjs` to `bcrypt` site fix offered no edit, and the manifest checks behind reliability and security rules lost what it declares.
