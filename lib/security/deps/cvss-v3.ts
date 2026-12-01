/** Scores of one CVSS metric group by metric letter, such as `N` for a network attack vector. */
type MetricWeights = Record<string, number>;

const attackVector: MetricWeights = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const attackComplexity: MetricWeights = { L: 0.77, H: 0.44 };
const userInteraction: MetricWeights = { N: 0.85, R: 0.62 };
const impactMetric: MetricWeights = { H: 0.56, L: 0.22, N: 0 };
const privilegesUnchanged: MetricWeights = { N: 0.85, L: 0.62, H: 0.27 };
const privilegesChanged: MetricWeights = { N: 0.85, L: 0.68, H: 0.5 };

// The weight of a metric letter, or undefined when the vector lacks the metric or uses an unknown
// letter.
function weightOf(weights: MetricWeights, letter: string | undefined): number | undefined {
  return letter === undefined ? undefined : weights[letter];
}

function isComplete(weights: (number | undefined)[]): weights is number[] {
  return weights.every((weight) => weight !== undefined);
}

function roundUp(value: number) {
  const scaled = Math.round(value * 100000);
  return scaled % 10000 === 0 ? scaled / 100000 : (Math.floor(scaled / 10000) + 1) / 10;
}

// CVSS v3.x base score from a vector such as 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'.
export function cvssV3BaseScore(vector: string): number | undefined {
  if (!/^CVSS:3\.[01]\//.test(vector)) return undefined;
  const metrics = Object.fromEntries(
    vector
      .split('/')
      .slice(1)
      .map((part): [string, string | undefined] => {
        const [metric, value] = part.split(':');
        return [metric, value];
      }),
  );
  if (metrics.S !== 'U' && metrics.S !== 'C') return undefined;
  const scopeChanged = metrics.S === 'C';
  const privileges = weightOf(scopeChanged ? privilegesChanged : privilegesUnchanged, metrics.PR);
  const parts = [
    weightOf(attackVector, metrics.AV),
    weightOf(attackComplexity, metrics.AC),
    privileges,
    weightOf(userInteraction, metrics.UI),
  ];
  const impacts = [
    weightOf(impactMetric, metrics.C),
    weightOf(impactMetric, metrics.I),
    weightOf(impactMetric, metrics.A),
  ];
  if (!isComplete(parts) || !isComplete(impacts)) return undefined;
  const impactSubScore = 1 - impacts.reduce((product, value) => product * (1 - value), 1);
  const impact = scopeChanged
    ? 7.52 * (impactSubScore - 0.029) - 3.25 * (impactSubScore - 0.02) ** 15
    : 6.42 * impactSubScore;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * parts.reduce((product, value) => product * value, 1);
  return roundUp(Math.min(scopeChanged ? 1.08 * (impact + exploitability) : impact + exploitability, 10));
}
