import ts from 'typescript';
import type {
  CompilerOptions,
  DocumentRegistry,
  DocumentRegistryBucketKey,
  IScriptSnapshot,
  JSDocParsingMode,
  ScriptKind,
  ScriptTarget,
  SourceFile,
} from 'typescript';

// Bound the number of distinct compiler-settings buckets kept alive in the shared document registry
// so large monorepos with many different tsconfig settings do not accumulate unbounded ASTs.
const maxLiveRegistryKeys = 2;

interface AcquiredDocument {
  scriptKind: ScriptKind;
  impliedNodeFormat?: ReturnType<typeof ts.getImpliedNodeFormatForFile>;
  count: number;
}

interface SettingsBucket {
  settings: CompilerOptions;
  docs: Map<string, AcquiredDocument>;
}

interface SharedLibs {
  snapshots: Map<string, IScriptSnapshot>;
  acquire(
    filename: string,
    settings: CompilerOptions,
    snapshot: IScriptSnapshot,
    languageOptions: ScriptTarget | ts.CreateSourceFileOptions,
  ): SourceFile;
}

function createSharedLibs(docMode: JSDocParsingMode): SharedLibs {
  const registry: DocumentRegistry = ts.createDocumentRegistry(
    ts.sys.useCaseSensitiveFileNames,
    ts.sys.getCurrentDirectory(),
    docMode,
  );
  const snapshots = new Map<string, IScriptSnapshot>();
  const liveBuckets = new Map<DocumentRegistryBucketKey, SettingsBucket>();

  function evictOldestBucketIfNeeded(activeKey: DocumentRegistryBucketKey, settings: CompilerOptions): SettingsBucket {
    const existing = liveBuckets.get(activeKey);
    if (existing) {
      liveBuckets.delete(activeKey);
      liveBuckets.set(activeKey, existing);
      return existing;
    }
    while (liveBuckets.size >= maxLiveRegistryKeys) {
      const oldest = liveBuckets.entries().next().value;
      if (!oldest) break;
      const [oldestKey, bucket] = oldest;
      for (const [docPath, meta] of bucket.docs) {
        for (let i = 0; i < meta.count; i++) {
          registry.releaseDocument(docPath, bucket.settings, meta.scriptKind, meta.impliedNodeFormat);
        }
      }
      liveBuckets.delete(oldestKey);
    }
    const fresh: SettingsBucket = { settings, docs: new Map() };
    liveBuckets.set(activeKey, fresh);
    return fresh;
  }

  return {
    snapshots,
    acquire(filename, settings, snapshot, languageOptions) {
      const key = registry.getKeyForCompilationSettings(settings);
      const bucket = evictOldestBucketIfNeeded(key, settings);
      const impliedNodeFormat = typeof languageOptions === 'object' ? languageOptions.impliedNodeFormat : undefined;
      const prior = bucket.docs.get(filename);
      bucket.docs.set(filename, {
        scriptKind: ts.ScriptKind.TS,
        impliedNodeFormat,
        count: (prior?.count ?? 0) + 1,
      });
      return registry.acquireDocument(filename, settings, snapshot, ts.version, ts.ScriptKind.TS, languageOptions);
    },
  };
}

export { createSharedLibs };
export type { SharedLibs };
