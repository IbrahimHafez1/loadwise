---
section: Added
---

Security rule `insecure-deserialization` (CWE-502) flags request data passed to deserializers that rebuild and run functions from their input: node-serialize `unserialize`, serialize-to-js `deserialize` and funcster `deepDeserialize`. node-serialize calls were reported as `code-injection` before and now report only under this rule. No fix: parse the input as data instead.
