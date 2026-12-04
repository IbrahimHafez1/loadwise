---
section: Changed
---

**Breaking:** Reject unused numeric options for GraphQL depth and batching rules. Configure limits in the server and keep the rule levels in Loadwise. Remove `maxDepth` and `maxBatchSize` from global rules and file overrides before upgrading, since unsupported options stop configuration validation before scanning.
