import { declaredInPackage } from '../schema/ts-helpers.js';
import type { PropertyAccessExpression } from 'typescript';
import type { PerformanceRuleContext } from '../../shared/types.js';

const searchClients = [
  { owner: 'Elasticsearch', packages: ['@elastic/elasticsearch'] },
  { owner: 'OpenSearch', packages: ['@opensearch-project/opensearch'] },
];

export function searchClientOwner(access: PropertyAccessExpression, context: PerformanceRuleContext) {
  return searchClients.find(
    ({ packages }) =>
      declaredInPackage(access, context.checker, packages) &&
      context.isPackageType(access.expression, packages, ['Client']),
  )?.owner;
}
