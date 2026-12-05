import { registry } from './registry.js'; // expect: dependency-cycle

export interface Plugin {
  name: string;
  order: number;
}

export const auditPlugin: Plugin = { name: 'audit', order: registry.size };
