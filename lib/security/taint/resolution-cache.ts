import type { Expression, Node } from 'typescript';
import type { TaintResult, TaintState } from '../../shared/types.js';

interface PendingResolution {
  kind: 'pending';
  depth: number;
  active: boolean;
  blockers?: Set<PendingResolution>;
}

type Resolution =
  | PendingResolution
  | { kind: 'blocked'; blockers: readonly PendingResolution[]; generation: number }
  | { kind: 'resolved'; value: TaintResult | undefined };

function recordBlocker(frame: PendingResolution | undefined, blocker: PendingResolution): void {
  // A dependency at this frame's own depth is a cycle internal to its resolution.
  if (frame && blocker.depth < frame.depth) (frame.blockers ??= new Set()).add(blocker);
}

type ResolveExpression = (expression: Expression, state: TaintState) => TaintResult | undefined;

function createResolutionCache(evaluate: ResolveExpression): ResolveExpression {
  const results = new Map<Expression, Map<string, Resolution>>();
  let current: PendingResolution | undefined;
  let generation = 0;
  const summaryFnIds = new WeakMap<Node, number>();
  let nextSummaryFnId = 1;
  function summaryFnId(fn: Node | undefined): string {
    if (!fn) return '';
    let id = summaryFnIds.get(fn);
    if (id === undefined) {
      id = nextSummaryFnId++;
      summaryFnIds.set(fn, id);
    }
    return String(id);
  }

  return (expression, state) => {
    const key = `${state.sinkKind}:${state.hops}:${summaryFnId(state.summary?.fn)}:${state.summary?.index ?? ''}`;
    let byKey = results.get(expression);
    if (!byKey) results.set(expression, (byKey = new Map()));
    const cached = byKey.get(key);
    if (cached?.kind === 'resolved') return cached.value;
    if (cached?.kind === 'pending') {
      recordBlocker(current, cached);
      return;
    }
    if (
      cached?.kind === 'blocked' &&
      cached.generation === generation &&
      cached.blockers.every((blocker) => blocker.active)
    ) {
      for (const blocker of cached.blockers) recordBlocker(current, blocker);
      return;
    }

    const outer = current;
    const frame: PendingResolution = { kind: 'pending', depth: (outer?.depth ?? -1) + 1, active: true };
    current = frame;
    byKey.set(key, frame);
    const startedGeneration = generation;
    try {
      const value = evaluate(expression, state);
      const blockers = frame.blockers;
      if (value) generation++;
      if (value || !blockers) {
        byKey.set(key, { kind: 'resolved', value });
      } else if (startedGeneration === generation) {
        // Another branch can reuse the miss while the exact dependencies are still blocked.
        // A newly resolved value can change a path that previously stopped at a cycle.
        byKey.set(key, { kind: 'blocked', blockers: [...blockers], generation });
      } else {
        byKey.delete(key);
      }
      if (blockers) for (const blocker of blockers) recordBlocker(outer, blocker);
      return value;
    } catch (error) {
      byKey.delete(key);
      throw error;
    } finally {
      frame.active = false;
      frame.blockers = undefined;
      current = outer;
    }
  };
}

export { createResolutionCache };
