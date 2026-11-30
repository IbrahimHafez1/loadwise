// Copyable CLI examples target PowerShell on Windows and a POSIX shell elsewhere.
function quoteArgument(argument: string) {
  if (/^[a-z0-9_./:-][a-z0-9_./:@-]*$/i.test(argument)) return argument;
  // PowerShell also treats typographic single quotes as string delimiters.
  const escaped =
    process.platform === 'win32' ? argument.replaceAll(/['\u2018-\u201B]/g, "'$&") : argument.replaceAll("'", "'\\''");
  return "'" + escaped + "'";
}

// parseArgs treats a separate token starting with a dash as another option.
function optionArguments(flag: string, value: string): string[] {
  return value.startsWith('-') ? [`${flag}=${value}`] : [flag, value];
}

export { optionArguments, quoteArgument };
