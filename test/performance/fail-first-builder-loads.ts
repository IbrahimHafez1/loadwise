import type { ResolveHookSync } from 'node:module';

// Exercise a shared failed load and a separate bulk fix attempt before allowing recovery.
let failuresRemaining = 2;
export const resolve: ResolveHookSync = (specifier, context, nextResolve) => {
  if (specifier === './site-fixes/sync-calls.js' && failuresRemaining > 0) {
    failuresRemaining--;
    throw new Error('test-private-import-detail');
  }
  return nextResolve(specifier, context);
};
