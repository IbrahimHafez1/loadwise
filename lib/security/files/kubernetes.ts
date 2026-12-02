import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments, visit as visitYaml } from 'yaml';
import type { Document } from 'yaml';
import type { FileFinding } from '../types/file-finding.js';

const workloadPath: Readonly<Record<string, { group: string; path: string[] }>> = {
  Pod: { group: '', path: ['spec'] },
  ReplicationController: { group: '', path: ['spec', 'template', 'spec'] },
  Deployment: { group: 'apps', path: ['spec', 'template', 'spec'] },
  ReplicaSet: { group: 'apps', path: ['spec', 'template', 'spec'] },
  DaemonSet: { group: 'apps', path: ['spec', 'template', 'spec'] },
  StatefulSet: { group: 'apps', path: ['spec', 'template', 'spec'] },
  Job: { group: 'batch', path: ['spec', 'template', 'spec'] },
  CronJob: { group: 'batch', path: ['spec', 'jobTemplate', 'spec', 'template', 'spec'] },
};
const containers = ['containers', 'initContainers', 'ephemeralContainers'];
const kubernetesRule = 'kubernetes-privileged-container';
const helmMarker = /^\{\{\s*-?\s*(?:\.[\w$]|(?:include|template|if|with|range|end|else|define)\b)/;

function isKubernetesCandidate(text: string): boolean {
  return /(?:^|[\n{,])\s*["']?apiVersion["']?\s*:/.test(text) && /(?:^|[\n{,])\s*["']?kind["']?\s*:/.test(text);
}

function at(node: unknown, keys: readonly string[]): unknown {
  let current = node;
  for (const key of keys) {
    if (!isMap(current)) return undefined;
    current = current.get(key, true);
  }
  return current;
}

function mapValue(node: unknown, key: string): unknown {
  return isMap(node) ? node.get(key) : undefined;
}

function hasUnrenderedHelmMap(document: Document, text: string): boolean {
  let found = false;
  // Bare Helm actions can parse as nested flow maps. Restrict the check to YAML map tokens
  // so comments and quoted text elsewhere do not mask coverage.
  visitYaml(document, {
    Map(_key, node) {
      const range = node.range;
      if (range && text.startsWith('{{', range[0]) && helmMarker.test(text.slice(range[0], range[1]))) {
        found = true;
        return visitYaml.BREAK;
      }
    },
  });
  return found;
}

function isTemplatedValue(value: unknown): boolean {
  return typeof value === 'string' && helmMarker.test(value.trimStart());
}

function checkKubernetes(text: string): { findings: FileFinding[]; skipReason?: string } {
  if (!isKubernetesCandidate(text)) return { findings: [] };
  const lineCounter = new LineCounter();
  // Operate only on the parse tree. Alias expansion and construction of tagged objects are unnecessary.
  const documents = parseAllDocuments(text, { lineCounter, prettyErrors: false });
  const mayContainTemplate = text.includes('{{');
  const findings: FileFinding[] = [];
  let needsRendering = false;
  let hasInvalidDocument = false;
  function inspectPod(pod: unknown, kind: string): void {
    for (const group of containers) {
      const entries = at(pod, [group]);
      if (!isSeq(entries)) continue;
      for (const container of entries.items) {
        const privileged = at(container, ['securityContext', 'privileged']);
        if (!isScalar(privileged)) continue;
        if (isTemplatedValue(privileged.value)) needsRendering = true;
        if (privileged.value !== true || !privileged.range) continue;
        const { line, col } = lineCounter.linePos(privileged.range[0]);
        findings.push({
          ruleId: kubernetesRule,
          line,
          column: col,
          message: `A Kubernetes ${kind} ${group} entry explicitly requests privileged execution. Review its need for host privileges.`,
          contextualReason: 'Some node administration or infrastructure workloads require privileged containers.',
        });
      }
    }
  }
  function visit(node: unknown) {
    const kind = mapValue(node, 'kind');
    const version = mapValue(node, 'apiVersion');
    if (isTemplatedValue(kind) || isTemplatedValue(version)) needsRendering = true;
    if (typeof kind !== 'string' || typeof version !== 'string') return;
    if (kind === 'List' && version === 'v1') {
      const items = at(node, ['items']);
      if (isSeq(items)) for (const item of items.items) visit(item);
      return;
    }
    if (!Object.hasOwn(workloadPath, kind)) return;
    const definition = workloadPath[kind];
    if (version !== (definition.group ? definition.group + '/v1' : 'v1')) return;
    inspectPod(at(node, definition.path), kind);
  }
  for (const document of documents) {
    const templated = mayContainTemplate && hasUnrenderedHelmMap(document, text);
    needsRendering ||= templated;
    if (document.errors.length) hasInvalidDocument ||= !templated;
    else visit(document.contents);
  }
  const skipReason = [
    needsRendering && 'A Kubernetes template needs rendering before review.',
    hasInvalidDocument && 'A Kubernetes YAML document could not be parsed.',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    findings,
    ...(skipReason && { skipReason }),
  };
}

export { checkKubernetes, isKubernetesCandidate, kubernetesRule };
