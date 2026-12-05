import { fetchProfile, parseWebhook, mergeSettings, toEntity, type Settings } from './api/client.js';
import { runJobs, scheduleRetry } from './jobs/runner.js';
import { withLogging, type Middleware } from './api/middleware.js';
import * as retryPolicy from './jobs/retry-policy.js';

export const exported = {
  fetchProfile,
  parseWebhook,
  mergeSettings,
  toEntity,
  runJobs,
  scheduleRetry,
  withLogging,
  retryPolicy,
};
export type { Settings, Middleware };
