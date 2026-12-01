---
section: Fixed
---

Webhook checks keep independent inserts visible after reads and recognize Drizzle conflict handling on the inserted event ID, and treat an atomic event claim with an empty-result early return as guarding later inserts.
