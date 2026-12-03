import assert from 'node:assert/strict';
import test from 'node:test';
import { scanProjectFiles } from '../../lib/security/files/index.js';
import { checkKubernetes } from '../../lib/security/files/kubernetes.js';
import { tempProject } from '../shared/temp-project.js';

test('Kubernetes security review follows workload Pod specs and keeps unsupported templates visible', (context) => {
  const root = tempProject(context, {
    'workloads.yaml': [
      '# Documentation example: {{ .Values.preview }}',
      'apiVersion: apps/v1',
      'kind: Deployment',
      'metadata: { annotations: { example: "{{ .Values.preview }}" } }',
      'spec:',
      '  template:',
      '    spec:',
      '      initContainers:',
      '        - name: setup',
      '          securityContext: { privileged: true }',
      '      containers:',
      '        - name: main',
      '          securityContext: { privileged: "true" }',
      '---',
      'apiVersion: v1',
      'kind: Pod',
      'spec:',
      '  ephemeralContainers:',
      '    - name: inspect',
      '      securityContext:',
      '        privileged: true',
      '---',
      'apiVersion: vendor.example/v1',
      'kind: Deployment',
      'spec: { template: { spec: { containers: [{ securityContext: { privileged: true } }] } } }',
    ].join('\n'),
    'templates/pod.yaml': 'apiVersion: v1\nkind: Pod\nmetadata: {{ .Values.metadata }}\n',
  });
  const report = scanProjectFiles([root]);
  const findings = report.findings.filter(({ ruleId }) => ruleId === 'kubernetes-privileged-container');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [10, 21],
  );
  assert.ok(findings.every(({ contextualReason, fix }) => contextualReason && !fix));
  assert.equal(report.skippedFiles?.length, 1);
  assert.match(report.skippedFiles?.[0]?.reason ?? '', /template/i);
});

test('Kubernetes review keeps rendered documents when a sibling needs rendering', () => {
  const result = checkKubernetes(
    [
      '{{- if .Values.preview }}',
      'apiVersion: v1',
      'kind: Pod',
      '{{- end }}',
      '---',
      'apiVersion: v1',
      'kind: Pod',
      'spec: { containers: [{ securityContext: { privileged: true } }] }',
    ].join('\n'),
  );
  assert.deepEqual(
    result.findings.map(({ line }) => line),
    [8],
  );
  assert.match(result.skipReason ?? '', /template/i);
});
