// Resolves the severity and aliases of OSV advisory records.
import { fixedVersion } from './fixed-version.js';
import { cvssV3BaseScore } from './cvss-v3.js';
import { CVSS } from '@turingpointde/cvss.js';
import type { ImpactLevel } from '../../shared/types.js';
import type { OsvVulnerability } from '../types/osv-vulnerability.js';

const databaseSeverityLevels: Record<string, ImpactLevel> = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MODERATE: 'medium',
  MEDIUM: 'medium',
  LOW: 'low',
};
// Severity bands of the CVSS specification: 9.0 critical, 7.0 high, 4.0 medium, anything above 0
// low.
const cvssBands: readonly (readonly [minimum: number, level: ImpactLevel])[] = [
  [9, 'critical'],
  [7, 'high'],
  [4, 'medium'],
  [0.1, 'low'],
];

function levelForScore(score: number): ImpactLevel | undefined {
  return cvssBands.find(([minimum]) => score >= minimum)?.[1];
}

function cvssV4Score(vector: string): number | undefined {
  if (!vector.startsWith('CVSS:4.0/')) return undefined;
  try {
    return CVSS(vector).getScore();
  } catch {
    return undefined;
  }
}

function severityLevel(vulnerability: OsvVulnerability): ImpactLevel | undefined {
  const fromDatabase = databaseSeverityLevels[String(vulnerability.databaseSeverity).toUpperCase()];
  if (fromDatabase) return fromDatabase;
  if (!Array.isArray(vulnerability.severity)) return undefined;
  const levels: ImpactLevel[] = [];
  for (const entry of vulnerability.severity) {
    if (typeof entry?.score !== 'string' || typeof entry.type !== 'string') continue;
    let value: number | undefined;
    if (entry.type === 'CVSS_V4') value = cvssV4Score(entry.score);
    else if (entry.type.startsWith('CVSS_V3')) value = cvssV3BaseScore(entry.score);
    if (value !== undefined) levels.push(levelForScore(value) ?? 'low');
  }
  return highestSeverity(levels);
}

const severityRank: Record<ImpactLevel, number> = { critical: 3, high: 2, medium: 1, low: 0 };

function highestSeverity(levels: (ImpactLevel | undefined)[]): ImpactLevel | undefined {
  return levels.reduce<ImpactLevel | undefined>(
    (highest, level) => (level && (!highest || severityRank[level] > severityRank[highest]) ? level : highest),
    undefined,
  );
}

function advisoryIds({ id, aliases }: OsvVulnerability): string[] {
  if (!Array.isArray(aliases)) return [id];
  return [id, ...aliases.filter((alias) => typeof alias === 'string' && alias.trim().length > 0)];
}

// Two returned records can share an alias without that alias having its own returned record.
function advisoryGroups(vulnerabilities: OsvVulnerability[]): OsvVulnerability[][] {
  const byId = new Map<string, OsvVulnerability[]>();
  for (const record of vulnerabilities) {
    for (const id of advisoryIds(record)) {
      const matches = byId.get(id);
      if (matches) matches.push(record);
      else byId.set(id, [record]);
    }
  }
  function takeGroup(first: OsvVulnerability): OsvVulnerability[] {
    const members = new Set([first]);
    for (const member of members) {
      for (const id of advisoryIds(member)) {
        const matches = byId.get(id);
        if (!matches) continue;
        byId.delete(id);
        for (const match of matches) members.add(match);
      }
    }
    return [...members];
  }

  const groups: OsvVulnerability[][] = [];
  for (const record of vulnerabilities) {
    if (!byId.has(record.id)) continue;
    const group = takeGroup(record);
    group.sort(
      (left, right) =>
        Number(right.id.startsWith('GHSA-')) - Number(left.id.startsWith('GHSA-')) || left.id.localeCompare(right.id),
    );
    groups.push(group);
  }
  return groups.sort((left, right) => left[0].id.localeCompare(right[0].id));
}

export { severityLevel, highestSeverity, fixedVersion, advisoryGroups };
