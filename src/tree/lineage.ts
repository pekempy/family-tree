import type { GraphIndex } from './layout';

export interface LineageSide {
  /** Longest unbroken chain of generations in this direction (0 = none recorded). */
  generations: number;
  /** Distinct people in this direction. A relative reached by two routes counts once. */
  people: number;
}

export interface Lineage { above: LineageSide; below: LineageSide }

/**
 * How far a person's recorded family extends upwards (ancestors) and downwards (descendants).
 * Cousin marriages merge lines, so people are counted once while generations follow the longest chain.
 * A loop in bad data cannot hang it: a relative already on the current path is ignored.
 */
export function lineageOf(ix: GraphIndex, personId: string): Lineage {
  const parents = (id: string): string[] => {
    const out: string[] = [];
    for (const f of ix.childFams.get(id) ?? []) {
      if (f.h && f.h !== id && ix.people.has(f.h)) out.push(f.h);
      if (f.w && f.w !== id && ix.people.has(f.w)) out.push(f.w);
    }
    return out;
  };
  const children = (id: string): string[] => {
    const out: string[] = [];
    for (const f of ix.spouseFams.get(id) ?? []) for (const c of f.c) if (c !== id && ix.people.has(c)) out.push(c);
    return out;
  };
  return { above: side(personId, parents), below: side(personId, children) };
}

function side(start: string, next: (id: string) => string[]): LineageSide {
  const longest = new Map<string, number>();
  const onPath = new Set<string>();
  const depth = (id: string): number => {
    const known = longest.get(id);
    if (known !== undefined) return known;
    onPath.add(id);
    let best = 0;
    for (const n of next(id)) if (!onPath.has(n)) best = Math.max(best, 1 + depth(n));
    onPath.delete(id);
    longest.set(id, best);
    return best;
  };
  const generations = depth(start);

  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length) {
    for (const n of next(stack.pop()!)) if (!seen.has(n)) { seen.add(n); stack.push(n); }
  }
  return { generations, people: seen.size - 1 };
}
