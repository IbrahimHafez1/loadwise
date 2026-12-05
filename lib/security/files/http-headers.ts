// Response header checks shared by the web server and hosting configuration files. Only headers a
// file explicitly sets are judged; a missing header is not a finding.
import type { FileFinding } from '../types/file-finding.js';

const corsRule = 'config-cors-credentials-any-origin';
const unsafeHeaderRule = 'config-unsafe-security-header';

interface ConfiguredHeader {
  name: string;
  value: string;
  line: number;
  column?: number;
}

function headersNamed(headers: readonly ConfiguredHeader[], name: string) {
  return headers.filter((header) => header.name.toLowerCase() === name);
}

// script-src governs eval; default-src applies only when the policy has no script-src.
function scriptSourceAllowsEval(policy: string): boolean {
  const directives = new Map<string, string[]>();
  for (const directive of policy.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name && !directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources);
  }
  const sources = directives.get('script-src') ?? directives.get('default-src') ?? [];
  return sources.some((source) => source.toLowerCase() === "'unsafe-eval'");
}

function at(header: ConfiguredHeader) {
  return { line: header.line, ...(header.column !== undefined && { column: header.column }) };
}

// `isReflectedOrigin` recognises an origin copied from the request without validation, where the
// file format can express one (an Nginx `$http_origin`).
function checkConfiguredHeaders(
  headers: readonly ConfiguredHeader[],
  isReflectedOrigin?: (value: string) => boolean,
): FileFinding[] {
  const findings: FileFinding[] = [];
  const allowsCredentials = headersNamed(headers, 'access-control-allow-credentials').some(
    (header) => header.value.trim().toLowerCase() === 'true',
  );
  for (const origin of allowsCredentials ? headersNamed(headers, 'access-control-allow-origin') : []) {
    const value = origin.value.trim();
    if (value === '*') {
      findings.push({
        ruleId: corsRule,
        ...at(origin),
        message:
          'Access-Control-Allow-Origin: * is sent with Access-Control-Allow-Credentials: true. Browsers reject this pair, and echoing the request Origin to make it work would let any site read credentialed responses. List the trusted origins instead.',
      });
    } else if (isReflectedOrigin?.(value)) {
      findings.push({
        ruleId: corsRule,
        ...at(origin),
        message: `Access-Control-Allow-Origin echoes the request origin (${value}) with Access-Control-Allow-Credentials: true, so any site can read credentialed responses. Allow only listed origins, for example through a map.`,
      });
    }
  }
  const hasFrameAncestors = headersNamed(headers, 'content-security-policy').some((header) =>
    /(?:^|;)\s*frame-ancestors\b/i.test(header.value),
  );
  for (const frame of headersNamed(headers, 'x-frame-options')) {
    const value = frame.value.trim().toUpperCase();
    const ignored = value === 'ALLOWALL' || (value.startsWith('ALLOW-FROM') && !hasFrameAncestors);
    if (!ignored) continue;
    findings.push({
      ruleId: unsafeHeaderRule,
      ...at(frame),
      message: `X-Frame-Options is set to ${value.split(/\s/)[0]}, which browsers ignore, so the page has no framing protection. Use DENY, SAMEORIGIN or a CSP frame-ancestors directive.`,
    });
  }
  for (const policy of headersNamed(headers, 'content-security-policy')) {
    if (!scriptSourceAllowsEval(policy.value)) continue;
    findings.push({
      ruleId: unsafeHeaderRule,
      ...at(policy),
      message:
        "The Content-Security-Policy allows 'unsafe-eval' for scripts, so injected text can still run through eval, new Function or string timers. Remove it unless a dependency requires it.",
    });
  }
  return findings;
}

export { checkConfiguredHeaders };
export type { ConfiguredHeader };
