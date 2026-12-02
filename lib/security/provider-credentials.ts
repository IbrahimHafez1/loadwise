// Patterns for source literals and tracked files, with an ERE-safe body for the Git candidate scan.
// PostHog emits private keys with a base57 encoding of 35 bytes. Current production PyPI v2
// macaroons include the encoded location header and use a base64url body.
const formats = [
  { label: 'PostHog personal API key', body: 'phx_[2-9A-HJ-NP-Za-km-z]{48,49}' },
  { label: 'PostHog project secret key', body: 'phs_[2-9A-HJ-NP-Za-km-z]{48,49}' },
  { label: 'PyPI API token', body: 'pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{48,}={0,2}' },
];

const tokenBoundary = '[A-Za-z0-9_-]';
const providerCredentialMarker = /ph[xs]_|pypi-AgEIcHlwaS5vcmc/;
const repeatedProviderBody = /^([A-Za-z0-9_-]{2,16})\1{2,}={0,2}$/;
const providerCredentialFormats = formats.map(({ label, body }) => ({
  label,
  body,
  pattern: new RegExp(`(?<!${tokenBoundary})${body}(?!${tokenBoundary})`, 'g'),
  isPlaceholder: (match: string) =>
    /(?:example|sample|dummy|fake|your|changeme|redacted)|([A-Za-z0-9])\1{9}/i.test(match) ||
    repeatedProviderBody.test(match.replace(providerCredentialMarker, '')),
}));

function hasProviderCredential(text: string): boolean {
  return (
    providerCredentialMarker.test(text) &&
    providerCredentialFormats.some(({ pattern, isPlaceholder }) => {
      for (const [token] of text.matchAll(pattern)) {
        if (!isPlaceholder(token)) return true;
      }
      return false;
    })
  );
}

export { providerCredentialFormats, hasProviderCredential };
