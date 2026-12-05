export type Middleware = (request: Request, next: Function) => Promise<Response>; // expect: unsafe-wide-type

export type NextHandler = (request: Request) => Promise<Response>;

export function withLogging(handler: NextHandler): NextHandler {
  // clean: unsafe-wide-type
  return async (request) => {
    const started = Date.now();
    const response = await handler(request);
    const elapsed = Date.now() - started; // expect: unused-local-variable
    return response;
  };
}

export function describeMetadata(meta: Object): string {
  // expect: unsafe-wide-type
  return JSON.stringify(meta);
}

export function describeRecord(meta: Record<string, unknown>): string {
  // clean: unsafe-wide-type
  return JSON.stringify(meta);
}
