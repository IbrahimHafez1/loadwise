// `loadwise lsp`: the language server every editor uses. It runs the checkers on each workspace
// folder, publishes their findings as diagnostics, and offers hovers, fixes, dismissals and code
// lenses over the Language Server Protocol on stdin and stdout.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliEntryPath, packageManifest } from '../shared/package-root.js';
import type { Finding } from '../shared/types.js';
import {
  CodeActionKind,
  CodeLensRefreshRequest,
  DidChangeConfigurationNotification,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  RegistrationRequest,
  TextDocumentSyncKind,
  TextDocuments,
  UnregistrationRequest,
  createConnection,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import type {
  ClientCapabilities,
  Connection,
  Diagnostic,
  FileEvent,
  InitializeParams,
  InitializeResult,
  TextDocumentPositionParams,
  WorkDoneProgressServerReporter,
  WorkspaceFolder,
} from 'vscode-languageserver/node';
import { applyFixAction, codeActions, codeLenses, commands, fixAllKind } from './actions.js';
import { buildDiagnostics, findingFixIsApplied, hoverFor, inlayHints } from './diagnostics.js';
import { inlineFix, suggestFix } from './inline-fix.js';
import { createDismissals } from './dismissals.js';
import { createEditorDocument, readDiskDocument } from './editor-document.js';
import { createScanSession, explicitProject } from './scan-session.js';
import { createProjectWatches } from './project-watches.js';
import { classifyChange, watchedGlobs } from './workspace-files.js';
import { runCommand } from './server-commands.js';
import { fileKey, filenameOf, isRealPathInside, readEditorSnapshotText } from './workspace-paths.js';
import { isPathInsideOrEqual } from '../shared/system/path-inside.js';
import type { PublishedFinding } from './diagnostics.js';
import type { EditorDocument } from './editor-document.js';
import type { FixWorkspace } from './fix-edits.js';
import type { LoadwiseSettings, ScanSession } from './scan-session.js';
import type { Dismissals } from './types/dismissal.js';
import { isRecord } from '../shared/system/is-record.js';
import { toPosixPath } from '../shared/system/posix-path.js';

/** One workspace folder: its scans, dismissals and the diagnostics last built from them. */
export interface FolderState {
  root: string;
  uri: string;
  name: string;
  session: ScanSession;
  dismissals: Dismissals;
  entries: PublishedFinding[];
  /** The folder's own settings, read with workspace/configuration. */
  folderSettings: Partial<LoadwiseSettings>;
}

/** What the command handlers need from the running server. */
export interface ServerContext {
  connection: Connection;
  folders(): Iterable<FolderState>;
  hasFolder(folder: FolderState): boolean;
  scanWorkspace(): Promise<void>;
  folderFor(filename: string): FolderState | undefined;
  entriesFor(uri: string): PublishedFinding[];
  fixWorkspace(): FixWorkspace;
  republishAll(): void;
}

const usage = 'Usage: loadwise lsp [--stdio]';
const severities = new Set(['default', 'error', 'warning', 'information', 'hint']);
const defaultSettings: LoadwiseSettings = {
  enabled: true,
  project: '',
  cli: '',
  severity: 'default',
  codeLens: true,
  inlineRecommendations: true,
  useProjectCheckers: false,
};
// Only these change what the checkers report; severity and code lenses only change how it is shown.
const scanSettingNames = ['enabled', 'project', 'cli', 'useProjectCheckers'] as const;

function settingsFrom(value: unknown): Partial<LoadwiseSettings> {
  const section = isRecord(value) && isRecord(value.loadwise) ? value.loadwise : value;
  if (!isRecord(section)) return {};
  const settings: Partial<LoadwiseSettings> = {};
  if (typeof section.enabled === 'boolean') settings.enabled = section.enabled;
  if (typeof section.project === 'string') settings.project = section.project;
  if (typeof section.cli === 'string') settings.cli = section.cli;
  if (typeof section.severity === 'string' && severities.has(section.severity)) settings.severity = section.severity;
  if (typeof section.codeLens === 'boolean') settings.codeLens = section.codeLens;
  if (typeof section.tabAutofix === 'boolean') settings.tabAutofix = section.tabAutofix;
  if (typeof section.inlineRecommendations === 'boolean')
    settings.inlineRecommendations = section.inlineRecommendations;
  if (typeof section.useProjectCheckers === 'boolean') settings.useProjectCheckers = section.useProjectCheckers;
  return settings;
}

function scanSettingsKey(settings: LoadwiseSettings): string {
  return JSON.stringify(scanSettingNames.map((name) => settings[name]));
}

// A parent folder and a folder nested in it both report the nested files. One diagnostic is shown
// for each, taken from the deepest folder, whose settings and dismissals own the file.
function findingKey({ uri, diagnostic, anchor }: PublishedFinding): string {
  return JSON.stringify([uri, diagnostic.source, diagnostic.code, diagnostic.range, anchor.message]);
}

function uniqueFindings(entries: Iterable<PublishedFinding>): PublishedFinding[] {
  const unique = new Map<string, PublishedFinding>();
  for (const entry of entries) {
    const key = findingKey(entry);
    if (!unique.has(key)) unique.set(key, entry);
  }
  return [...unique.values()];
}

function parseArguments(args: readonly string[]): void {
  // Editors pass the transport flag; the parent process id is read by the protocol library itself.
  const unknown = args.filter((arg) => arg !== '--stdio' && !arg.startsWith('--clientProcessId'));
  if (unknown.length) throw new Error(usage);
}

function serverCapabilities(clientCapabilities: ClientCapabilities): InitializeResult['capabilities'] {
  return {
    textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Incremental, save: { includeText: false } },
    hoverProvider: true,
    codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix, fixAllKind] },
    codeLensProvider: { resolveProvider: false },
    inlayHintProvider: true,
    ...(clientCapabilities.textDocument?.inlineCompletion
      ? { inlineCompletionProvider: true }
      : { completionProvider: {} }),
    executeCommandProvider: { commands: Object.values(commands) },
    workspace: { workspaceFolders: { supported: true, changeNotifications: true } },
  };
}

function startServer(connection: Connection): void {
  const documents = new TextDocuments(TextDocument);
  let openSnapshots = new WeakMap<TextDocument, EditorDocument>();
  const openUris = new Map<string, string[]>();
  const savedVersions = new Map<string, number>();
  const pendingDiskChecks = new Map<string, number>();
  const folders = new Map<string, FolderState>();
  // The latest workspace/configuration request per folder; an older answer arriving later is dropped.
  const settingsRequests = new Map<FolderState, { promise: Promise<void>; resolve(): void }>();
  const inheritedPolicyWatches = new Map<FolderState, Map<string, object>>();
  const watchMethod = DidChangeWatchedFilesNotification.type.method;
  const projectWatches = createProjectWatches({
    register: (id, globPattern) =>
      connection.sendRequest(RegistrationRequest.type, {
        registrations: [{ id, method: watchMethod, registerOptions: { watchers: [{ globPattern }] } }],
      }),
    unregister: (id) =>
      connection.sendRequest(UnregistrationRequest.type, { unregisterations: [{ id, method: watchMethod }] }),
    logError: (message) => connection.console.error(message),
  });
  const published = new Map<string, string>();
  let capabilities: ClientCapabilities = {};
  let initialSettings: Partial<LoadwiseSettings> = {};
  let pushedSettings: Partial<LoadwiseSettings> = {};
  let progress: WorkDoneProgressServerReporter | undefined;
  let progressStarting = false;
  let disposed = false;

  function settingsFor(folder: FolderState): LoadwiseSettings {
    return { ...defaultSettings, ...initialSettings, ...pushedSettings, ...folder.folderSettings };
  }
  function documentFor(filename: string): EditorDocument | undefined {
    const key = fileKey(filename);
    const uri = openUris.get(key)?.at(-1);
    const open = uri === undefined ? undefined : documents.get(uri);
    if (!open) return readDiskDocument(filename);
    const previous = openSnapshots.get(open);
    const dirty = savedVersions.get(open.uri) !== open.version;
    if (previous?.version === open.version && previous.isDirty === dirty) return previous;
    const text = open.getText();
    const initialVersion = pendingDiskChecks.get(open.uri);
    if (initialVersion !== undefined) {
      pendingDiskChecks.delete(open.uri);
      if (initialVersion === open.version) {
        const owner = folderFor(filename);
        const saved = owner && isRealPathInside(owner.root, filename) ? readDiskDocument(filename) : undefined;
        if (saved?.getText() === text) savedVersions.set(open.uri, initialVersion);
      }
    }
    const snapshot = createEditorDocument(filename, text, {
      languageId: open.languageId,
      version: open.version,
      isDirty: savedVersions.get(open.uri) !== open.version,
    });
    openSnapshots.set(open, snapshot);
    return snapshot;
  }
  function uriFor(filename: string): string {
    return openUris.get(fileKey(filename))?.at(-1) ?? pathToFileURL(filename).href;
  }
  function deepestFirst(): FolderState[] {
    return [...folders.values()].sort((left, right) => right.root.length - left.root.length);
  }
  /** Every folder that contains the file, the deepest first. */
  function foldersFor(filename: string): FolderState[] {
    return deepestFirst().filter((folder) => isPathInsideOrEqual(folder.root, filename));
  }
  function folderFor(filename: string): FolderState | undefined {
    return foldersFor(filename)[0];
  }
  const appliedInBuffer = new WeakSet<PublishedFinding>();
  // A folder with loadwise.enabled off also hides what an enclosing folder reports for its files.
  function visibleFindings(entries: Iterable<PublishedFinding>): PublishedFinding[] {
    return uniqueFindings(entries).filter((entry) => {
      const owner = folderFor(entry.filename);
      return !appliedInBuffer.has(entry) && (!owner || settingsFor(owner).enabled);
    });
  }
  function entriesFor(uri: string): PublishedFinding[] {
    const filename = filenameOf(uri);
    if (filename === undefined) return [];
    const key = fileKey(filename);
    return visibleFindings(
      deepestFirst().flatMap((folder) => folder.entries.filter((entry) => fileKey(entry.filename) === key)),
    );
  }
  function snapshotText(filename: string, maximumBytes: number): string | undefined {
    const uri = openUris.get(fileKey(filename))?.at(-1);
    const open = uri === undefined ? undefined : documents.get(uri);
    return readEditorSnapshotText(open?.getText(), filename, maximumBytes);
  }

  function fixWorkspace(): FixWorkspace {
    const workspaceEdit = capabilities.workspace?.workspaceEdit;
    const supportsDocumentChanges = workspaceEdit?.documentChanges === true;
    return {
      documentFor,
      snapshotText,
      uriFor,
      keyOf: fileKey,
      supportsDocumentChanges,
      failureHandling: workspaceEdit?.failureHandling,
      canCreateFiles: supportsDocumentChanges && Boolean(workspaceEdit?.resourceOperations?.includes('create')),
    };
  }

  // Folders finish their checkers at different times, so refreshes asked for while any folder is
  // still scanning wait and go out once, after the last one finishes, for the final combined view.
  let presentationRefreshPending = false;
  function anyFolderScanning(): boolean {
    return [...folders.values()].some((folder) => folder.session.isScanning());
  }
  function flushPresentationRefresh(): void {
    if (!presentationRefreshPending || anyFolderScanning()) return;
    presentationRefreshPending = false;
    if (capabilities.workspace?.codeLens?.refreshSupport)
      connection.sendRequest(CodeLensRefreshRequest.type).catch(() => {});
    if (capabilities.workspace?.inlayHint?.refreshSupport) connection.languages.inlayHint.refresh().catch(() => {});
  }
  function refreshEditorPresentation(): void {
    presentationRefreshPending = true;
    flushPresentationRefresh();
  }
  // Unchanged files are not resent, and files whose findings are gone get an empty list.
  function sendDiagnostics(): void {
    const next = new Map<string, Diagnostic[]>();
    for (const entry of visibleFindings(deepestFirst().flatMap((folder) => folder.entries))) {
      const list = next.get(entry.uri);
      if (list) list.push(entry.diagnostic);
      else next.set(entry.uri, [entry.diagnostic]);
    }
    for (const uri of published.keys()) {
      if (next.has(uri)) continue;
      published.delete(uri);
      connection.sendDiagnostics({ uri, diagnostics: [] }).catch(() => {});
    }
    for (const [uri, diagnostics] of next) {
      const text = JSON.stringify(diagnostics);
      if (published.get(uri) === text) continue;
      published.set(uri, text);
      connection.sendDiagnostics({ uri, diagnostics }).catch(() => {});
    }
    refreshEditorPresentation();
  }
  const maxDirtySnapshotBytes = 4 * 1024 * 1024;
  function rebuildEntries(folder: FolderState, changedFile?: string): boolean {
    const sourceKey = (finding: Finding) =>
      fileKey(path.resolve(folder.root, typeof finding.file === 'string' ? finding.file : 'package.json'));
    let reports = [...folder.session.reports()];
    let retained: PublishedFinding[] = [];
    if (changedFile !== undefined) {
      const changedKey = fileKey(changedFile);
      const affected = new Set([changedKey]);
      // Related diagnostic ranges also depend on the open buffer of the changed file.
      const refersToChange = (finding: Finding) =>
        Array.isArray(finding.related) &&
        finding.related.some(
          (item: unknown) =>
            isRecord(item) &&
            typeof item.file === 'string' &&
            fileKey(path.resolve(folder.root, item.file)) === changedKey,
        );
      for (const { findings } of reports) {
        for (const finding of findings.filter(refersToChange)) affected.add(sourceKey(finding));
      }
      reports = reports.map((report) => ({
        ...report,
        findings: report.findings.filter((finding) => affected.has(sourceKey(finding))),
      }));
      retained = folder.entries.filter((entry) => !affected.has(fileKey(entry.filename)));
      if (retained.length === folder.entries.length && reports.every((report) => !report.findings.length)) return false;
    }
    const settings = settingsFor(folder);
    // One read per file for the whole report, however many findings it has.
    const read = new Map<string, EditorDocument | undefined>();
    const cachedDocumentFor = (filename: string) => {
      const key = fileKey(filename);
      if (!read.has(key)) read.set(key, documentFor(filename));
      return read.get(key);
    };
    const saved = new Map<string, EditorDocument | undefined>();
    const savedDocumentFor = (filename: string) => {
      const key = fileKey(filename);
      if (!saved.has(key)) saved.set(key, readDiskDocument(filename, maxDirtySnapshotBytes));
      return saved.get(key);
    };
    const rebuilt = reports.flatMap(({ source, findings }) =>
      buildDiagnostics(folder.root, source, findings, {
        // A nested folder's own dismissal file decides for its files.
        isDismissed: (entry) => (folderFor(entry.file) ?? folder).dismissals.has(entry),
        severity: settings.severity,
        severityFor: (filename) => settingsFor(folderFor(filename) ?? folder).severity,
        documentFor: cachedDocumentFor,
        savedDocumentFor,
        uriFor,
      }),
    );
    for (const entry of rebuilt) {
      if (entry.anchor.fix && findingFixIsApplied(entry, cachedDocumentFor(entry.filename))) appliedInBuffer.add(entry);
    }
    folder.entries = retained.concat(rebuilt);
    return true;
  }
  function republish(folder: FolderState): void {
    rebuildEntries(folder);
    sendDiagnostics();
  }
  function republishAll(): void {
    for (const folder of folders.values()) rebuildEntries(folder);
    sendDiagnostics();
  }
  function republishDocument(filename: string): void {
    let changed = false;
    for (const folder of foldersFor(filename)) {
      if (rebuildEntries(folder, filename)) changed = true;
    }
    if (changed) sendDiagnostics();
  }

  function updateProgress(): void {
    flushPresentationRefresh();
    const scanning = anyFolderScanning();
    if (!scanning && progress) {
      progress.done();
      progress = undefined;
    }
    if (!scanning || progress || progressStarting) return;
    progressStarting = true;
    connection.window.createWorkDoneProgress().then(
      (reporter) => {
        progressStarting = false;
        progress = reporter;
        reporter.begin('Loadwise', undefined, 'Scanning');
        updateProgress();
      },
      () => {
        progressStarting = false;
      },
    );
  }

  async function pullSettings(folder: FolderState): Promise<void> {
    if (!capabilities.workspace?.configuration) return;
    const pending = Promise.withResolvers<void>();
    settingsRequests.get(folder)?.resolve();
    settingsRequests.set(folder, pending);
    try {
      const settings = await connection.workspace.getConfiguration({ scopeUri: folder.uri, section: 'loadwise' });
      if (settingsRequests.get(folder) === pending) folder.folderSettings = settingsFrom(settings);
    } catch (error: unknown) {
      connection.console.error('Could not read the loadwise settings: ' + String(error));
    } finally {
      if (settingsRequests.get(folder) === pending) settingsRequests.delete(folder);
      pending.resolve();
    }
  }
  function hasFolder(folder: FolderState): boolean {
    return folders.get(fileKey(folder.root)) === folder;
  }

  async function scanWorkspace(): Promise<void> {
    const remaining = new Set(folders.values());
    for (const folder of remaining) folder.dismissals.reload();
    republishAll();
    while (remaining.size) {
      for (const folder of remaining) {
        if (!hasFolder(folder)) {
          remaining.delete(folder);
          continue;
        }
        const ready = () => !settingsRequests.has(folder);
        if (ready() && (await folder.session.scanNow(ready))) remaining.delete(folder);
      }
      // Keep the scans serial, but only wait for settings after serving every ready folder.
      if (remaining.size) await Promise.race([...remaining].map((folder) => settingsRequests.get(folder)?.promise));
    }
  }

  function updateProjectWatch(folder: FolderState): void {
    const watch = capabilities.workspace?.didChangeWatchedFiles;
    if (!watch?.dynamicRegistration || !hasFolder(folder)) return;
    const project = explicitProject(folder.root, settingsFor(folder).project);
    const pattern = toPosixPath(project).replaceAll(/[?*[\]{}]/g, '[$&]');
    const choice =
      project && pattern
        ? { project, pattern: watch.relativePatternSupport ? { baseUri: folder.uri, pattern } : '**/' + pattern }
        : undefined;
    projectWatches.update(folder, choice, () => folder.session.schedule({ restart: true }));
  }
  function updateInheritedPolicyWatches(folder: FolderState, filenames: readonly string[]): void {
    if (!hasFolder(folder)) return;
    const next = new Map(filenames.map((filename) => [fileKey(filename), filename]));
    const owners = inheritedPolicyWatches.get(folder) ?? new Map<string, object>();
    for (const [key, owner] of owners) {
      if (next.has(key)) continue;
      projectWatches.remove(owner);
      owners.delete(key);
    }
    const watch = capabilities.workspace?.didChangeWatchedFiles;
    for (const [key, filename] of next) {
      if (owners.has(key)) continue;
      const owner = {};
      owners.set(key, owner);
      if (!watch?.dynamicRegistration) continue;
      const pattern = toPosixPath(watch.relativePatternSupport ? path.basename(filename) : filename).replaceAll(
        /[?*[\]{}]/g,
        '[$&]',
      );
      projectWatches.update(
        owner,
        {
          project: filename,
          pattern: watch.relativePatternSupport
            ? { baseUri: pathToFileURL(path.dirname(filename)).href, pattern }
            : pattern,
        },
        () => folder.session.schedule({ restart: true }),
      );
    }
    if (owners.size) inheritedPolicyWatches.set(folder, owners);
    else inheritedPolicyWatches.delete(folder);
  }
  async function addFolder({ uri, name }: WorkspaceFolder): Promise<void> {
    const root = filenameOf(uri);
    if (root === undefined || folders.has(fileKey(root)) || disposed) return;
    const folder: FolderState = {
      root,
      uri,
      name,
      dismissals: createDismissals(root, { onProblem: (message) => connection.console.error(message) }),
      entries: [],
      folderSettings: {},
      session: createScanSession({
        root,
        name,
        defaultCli: cliEntryPath,
        settings: () => settingsFor(folder),
        log: (text) => connection.console.info(text),
        logError: (text) => connection.console.error(text),
        onPolicyFiles: (filenames) => updateInheritedPolicyWatches(folder, filenames),
        onReports: () => {
          openSnapshots = new WeakMap();
          republish(folder);
        },
        onStatus: updateProgress,
      }),
    };
    folders.set(fileKey(root), folder);
    await pullSettings(folder);
    if (!hasFolder(folder)) return;
    updateProjectWatch(folder);
    // A nested folder takes over the dismissals and the enabled setting of its files from the
    // folders around it.
    republishAll();
    folder.session.schedule();
  }
  function removeFolder({ uri }: WorkspaceFolder): void {
    const root = filenameOf(uri);
    const folder = root === undefined ? undefined : folders.get(fileKey(root));
    if (!folder || root === undefined) return;
    folder.session.dispose();
    projectWatches.remove(folder);
    updateInheritedPolicyWatches(folder, []);
    folders.delete(fileKey(root));
    settingsRequests.get(folder)?.resolve();
    settingsRequests.delete(folder);
    // The enclosing folders own its files again, with their own dismissals and settings.
    republishAll();
    updateProgress();
  }
  function disposeAll(): void {
    disposed = true;
    for (const folder of folders.values()) folder.session.dispose();
    folders.clear();
    inheritedPolicyWatches.clear();
    for (const pending of settingsRequests.values()) pending.resolve();
    settingsRequests.clear();
  }

  // Groups the changes of one notification, so each folder rescans once. A file inside nested
  // folders changes the scans of each of them.
  function filesChanged(
    changes: readonly { filename: string; type: FileChangeType }[],
    saved?: { knownExisting: boolean },
  ): void {
    const knownExisting = saved?.knownExisting ?? true;
    const touched = new Map<
      FolderState,
      { restart: boolean; filesAddedOrRemoved: boolean; savedSource?: string; sourceEditsOnly: boolean }
    >();
    let dismissalsChanged = false;
    for (const { filename, type } of changes) {
      const key = fileKey(filename);
      const affected = new Set(foldersFor(filename));
      for (const [folder, watches] of inheritedPolicyWatches) {
        if (watches.has(key)) affected.add(folder);
      }
      for (const folder of affected) {
        const kind = inheritedPolicyWatches.get(folder)?.has(key)
          ? 'config'
          : classifyChange(folder.root, filename, settingsFor(folder).project, type === FileChangeType.Deleted);
        if (kind === 'ignored') continue;
        if (kind === 'dismissals') {
          folder.dismissals.reload();
          dismissalsChanged = true;
          continue;
        }
        const flags = touched.get(folder) ?? { restart: false, filesAddedOrRemoved: false, sourceEditsOnly: true };
        touched.set(folder, flags);
        flags.restart ||= kind === 'config';
        flags.filesAddedOrRemoved ||= type !== FileChangeType.Changed;
        if (saved && kind === 'source') flags.savedSource = filename;
        flags.sourceEditsOnly &&=
          knownExisting &&
          type === FileChangeType.Changed &&
          kind === 'source' &&
          /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(filename);
      }
    }
    // A nested folder's dismissals also hide its files' findings from the parent folder.
    if (dismissalsChanged) republishAll();
    for (const [folder, options] of touched) folder.session.schedule(options);
  }
  function watchedFileEvents(events: readonly FileEvent[]): { filename: string; type: FileChangeType }[] {
    return events.flatMap(({ uri, type }) => {
      const filename = filenameOf(uri);
      return filename === undefined ? [] : [{ filename, type }];
    });
  }

  // Editors can restore unsaved buffers. Check the unchanged initial version against disk when a
  // finding needs it, so opening an unrelated document does not read it again.
  function documentOpened(document: TextDocument): void {
    const filename = filenameOf(document.uri);
    if (filename === undefined) return;
    const key = fileKey(filename);
    const aliases = openUris.get(key) ?? [];
    openUris.set(key, [...aliases.filter((uri) => uri !== document.uri), document.uri]);
    pendingDiskChecks.set(document.uri, document.version);
    savedVersions.delete(document.uri);
    republishDocument(filename);
  }
  function documentClosed(uri: string): void {
    const filename = filenameOf(uri);
    if (filename === undefined) return;
    const key = fileKey(filename);
    const aliases = openUris.get(key) ?? [];
    const remaining = aliases.filter((open) => open !== uri);
    if (remaining.length) openUris.set(key, remaining);
    else openUris.delete(key);
    pendingDiskChecks.delete(uri);
    savedVersions.delete(uri);
    if (aliases.at(-1) === uri) republishDocument(filename);
  }

  const context: ServerContext = {
    connection,
    folders: () => folders.values(),
    hasFolder,
    scanWorkspace,
    folderFor,
    entriesFor,
    fixWorkspace,
    // A dismissal in a nested folder also hides the finding the parent folder reports.
    republishAll,
  };

  connection.onInitialize((params: InitializeParams): InitializeResult => {
    capabilities = params.capabilities;
    initialSettings = settingsFrom(params.initializationOptions);
    const legacyRoot = params.rootPath && path.isAbsolute(params.rootPath) ? params.rootPath : undefined;
    const rootUri = params.rootUri ?? (legacyRoot && pathToFileURL(legacyRoot).href);
    const rootFilename = rootUri ? filenameOf(rootUri) : undefined;
    const rootFolder = rootUri && rootFilename ? [{ uri: rootUri, name: path.basename(rootFilename) }] : [];
    const initialFolders = params.workspaceFolders ?? rootFolder;
    connection.onInitialized(async () => {
      // A client that advertises dynamic registration can still refuse it; the folders are scanned either way.
      if (capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration) {
        void connection.client
          .register(DidChangeWatchedFilesNotification.type, {
            watchers: watchedGlobs.map((globPattern) => ({ globPattern })),
          })
          .catch((error: unknown) => connection.console.error('Could not watch files: ' + String(error)));
      }
      if (capabilities.workspace?.didChangeConfiguration?.dynamicRegistration) {
        void connection.client
          .register(DidChangeConfigurationNotification.type, { section: 'loadwise' })
          .catch((error: unknown) =>
            connection.console.error('Could not watch the loadwise settings: ' + String(error)),
          );
      }
      if (capabilities.workspace?.workspaceFolders) {
        connection.workspace.onDidChangeWorkspaceFolders(({ added, removed }) => {
          removed.forEach(removeFolder);
          for (const folder of added) void addFolder(folder);
        });
      }
      await Promise.all(initialFolders.map(addFolder));
    });
    return {
      capabilities: serverCapabilities(capabilities),
      serverInfo: { name: 'loadwise', version: packageManifest.version },
    };
  });

  documents.onDidOpen(({ document }) => documentOpened(document));
  documents.onDidClose(({ document }) => documentClosed(document.uri));
  documents.onDidChangeContent(({ document }) => {
    const filename = filenameOf(document.uri);
    if (filename === undefined || openUris.get(fileKey(filename))?.at(-1) !== document.uri) return;
    const key = fileKey(filename);
    const candidates = foldersFor(filename).flatMap((folder) =>
      folder.entries.filter((entry) => entry.anchor.fix && fileKey(entry.filename) === key),
    );
    if (!candidates.length) return;
    const snapshot = documentFor(filename);
    let changed = false;
    for (const entry of candidates) {
      const applied = findingFixIsApplied(entry, snapshot);
      if (applied === appliedInBuffer.has(entry)) continue;
      if (applied) appliedInBuffer.add(entry);
      else appliedInBuffer.delete(entry);
      changed = true;
    }
    if (changed) sendDiagnostics();
  });
  documents.onDidSave(({ document }) => {
    const filename = filenameOf(document.uri);
    if (filename === undefined) return;
    // Another alias of the file may hold different text, so its saved record no longer matches disk.
    for (const alias of openUris.get(fileKey(filename)) ?? []) {
      if (alias === document.uri) continue;
      pendingDiskChecks.delete(alias);
      savedVersions.delete(alias);
    }
    const knownExisting = savedVersions.has(document.uri);
    pendingDiskChecks.delete(document.uri);
    savedVersions.set(document.uri, document.version);
    filesChanged([{ filename, type: FileChangeType.Changed }], { knownExisting });
  });
  connection.onDidChangeWatchedFiles(({ changes }) => filesChanged(watchedFileEvents(changes)));
  connection.onDidChangeConfiguration(async ({ settings }) => {
    const scanSettings = new Map([...folders.values()].map((folder) => [folder, scanSettingsKey(settingsFor(folder))]));
    if (settings !== null && settings !== undefined) pushedSettings = settingsFrom(settings);
    await Promise.all([...folders.values()].map(pullSettings));
    republishAll();
    for (const folder of folders.values()) {
      updateProjectWatch(folder);
      const previous = scanSettings.get(folder);
      // A folder added while the settings were read scans on its own.
      if (previous !== undefined && previous !== scanSettingsKey(settingsFor(folder))) {
        folder.session.schedule({ restart: true });
      }
    }
  });

  connection.onHover(({ textDocument, position }) => {
    const findings = entriesFor(textDocument.uri);
    if (!findings.length) return null;
    const filename = filenameOf(textDocument.uri);
    const document = filename === undefined ? undefined : documentFor(filename);
    if (!document) return null;
    const folder = folderFor(document.filename);
    if (!folder) return null;
    const hover = hoverFor(document, findings, position, folder.root);
    return hover ? { contents: { kind: 'markdown', value: hover.markdown }, range: hover.range } : null;
  });
  connection.onCodeAction((params) => codeActions(entriesFor(params.textDocument.uri), params, fixWorkspace()));
  connection.languages.inlayHint.on(({ textDocument, range }) => {
    const findings = entriesFor(textDocument.uri);
    if (!findings.length) return [];
    const folder = folderFor(findings[0].filename);
    if (!folder || settingsFor(folder).inlineRecommendations === false) return [];
    const document = documentFor(findings[0].filename);
    if (!document) return [];
    const workspace = fixWorkspace();
    const canApplyWithTab =
      settingsFor(folder).tabAutofix === true
        ? (entry: PublishedFinding) => {
            if (!entry.anchor.fix) return false;
            const action = applyFixAction(entry, entry.anchor.fix, workspace);
            return Boolean(action.edit || action.command?.command === commands.applyFix);
          }
        : undefined;
    return inlayHints(document, findings, range, folder.root, canApplyWithTab);
  });
  function completionFix({ textDocument, position }: TextDocumentPositionParams) {
    const open = documents.get(textDocument.uri);
    if (!open || (savedVersions.get(open.uri) !== open.version && pendingDiskChecks.get(open.uri) !== open.version))
      return;
    const findings = entriesFor(textDocument.uri);
    if (!findings.length) return;
    const folder = folderFor(findings[0].filename);
    if (!folder || settingsFor(folder).inlineRecommendations === false) return;
    const document = documentFor(findings[0].filename);
    return document && inlineFix(document, findings, position);
  }
  connection.languages.inlineCompletion.on((params) => {
    const fix = params.context.selectedCompletionInfo ? undefined : completionFix(params);
    return fix ? [fix] : [];
  });
  connection.onCompletion((params) => {
    const fix = capabilities.textDocument?.inlineCompletion ? undefined : completionFix(params);
    return fix ? [suggestFix(fix)] : [];
  });
  connection.onCodeLens(({ textDocument }) => {
    const filename = filenameOf(textDocument.uri);
    const folder = filename === undefined ? undefined : folderFor(filename);
    if (!folder || !settingsFor(folder).codeLens) return [];
    return codeLenses(entriesFor(textDocument.uri), textDocument.uri);
  });
  connection.onExecuteCommand(({ command, arguments: commandArguments }) =>
    runCommand(context, command, commandArguments ?? []),
  );

  connection.onShutdown(() => {
    // The protocol is still open here, so unregister watches before dropping their handles.
    projectWatches.stop();
    disposeAll();
  });
  function closeAll(): void {
    projectWatches.close();
    disposeAll();
  }
  connection.onExit(closeAll);
  // The protocol library exits the process when the editor goes away; the checkers must not outlive it.
  process.on('exit', closeAll);
  documents.listen(connection);
  connection.listen();
}

function runLanguageServer(args: readonly string[]): number {
  parseArguments(args);
  startServer(createConnection(process.stdin, process.stdout));
  return 0;
}

export { runLanguageServer };
