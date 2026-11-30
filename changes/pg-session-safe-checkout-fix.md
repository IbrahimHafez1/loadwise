---
section: Fixed
---

Keep the PostgreSQL checkout-to-pool fix from returning a client to the pool when the query may depend on session state, including advisory locks and notification subscriptions.
