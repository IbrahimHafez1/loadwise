---
id: java-des-cipher
title: java-des-cipher
description: "A JCA Cipher factory explicitly selects DES."
checker: security
group: "Polyglot source checks"
impact: medium
fixable: manual
---

## What it flags

Reports a DES transformation at an explicitly qualified JCA factory or one supported by an unshadowed Cipher import. When the next statement initializes the same local cipher, the report distinguishes encryption from decryption. Observed decryption is contextual. When the mode is unavailable, the finding reports DES selection and asks you to verify how the cipher is used.

Legacy ciphertext migration may require retaining a decryption path while new writes use a different format. Review the data retention and compatibility requirements before changing the transformation. The rule leaves the ciphertext format and source unchanged.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{ "rules": { "java-des-cipher": "off" } }
```
