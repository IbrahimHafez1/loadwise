// Load checker dependencies only after the CLI has handled usage and version requests.
export async function dispatch(args: readonly string[], checkUsage: string): Promise<number> {
  const [command, ...rest] = args;
  if (command === 'perf') return (await import('../performance/cli.js')).main(rest);
  if (command === 'rel') return (await import('../reliability/cli.js')).main(rest);
  if (command === 'maint') return (await import('../maintainability/cli.js')).main(rest);
  if (command === 'sec') return (await import('../security/cli.js')).main(rest);
  if (command === 'a11y') return (await import('../accessibility/cli.js')).main(rest);
  if (command === 'fix') return (await import('./fix.js')).runFix(rest);
  return (await import('./check.js')).runCheck(command === 'check' ? rest : args, checkUsage);
}
