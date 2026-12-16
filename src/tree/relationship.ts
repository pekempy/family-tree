import type { Sex, TreeGraph } from '@shared/types';
import { indexOf, type GraphIndex } from './layout';

export type StepEdge = 'start' | 'parent' | 'child' | 'spouse' | 'altParent';

export interface RelationshipStep {
  personId: string;
  edge: StepEdge;
}

export interface Relationship {
  kind: 'self' | 'blood' | 'inlaw';
  label: string;
  steps: RelationshipStep[];
  up?: number;
  down?: number;
  spouseHops: number;
}

export interface RelationshipIndex {
  homeId: string;
  ix: GraphIndex;
  ids: string[];
  idToIdx: Map<string, number>;
  dist: Int32Array;
  prevState: Int32Array;
  prevEdge: Uint8Array;
}

const INF = 0x3fffffff;
const EDGE_START = 0;
const EDGE_PARENT = 1;
const EDGE_CHILD = 2;
const EDGE_SPOUSE = 3;
const EDGE_ALT_PARENT = 4;
const EDGE_NAMES: StepEdge[] = ['start', 'parent', 'child', 'spouse', 'altParent'];

const BLOOD_COST = 2;
const LINK_COST = 5;

const graphCache = new WeakMap<TreeGraph, Map<string, RelationshipIndex>>();

export function relationshipIndexOf(graph: TreeGraph, homeId: string): RelationshipIndex {
  let byHome = graphCache.get(graph);
  if (!byHome) graphCache.set(graph, byHome = new Map());
  let hit = byHome.get(homeId);
  if (!hit) {
    hit = buildRelationshipIndex(indexOf(graph), homeId);
    byHome.set(homeId, hit);
  }
  return hit;
}

export function buildRelationshipIndex(ix: GraphIndex, homeId: string): RelationshipIndex {
  const ids: string[] = [];
  const idToIdx = new Map<string, number>();
  for (const p of ix.graph.people) {
    idToIdx.set(p.id, ids.length);
    ids.push(p.id);
  }
  const n = ids.length;
  const states = n * 2;
  const dist = new Int32Array(states).fill(INF);
  const prevState = new Int32Array(states).fill(-1);
  const prevEdge = new Uint8Array(states);
  const prevFam = new Int32Array(states).fill(-1);

  const famIndex = new Map<string, number>();
  ix.graph.families.forEach((f, i) => famIndex.set(f.id, i));

  // Pre-build integer adjacency lists once so the search touches no Maps inside its inner loop.
  const parents: Array<Array<{ to: number; fam: number }>> = Array.from({ length: n }, () => []);
  const children: Array<Array<{ to: number; fam: number }>> = Array.from({ length: n }, () => []);
  const spouses: number[][] = Array.from({ length: n }, () => []);

  for (const f of ix.graph.families) {
    const fi = famIndex.get(f.id)!;
    const hi = f.h !== undefined ? idToIdx.get(f.h) : undefined;
    const wi = f.w !== undefined ? idToIdx.get(f.w) : undefined;
    if (hi !== undefined && wi !== undefined && hi !== wi) {
      spouses[hi].push(wi);
      spouses[wi].push(hi);
    }
    for (const cId of f.c) {
      const ci = idToIdx.get(cId);
      if (ci === undefined) continue;
      if (hi !== undefined && hi !== ci) {
        parents[ci].push({ to: hi, fam: fi });
        children[hi].push({ to: ci, fam: fi });
      }
      if (wi !== undefined && wi !== ci) {
        parents[ci].push({ to: wi, fam: fi });
        children[wi].push({ to: ci, fam: fi });
      }
    }
  }

  const startIdx = idToIdx.get(homeId);
  if (startIdx !== undefined) {
    // Bucket queue (Dial's algorithm) for small integer weights {2, 5}.
    const BUCKETS = LINK_COST + 1;
    const buckets: number[][] = Array.from({ length: BUCKETS }, () => []);
    const startState = startIdx * 2;
    dist[startState] = 0;
    prevEdge[startState] = EDGE_START;
    buckets[0].push(startState);
    let queued = 1;
    let curDist = 0;

    const relax = (from: number, to: number, cost: number, edge: number, fam: number) => {
      const nd = curDist + cost;
      if (nd >= dist[to]) return;
      dist[to] = nd;
      prevState[to] = from;
      prevEdge[to] = edge;
      prevFam[to] = fam;
      buckets[nd % BUCKETS].push(to);
      queued++;
    };

    while (queued > 0) {
      const b = buckets[curDist % BUCKETS];
      if (!b.length) { curDist++; continue; }
      const s = b.pop()!;
      queued--;
      if (dist[s] !== curDist) continue;
      const u = s >> 1;
      const phase = s & 1; // 0 = canUp (start / parent / spouse), 1 = downOnly (child)

      if (phase === 0) {
        for (const e of parents[u]) relax(s, e.to * 2, BLOOD_COST, EDGE_PARENT, e.fam);
      } else {
        // Cross into a separate parent family (e.g. adoptive) as a new non-blood segment.
        const cameFam = prevFam[s];
        for (const e of parents[u]) {
          if (e.fam !== cameFam) relax(s, e.to * 2, LINK_COST, EDGE_ALT_PARENT, e.fam);
        }
      }
      for (const e of children[u]) relax(s, e.to * 2 + 1, BLOOD_COST, EDGE_CHILD, e.fam);
      for (const sp of spouses[u]) relax(s, sp * 2, LINK_COST, EDGE_SPOUSE, -1);
    }
  }

  return { homeId, ix, ids, idToIdx, dist, prevState, prevEdge };
}

export function relationBetween(ix: GraphIndex, homeId: string, targetId: string): Relationship | null {
  return relationTo(buildRelationshipIndex(ix, homeId), targetId);
}

export function relationTo(index: RelationshipIndex, targetId: string): Relationship | null {
  if (targetId === index.homeId) {
    return { kind: 'self', label: 'Home person', steps: [{ personId: targetId, edge: 'start' }], spouseHops: 0 };
  }
  const tIdx = index.idToIdx.get(targetId);
  if (tIdx === undefined) return null;
  const d0 = index.dist[tIdx * 2];
  const d1 = index.dist[tIdx * 2 + 1];
  if (d0 === INF && d1 === INF) return null;

  let cur = d0 <= d1 ? tIdx * 2 : tIdx * 2 + 1;
  const rev: RelationshipStep[] = [];
  const limit = index.dist.length;
  for (let i = 0; cur >= 0 && i <= limit; i++) {
    rev.push({ personId: index.ids[cur >> 1], edge: EDGE_NAMES[index.prevEdge[cur]] });
    if (index.prevEdge[cur] === EDGE_START) break;
    cur = index.prevState[cur];
  }
  const steps = rev.reverse();
  if (steps.length < 2 || steps[0].personId !== index.homeId) return null;

  return describePath(index.ix, steps);
}

type Segment =
  | { kind: 'blood'; u: number; d: number; fromId: string; toId: string }
  | { kind: 'spouse'; fromId: string; toId: string };

function describePath(ix: GraphIndex, steps: RelationshipStep[]): Relationship {
  const segments: Segment[] = [];
  let spouseHops = 0;

  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1];
    const step = steps[i];
    const last = segments[segments.length - 1];

    if (step.edge === 'parent') {
      if (last?.kind === 'blood' && last.d === 0) {
        last.u++;
        last.toId = step.personId;
      } else {
        segments.push({ kind: 'blood', u: 1, d: 0, fromId: prev.personId, toId: step.personId });
      }
    } else if (step.edge === 'altParent') {
      segments.push({ kind: 'blood', u: 1, d: 0, fromId: prev.personId, toId: step.personId });
    } else if (step.edge === 'child') {
      if (last?.kind === 'blood') {
        last.d++;
        last.toId = step.personId;
      } else {
        segments.push({ kind: 'blood', u: 0, d: 1, fromId: prev.personId, toId: step.personId });
      }
    } else if (step.edge === 'spouse') {
      spouseHops++;
      segments.push({ kind: 'spouse', fromId: prev.personId, toId: step.personId });
    }
  }

  if (segments.length === 1 && segments[0].kind === 'blood') {
    const seg = segments[0];
    return {
      kind: 'blood',
      label: formatBlood(ix, seg),
      steps,
      up: seg.u,
      down: seg.d,
      spouseHops: 0,
    };
  }

  return {
    kind: 'inlaw',
    label: formatCompound(ix, segments),
    steps,
    spouseHops,
  };
}

function sexOf(ix: GraphIndex, id: string): Sex {
  return ix.people.get(id)?.x ?? 'U';
}

function gendered(sex: Sex, m: string, f: string, u: string): string {
  return sex === 'M' ? m : sex === 'F' ? f : u;
}

function greatPrefix(greats: number): string {
  if (greats <= 0) return '';
  if (greats === 1) return 'Great ';
  return `Great(x${greats}) `;
}

const ORDINAL_WORDS = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];

function ordinal(n: number): string {
  if (n >= 1 && n < ORDINAL_WORDS.length) return ORDINAL_WORDS[n];
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  return `${n}${mod10 === 1 ? 'st' : mod10 === 2 ? 'nd' : mod10 === 3 ? 'rd' : 'th'}`;
}

function removedSuffix(r: number): string {
  if (r <= 0) return '';
  if (r === 1) return ' once removed';
  if (r === 2) return ' twice removed';
  return ` ${r} times removed`;
}

function isHalfSibling(ix: GraphIndex, a: string, b: string): boolean {
  const parentsA = new Set<string>();
  const parentsB = new Set<string>();
  for (const f of ix.childFams.get(a) ?? []) {
    if (f.h) parentsA.add(f.h);
    if (f.w) parentsA.add(f.w);
  }
  for (const f of ix.childFams.get(b) ?? []) {
    if (f.h) parentsB.add(f.h);
    if (f.w) parentsB.add(f.w);
  }
  let shared = 0;
  for (const p of parentsA) if (parentsB.has(p)) shared++;
  if (shared !== 1) return false;
  return parentsA.size > 1 || parentsB.size > 1;
}

function formatBlood(ix: GraphIndex, seg: Extract<Segment, { kind: 'blood' }>): string {
  const { u, d, fromId, toId } = seg;
  const sex = sexOf(ix, toId);

  if (d === 0) {
    if (u === 1) return gendered(sex, 'Father', 'Mother', 'Parent');
    return `${greatPrefix(u - 2)}${gendered(sex, 'Grandfather', 'Grandmother', 'Grandparent')}`;
  }
  if (u === 0) {
    if (d === 1) return gendered(sex, 'Son', 'Daughter', 'Child');
    return `${greatPrefix(d - 2)}${gendered(sex, 'Grandson', 'Granddaughter', 'Grandchild')}`;
  }
  if (u === 1 && d === 1) {
    return isHalfSibling(ix, fromId, toId)
      ? gendered(sex, 'Half-brother', 'Half-sister', 'Half-sibling')
      : gendered(sex, 'Brother', 'Sister', 'Sibling');
  }
  if (d === 1) {
    return `${greatPrefix(u - 2)}${gendered(sex, 'Uncle', 'Aunt', 'Aunt/Uncle')}`;
  }
  if (u === 1) {
    return `${greatPrefix(d - 2)}${gendered(sex, 'Nephew', 'Niece', 'Niece/Nephew')}`;
  }
  const degree = Math.min(u, d) - 1;
  const removed = Math.abs(u - d);
  return `${ordinal(degree)} cousin${removedSuffix(removed)}`;
}

function formatSpouse(sex: Sex): string {
  return gendered(sex, 'Husband', 'Wife', 'Spouse');
}

function collapseBloodSpouse(ix: GraphIndex, b: Extract<Segment, { kind: 'blood' }>, s: Extract<Segment, { kind: 'spouse' }>, atStart: boolean, atEnd: boolean): string | null {
  const sex = sexOf(ix, s.toId);
  if (b.u === 1 && b.d === 0) return gendered(sex, 'Stepfather', 'Stepmother', 'Stepparent');
  if (atStart && b.u === 2 && b.d === 0) return gendered(sex, 'Step-grandfather', 'Step-grandmother', 'Step-grandparent');
  if (b.u === 0 && b.d === 1) return gendered(sex, 'Son-in-law', 'Daughter-in-law', 'Child-in-law');
  if (atStart && b.u === 0 && b.d === 2) return gendered(sex, 'Grandson-in-law', 'Granddaughter-in-law', 'Grandchild-in-law');
  if (b.u === 1 && b.d === 1) return gendered(sex, 'Brother-in-law', 'Sister-in-law', 'Sibling-in-law');
  if (atEnd && b.u >= 2 && b.d === 1) return `${greatPrefix(b.u - 2)}${gendered(sex, 'Uncle', 'Aunt', 'Aunt/Uncle')} (by marriage)`;
  return null;
}

function collapseSpouseBlood(ix: GraphIndex, b: Extract<Segment, { kind: 'blood' }>, atStart: boolean): string | null {
  const sex = sexOf(ix, b.toId);
  if (b.u === 1 && b.d === 0) return gendered(sex, 'Father-in-law', 'Mother-in-law', 'Parent-in-law');
  if (atStart && b.u >= 2 && b.d === 0) return `${greatPrefix(b.u - 2)}${gendered(sex, 'Grandfather-in-law', 'Grandmother-in-law', 'Grandparent-in-law')}`;
  if (b.u === 1 && b.d === 1) return gendered(sex, 'Brother-in-law', 'Sister-in-law', 'Sibling-in-law');
  if (b.u === 0 && b.d === 1) return gendered(sex, 'Stepson', 'Stepdaughter', 'Stepchild');
  if (atStart && b.u === 0 && b.d === 2) return gendered(sex, 'Step-grandson', 'Step-granddaughter', 'Step-grandchild');
  return null;
}

function formatCompound(ix: GraphIndex, segments: Segment[]): string {
  const parts: string[] = [];
  let i = 0;

  while (i < segments.length) {
    const a = segments[i];
    const b = segments[i + 1];
    const c = segments[i + 2];

    if (a.kind === 'blood' && a.u === 1 && a.d === 0 && b?.kind === 'spouse' && c?.kind === 'blood' && c.u === 0 && c.d === 1) {
      parts.push(gendered(sexOf(ix, c.toId), 'Stepbrother', 'Stepsister', 'Stepsibling'));
      i += 3;
      continue;
    }

    if (a.kind === 'blood' && b?.kind === 'spouse') {
      const collapsed = collapseBloodSpouse(ix, a, b, i === 0, i + 2 === segments.length);
      if (collapsed) {
        parts.push(collapsed);
        i += 2;
        continue;
      }
    }

    if (a.kind === 'spouse' && b?.kind === 'blood') {
      const collapsed = collapseSpouseBlood(ix, b, i === 0);
      if (collapsed) {
        parts.push(collapsed);
        i += 2;
        continue;
      }
    }

    if (a.kind === 'blood') {
      parts.push(formatBlood(ix, a));
    } else {
      const prevWasSpouse = i > 0 && segments[i - 1].kind === 'spouse';
      parts.push(prevWasSpouse ? 'Partner' : formatSpouse(sexOf(ix, a.toId)));
    }
    i++;
  }

  return parts.map((p, idx) => (idx === 0 ? p : p.toLowerCase())).join("'s ");
}
