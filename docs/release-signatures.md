---
title: "Release signatures"
description: "Verify the Sigstore bundle attached to a Loadwise release."
---

Releases of Loadwise carry a Sigstore attestation bundle named `loadwise-<version>.sigstore.json`. Verify a download with the [GitHub CLI](https://cli.github.com/) 2.67.0 or later; earlier versions can exit with status 0 when no attestation matches the predicate type. Download the bundle from the release page, or with `gh release download <tag> --repo IbrahimHafez1/loadwise --pattern '*.sigstore.json'`.

## Releases published with signing

The release workflow built the editor packages (`loadwise-<version>-<platform>-<arch>.vsix`), and the bundle holds SLSA build provenance for them:

```sh
gh attestation verify loadwise-<version>-linux-x64.vsix --bundle loadwise-<version>.sigstore.json -R IbrahimHafez1/loadwise
```

## Releases signed afterwards

Releases published before signing existed were signed later by the **sign published release** workflow. That signature is weaker and says something different. It does not say the workflow built the files. It says the files were already public and matched the digest GitHub recorded for the asset, or the integrity the npm registry reports for that version, when the workflow ran. The predicate also records the tag and the commit it pointed to.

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
