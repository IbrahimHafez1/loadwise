---
id: committed-secret
title: committed-secret
description: "A tracked file contains a value that appears to be a credential."
checker: security
group: "Rules"
impact: critical
fixable: manual
---

## What it flags

A tracked file holds a credential: a non-placeholder value for a secret-looking key in a tracked `.env` file, or a high-confidence token format (AWS, GitHub, Slack, Stripe live, Google API key, private key block) in any tracked text file. Ignored `.env` files are never read, and the message shows only the key and a four-character prefix.

Tracked environment templates such as `.env.example` also report high-entropy credentials under secret-looking keys and in connection URLs. Placeholders, secret-manager references, short sample values and local default connection strings remain clean in templates.

A Google API key is contextual when a public-prefixed Firebase configuration variable such as `VITE_APP_FIREBASE_CONFIG` in a non-template env file contains JSON with a matching project ID, web app ID, and Firebase auth domain. Verify that the key is restricted to Firebase services. Other keys on the same line and keys in arbitrary source or JSON files retain their ordinary severity.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "committed-secret": "off" }
}
```
