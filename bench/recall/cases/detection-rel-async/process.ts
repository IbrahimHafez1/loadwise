// Process-level handlers. Positives log and keep serving after an uncaught exception; negatives exit or rethrow.
const logger = {
  error: (...args: unknown[]) => console.error(...args),
  flush: (done: () => void) => setImmediate(done),
};

export function installHandlers(): void {
  process.on('uncaughtException', (error) => {
    // expect: uncaught-exception-continues
    logger.error('uncaught', error);
  });
}

export function installSafeHandlers(): void {
  process.on('uncaughtException', (error) => {
    // clean: uncaught-exception-continues
    logger.error('uncaught', error);
    logger.flush(() => process.exit(1));
  });
}

function reportCrash(error: Error): void {
  logger.error('crash', error.stack);
}

export function installNamedHandler(): void {
  process.once('uncaughtException', reportCrash); // expect: uncaught-exception-continues
}

export function installRethrowHandler(): void {
  process.on('uncaughtException', (error) => {
    // clean: uncaught-exception-continues
    logger.error('fatal', error);
    throw error;
  });
}
