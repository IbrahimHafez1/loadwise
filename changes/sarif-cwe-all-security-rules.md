---
section: Changed
---

SARIF output now tags every security rule with its CWE ids (`external/cwe/cwe-NNN`), not only the injection, cross-site scripting, open redirect, request forgery and XML entity rules, so code scanning dashboards and benchmarks can group all security findings by weakness. A rule that reports two distinct weaknesses, such as `cookie-missing-security-flags` (CWE-1004 and CWE-614), carries both tags.
