// Set on the checker runs the language server starts, so they skip work meant for terminal runs.
const editorScanVariable = 'LOADWISE_EDITOR_SCAN';
// Set by the language server when its incremental watcher reports security's source findings: the
// watcher adds the security pass, and `loadwise sec` then checks only the project files beside it.
const editorWatchSecurityVariable = 'LOADWISE_EDITOR_WATCH_SECURITY';

function isEditorScan(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[editorScanVariable] === '1';
}

function isEditorWatchSecurity(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[editorWatchSecurityVariable] === '1';
}

export { editorScanVariable, editorWatchSecurityVariable, isEditorScan, isEditorWatchSecurity };
