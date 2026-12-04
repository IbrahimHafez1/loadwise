---
title: "Release signatures"
description: "Verify the Sigstore bundle attached to a Loadwise release."
---

Releases of Loadwise carry a Sigstore attestation bundle named `loadwise-<version>.sigstore.json`. Verify a download with the [GitHub CLI](https://cli.github.com/) 2.67.0 or later; earlier versions can exit with status 0 when no attestation matches the predicate type. Download the bundle from the release page, or with `gh release download <tag> --repo IbrahimHafez1/loadwise --pattern '*.sigstore.json'`.

## Releases published with signing

From 0.9.0, the release workflow built the editor packages (`loadwise-<version>-<platform>-<arch>.vsix`), and the bundle holds SLSA build provenance for them:

```sh
gh attestation verify loadwise-<version>-linux-x64.vsix --bundle loadwise-<version>.sigstore.json -R IbrahimHafez1/loadwise
```

These releases also carry `loadwise-<version>.intoto.jsonl`, which holds the same signed provenance as the bundle's DSSE envelope, one per line, in the layout SLSA tooling and OpenSSF Scorecard look for. Verify with the `.sigstore.json` bundle; the `.intoto.jsonl` file leaves out the certificate and transparency log entry needed to check the signature.

The bundle does not cover the npm package of these releases. The workflow publishes it with npm provenance instead, so check it in a project that installed it:

```sh
npm audit signatures
```

## Releases signed afterwards

Releases 0.6.0 to 0.8.0 were published before signing existed and were signed later by the **sign published release** workflow. That signature is weaker and says something different. It does not say the workflow built the files. It says the files were already public and matched the digest GitHub recorded for the asset, or the integrity the npm registry reports for that version, when the workflow ran. The predicate also records the tag and the commit it pointed to. Releases before 0.6.0 have no bundle.

Pass its predicate type, so a build-provenance bundle is not accepted in its place:

```sh
gh attestation verify loadwise-<version>-linux-x64.vsix --bundle loadwise-<version>.sigstore.json \
  -R IbrahimHafez1/loadwise \
  --predicate-type https://github.com/IbrahimHafez1/loadwise/blob/main/docs/release-signatures.md#v1
```

For the npm package, fetch the tarball first and verify that file:

```sh
npm pack loadwise@<version>
gh attestation verify loadwise-<version>.tgz --bundle loadwise-<version>.sigstore.json \
  -R IbrahimHafez1/loadwise \
  --predicate-type https://github.com/IbrahimHafez1/loadwise/blob/main/docs/release-signatures.md#v1
```
