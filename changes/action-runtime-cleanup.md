---
section: Changed
---

Measure GitHub Action setup and scanning separately and remove the staged runtime after each run while keeping SARIF available for upload. SARIF upload and exit-code propagation now run only after a successful scan step, and not when the workflow is cancelled.
