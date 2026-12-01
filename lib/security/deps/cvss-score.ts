import { CVSS } from '@turingpointde/cvss.js';

// OSV's declared severity type and the vector must describe the same CVSS version.
export function cvssScore(type: string, vector: string): number | undefined {
  const v3 = type === 'CVSS_V3' && /^CVSS:3\.[01]\//.test(vector);
  const v4 = type === 'CVSS_V4' && vector.startsWith('CVSS:4.0/');
  if (!v3 && !v4) return undefined;
  try {
    return CVSS(vector).getScore();
  } catch {
    return undefined;
  }
}
