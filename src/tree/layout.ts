import { hierarchy, tree as d3tree } from 'd3-hierarchy';
import type { GraphFamily, GraphPerson, TreeGraph } from '@shared/types';

/** Card geometry in world units. Cards never rotate: horizontal charts just swap the layout axes. */
export const CARD_W = 224;
export const CARD_H = 84;
const GAP_SIB = 26; // gap between sibling units along the spread axis
const GAP_COUPLE = 14; // gap between partners inside a unit
const GAP_GEN = 64; // vertical charts: gap between generations (extent of the depth axis between cards)
const GAP_GEN_H = 96; // horizontal charts

/** How a condensed focus chart folds branches. */
export interface Condense {
  /** Generations of descendants drawn before the rest fold into a badge. */
  descGenerations: number;
  /** Generations of ancestors drawn before the rest fold into a badge. */
  ancGenerations: number;
  spacing: 'tight' | 'normal';
  /** Opening a badge reveals the whole branch instead of one generation. */
  openWhole: boolean;
}
export const DEFAULT_CONDENSE: Condense = { descGenerations: 2, ancGenerations: 3, spacing: 'tight', openWhole: false };
export const BADGE_W = 58;
export const BADGE_H = 22;

/** Palette slots: ancestor lines use the first few, descendant lines the rest. */
export const BRANCH_COUNT = 10;
const ANC_BRANCHES = 4;

export type Orientation = 'vertical' | 'horizontal';
/** Depth value that means "no limit". */
export const ALL_GENERATIONS = 13;

export interface LayoutParams {
  /** null = whole forest (all lines of descent, side by side). */
  rootId: string | null;
  ancestorDepth: number; // 0 = none
  descendantDepth: number; // 0 = none, ALL_GENERATIONS = unlimited
  orientation: Orientation;
  /** Focus charts: fold far branches into "+N" badges and tighten spacing. */
  condensed?: Condense;
  /** Colour each ancestor line (from the grandparents) and each child's line of descent. */
  branches?: boolean;
  /** Folded branches the user has expanded, keyed by `d:<id>` (descendants) or `a:<id>` (ancestors). */
  open?: ReadonlySet<string>;
  /** Filter ancestors to a single grandparent line (person id of one of the focal person's grandparents). */
  ancestorLineId?: string | null;
}

export interface LayoutNode {
  id: string;
  p: GraphPerson;
  x: number; // centre, world units
  y: number;
  /** Already drawn elsewhere in this chart (pedigree collapse / cousin marriage). */
  dup: boolean;
  /** Partner who married in (not the blood descendant the unit was built around). */
  spouse: boolean;
  /** Relative generation: 0 = root generation, negative = ancestors. */
  gen: number;
  /** A folded branch behind this person: `count` people are hidden until `key` is opened. */
  more?: { key: string; count: number };
  /** Palette slot of the line this person belongs to; undefined = not on a coloured branch. */
  branch?: number;
}

/** The person a coloured branch starts from, for the legend. */
export interface BranchRoot { branch: number; personId: string; up: boolean }

/** One grandparent ancestor line for a focal person, in stable left-to-right palette order. */
export interface AncestorLineOption {
  personId: string;
  parentId: string;
  role: string;
  branch: number;
}

export interface EdgeGroup { branch: number; start: number; end: number }

export interface Layout {
  nodes: LayoutNode[];
  /** person id -> preferred node index (first non-duplicate occurrence). */
  byId: Map<string, number>;
  /** Flat [x1,y1,x2,y2,...] parent/child connector segments, grouped by branch (see edgeGroups). */
  edges: Float32Array;
  /** Ranges of `edges` sharing a branch; branch -1 = uncoloured. */
  edgeGroups: EdgeGroup[];
  branches: BranchRoot[];
  /** Flat segments linking partners. */
  coupleEdges: Float32Array;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  params: LayoutParams;
}

// ------------------------------------------------------------------ index

export interface GraphIndex {
  graph: TreeGraph;
  people: Map<string, GraphPerson>;
  /** Families in which the person is a spouse, ordered chronologically. */
  spouseFams: Map<string, GraphFamily[]>;
  /** Families in which the person is a child. */
  childFams: Map<string, GraphFamily[]>;
  /** People with no known parents. */
  roots: string[];
}

export function buildIndex(graph: TreeGraph): GraphIndex {
  const people = new Map<string, GraphPerson>();
  for (const p of graph.people) people.set(p.id, p);
  const spouseFams = new Map<string, GraphFamily[]>();
  const childFams = new Map<string, GraphFamily[]>();
  const push = (m: Map<string, GraphFamily[]>, k: string, f: GraphFamily) => {
    const a = m.get(k);
    if (a) a.push(f); else m.set(k, [f]);
  };
  for (const f of graph.families) {
    if (f.h && people.has(f.h)) push(spouseFams, f.h, f);
    if (f.w && people.has(f.w)) push(spouseFams, f.w, f);
    for (const c of f.c) if (people.has(c)) push(childFams, c, f);
  }
  // Chronological marriages: marriage year, else earliest child's birth year.
  const key = (f: GraphFamily) => {
    if (f.my) return f.my;
    let y = Infinity;
    for (const c of f.c) { const b = people.get(c)?.b; if (b !== undefined && b < y) y = b; }
    return y;
  };
  for (const fams of spouseFams.values()) if (fams.length > 1) fams.sort((a, b) => key(a) - key(b));
  const roots: string[] = [];
  for (const p of graph.people) {
    const cf = childFams.get(p.id);
    if (!cf || !cf.some((f) => (f.h && people.has(f.h)) || (f.w && people.has(f.w)))) roots.push(p.id);
  }
  return { graph, people, spouseFams, childFams, roots };
}

const indexCache = new WeakMap<TreeGraph, GraphIndex>();
/** buildIndex, memoised per graph object so the chart and the person drawer share one index. */
export function indexOf(graph: TreeGraph): GraphIndex {
  let ix = indexCache.get(graph);
  if (!ix) { ix = buildIndex(graph); indexCache.set(graph, ix); }
  return ix;
}

/** Parent families (with at least one known parent) of a person. */
function parentFamily(ix: GraphIndex, pid: string): GraphFamily | undefined {
  const cf = ix.childFams.get(pid);
  if (!cf) return undefined;
  return cf.find((f) => (f.h && ix.people.has(f.h)) || (f.w && ix.people.has(f.w)));
}

interface BranchPalette { next: number; roots: BranchRoot[]; up: boolean }

function nextBranch(pal: BranchPalette, personId: string): number {
  const i = pal.next++;
  const branch = pal.up ? i % ANC_BRANCHES : ANC_BRANCHES + (i % (BRANCH_COUNT - ANC_BRANCHES));
  pal.roots.push({ branch, personId, up: pal.up });
  return branch;
}

/** Horizontal bus between a parent anchor and its children: each stretch takes the colour of the child it leads to. */
function busSegments(a0: number, kids: { a: number; br: number }[], emit: (br: number, from: number, to: number) => void) {
  const right = kids.filter((k) => k.a > a0).sort((x, y) => x.a - y.a);
  const left = kids.filter((k) => k.a < a0).sort((x, y) => y.a - x.a);
  for (const side of [right, left]) {
    let prev = a0;
    for (const k of side) { emit(k.br, prev, k.a); prev = k.a; }
  }
}

/** Distinct descendants within `levels` generations. */
function countBelow(ix: GraphIndex, pid: string, levels: number): number {
  const seen = new Set([pid]);
  let frontier = [pid];
  for (let l = 0; l < levels && frontier.length; l++) {
    const next: string[] = [];
    for (const id of frontier) for (const f of ix.spouseFams.get(id) ?? []) for (const c of f.c) {
      if (ix.people.has(c) && !seen.has(c)) { seen.add(c); next.push(c); }
    }
    frontier = next;
  }
  return seen.size - 1;
}

/** Distinct ancestors within `levels` generations. */
function countAbove(ix: GraphIndex, pid: string, levels: number): number {
  const seen = new Set([pid]);
  let frontier = [pid];
  for (let l = 0; l < levels && frontier.length; l++) {
    const next: string[] = [];
    for (const id of frontier) {
      const f = parentFamily(ix, id);
      if (!f) continue;
      for (const parent of [f.h, f.w]) if (parent && ix.people.has(parent) && !seen.has(parent)) { seen.add(parent); next.push(parent); }
    }
    frontier = next;
  }
  return seen.size - 1;
}

/** Where a folded-branch badge sits: straddling the card edge that faces the hidden branch. */
export function badgeCenter(n: LayoutNode, orientation: Orientation): { x: number; y: number } {
  const dir = n.gen < 0 ? -1 : 1;
  return orientation === 'horizontal'
    ? { x: n.x + dir * CARD_W / 2, y: n.y }
    : { x: n.x, y: n.y + dir * CARD_H / 2 };
}

// ------------------------------------------------------------------ descendant units

interface Member { id: string; dup: boolean; spouse: boolean; off: number }
interface Anchor { fam: GraphFamily; off: number }
interface Unit {
  primary: string;
  members: Member[];
  anchors: Anchor[];
  /** Children units paired with the anchor index they hang from. */
  children: Unit[];
  childAnchor: number[];
  width: number;
  /** Offset of the primary card centre from the unit centre. */
  primaryOff: number;
  depth: number;
  /** Position of the unit centre along the spread axis (assigned by d3). */
  a: number;
  dupPrimary: boolean;
  virtual?: boolean;
  more?: { key: string; count: number };
  branch?: number;
}

interface BuildCtx {
  ix: GraphIndex;
  placed: Set<string>;
  expanded: Set<string>;
  maxDepth: number;
  sa: number;
  gapCouple: number;
  condense: Condense | null;
  open: ReadonlySet<string>;
}

/** `forced`: an ancestor branch was opened with `openWhole`, so nothing below it folds. */
function makeUnit(pid: string, depth: number, ctx: BuildCtx, dupPrimary = false, expandKids = true, forced = false): Unit {
  const { ix, placed, sa } = ctx;
  const gapCouple = ctx.gapCouple;
  placed.add(pid);
  // A ghost (person already drawn elsewhere) is a single card; partners and children appear at the main occurrence.
  const fams = dupPrimary ? [] : ix.spouseFams.get(pid) ?? [];
  // Members laid out [..., left2, left1, primary, right1, right2, ...]; male partner starts left of female primary.
  const primarySex = ix.people.get(pid)?.x ?? 'U';
  let firstSide: -1 | 1 = 1;
  for (const f of fams) {
    const other = f.h === pid ? f.w : f.h;
    if (other && ix.people.has(other) && other !== pid) {
      const otherSex = ix.people.get(other)!.x;
      if ((primarySex === 'F' && otherSex !== 'F') || (primarySex !== 'M' && otherSex === 'M')) firstSide = -1;
      break;
    }
  }
  const left: Member[] = [];
  const right: Member[] = [];
  const famSide: { fam: GraphFamily; side: -1 | 1; partner?: Member }[] = [];
  let n = 0;
  for (const f of fams) {
    const other = f.h === pid ? f.w : f.h;
    let partner: Member | undefined;
    if (other && ix.people.has(other) && other !== pid) {
      const side: -1 | 1 = n % 2 === 0 ? firstSide : (firstSide === 1 ? -1 : 1);
      partner = { id: other, dup: placed.has(other), spouse: true, off: 0 };
      placed.add(other);
      (side === 1 ? right : left).push(partner);
      famSide.push({ fam: f, side, partner });
      n++;
    } else {
      famSide.push({ fam: f, side: 1 });
    }
  }
  const ordered: Member[] = [...left.reverse(), { id: pid, dup: dupPrimary, spouse: false, off: 0 }, ...right];
  const pitch = sa + gapCouple;
  const width = ordered.length * sa + (ordered.length - 1) * gapCouple;
  ordered.forEach((m, i) => { m.off = -width / 2 + sa / 2 + i * pitch; });
  const primaryOff = ordered.find((m) => m.id === pid && !m.spouse)!.off;

  const anchors: Anchor[] = famSide.map(({ fam, partner }) => ({
    fam,
    off: partner ? (primaryOff + partner.off) / 2 : primaryOff,
  }));
  const unit: Unit = { primary: pid, members: ordered, anchors, children: [], childAnchor: [], width, primaryOff, depth, a: 0, dupPrimary };

  const key = `d:${pid}`;
  const opened = forced || ctx.open.has(key);
  if (expandKids && depth < ctx.maxDepth && ctx.condense && depth >= ctx.condense.descGenerations && !opened) {
    const count = countBelow(ix, pid, ctx.maxDepth - depth);
    if (count > 0) unit.more = { key, count };
  } else if (expandKids && depth < ctx.maxDepth) {
    // Order families left -> right so child subtrees sit under their own couple.
    const order = anchors.map((a, i) => i).sort((i, j) => anchors[i].off - anchors[j].off);
    for (const ai of order) {
      const fam = anchors[ai].fam;
      if (ctx.expanded.has(fam.id)) continue;
      ctx.expanded.add(fam.id);
      for (const cid of fam.c) {
        if (!ix.people.has(cid)) continue;
        const child = placed.has(cid) ? makeUnit(cid, depth + 1, ctx, true, false) : makeUnit(cid, depth + 1, ctx, false, true, !!ctx.condense?.openWhole && opened);
        unit.children.push(child);
        unit.childAnchor.push(ai);
      }
    }
  }
  return unit;
}

function countDescendants(ix: GraphIndex, pid: string, memo: Map<string, number>, stack: Set<string>): number {
  const hit = memo.get(pid);
  if (hit !== undefined) return hit;
  if (stack.has(pid)) return 0;
  stack.add(pid);
  let n = 1;
  for (const f of ix.spouseFams.get(pid) ?? []) for (const c of f.c) n += countDescendants(ix, c, memo, stack);
  stack.delete(pid);
  memo.set(pid, n);
  return n;
}

// ------------------------------------------------------------------ ancestors

interface AncNode { id: string; gen: number; parents: AncNode[]; a: number; dup: boolean; more?: { key: string; count: number }; branch?: number }

interface AncCtx {
  fold?: { condense: Condense; open: ReadonlySet<string> };
  gpBranches?: ReadonlyMap<string, number>;
  filter?: { parentId: string; grandparentId: string };
}

function orderedParents(ix: GraphIndex, f: GraphFamily, pid: string): string[] {
  const list = [f.h, f.w].filter((p): p is string => !!p && p !== pid && ix.people.has(p));
  if (list.length === 2) {
    const a = ix.people.get(list[0])!.x;
    const b = ix.people.get(list[1])!.x;
    if ((a === 'F' && b !== 'F') || (a !== 'M' && b === 'M')) return [list[1], list[0]];
  }
  return list;
}

/** Lists each grandparent ancestor line of `rootId` in male-left order with stable branch colour slots. */
export function ancestorLinesFor(ix: GraphIndex, rootId: string | null): AncestorLineOption[] {
  if (!rootId || !ix.people.has(rootId)) return [];
  const pf = parentFamily(ix, rootId);
  if (!pf) return [];
  const out: AncestorLineOption[] = [];
  let idx = 0;
  for (const parent of orderedParents(ix, pf, rootId)) {
    const pSex = ix.people.get(parent)?.x ?? 'U';
    const side = pSex === 'M' ? 'Paternal' : pSex === 'F' ? 'Maternal' : '';
    const gpf = parentFamily(ix, parent);
    if (!gpf) continue;
    for (const gp of orderedParents(ix, gpf, parent)) {
      const gpSex = ix.people.get(gp)?.x ?? 'U';
      const gpWord = gpSex === 'M' ? 'grandfather' : gpSex === 'F' ? 'grandmother' : 'grandparent';
      out.push({
        personId: gp,
        parentId: parent,
        role: side ? `${side} ${gpWord}` : 'Grandparent',
        branch: idx % ANC_BRANCHES,
      });
      idx++;
    }
  }
  return out;
}

function makeAnc(ix: GraphIndex, pid: string, gen: number, maxGen: number, seen: Set<string>, ac: AncCtx, forced = false, branch?: number): AncNode {
  const fold = ac.fold;
  const node: AncNode = { id: pid, gen, parents: [], a: 0, dup: seen.has(pid), branch };
  seen.add(pid);
  if (gen < maxGen) {
    const f = parentFamily(ix, pid);
    const key = `a:${pid}`;
    const opened = forced || !!fold?.open.has(key);
    if (f && fold && !node.dup && gen >= fold.condense.ancGenerations && !opened) {
      const count = countAbove(ix, pid, maxGen - gen);
      if (count > 0) node.more = { key, count };
    } else if (f) {
      const whole = !!fold?.condense.openWhole && opened;
      for (const parent of orderedParents(ix, f, pid)) {
        if (ac.filter) {
          if (gen === 0 && parent !== ac.filter.parentId) continue;
          if (gen === 1 && parent !== ac.filter.grandparentId) continue;
        }
        // Grandparents start the coloured lines; everyone above them inherits.
        const br = gen + 1 === 2 ? ac.gpBranches?.get(parent) : gen + 1 > 2 ? branch : undefined;
        node.parents.push(makeAnc(ix, parent, gen + 1, maxGen, seen, ac, whole, br));
      }
    }
  }
  return node;
}

/**
 * The founder line of a person: of all parentless ancestors reachable from them (including themselves),
 * the one with the most descendants. Gives a descendant chart that contains the person.
 */
export function autoRootFor(ix: GraphIndex, focusId: string | null): string | null {
  if (!focusId || !ix.people.has(focusId)) return ix.roots[0] ?? null;
  const memo = new Map<string, number>();
  const stack = new Set<string>();
  const seen = new Set([focusId]);
  const queue = [focusId];
  let best: string | null = null;
  let bestCount = -1;
  while (queue.length) {
    const pid = queue.pop()!;
    const f = parentFamily(ix, pid);
    const parents = f ? [f.h, f.w].filter((x): x is string => !!x && ix.people.has(x) && !seen.has(x)) : [];
    if (!f) {
      const n = countDescendants(ix, pid, memo, stack);
      if (n > bestCount) { best = pid; bestCount = n; }
    }
    for (const x of parents) { seen.add(x); queue.push(x); }
  }
  return best ?? focusId;
}

// ------------------------------------------------------------------ main entry

export function computeLayout(ix: GraphIndex, params: LayoutParams): Layout {
  const horizontal = params.orientation === 'horizontal';
  // sa = card extent along the spread axis, sb = along the depth axis.
  const sa = horizontal ? CARD_H : CARD_W;
  const sb = horizontal ? CARD_W : CARD_H;
  const condense = params.condensed ?? null;
  const tight = condense?.spacing === 'tight';
  const open: ReadonlySet<string> = params.open ?? new Set();
  const genGap = tight ? (horizontal ? 64 : 40) : horizontal ? GAP_GEN_H : GAP_GEN;
  const pitchB = sb + genGap;
  // Horizontal charts spread cards by their *height*, so partner widths follow the same axis.
  const gapSib = tight ? (horizontal ? 8 : 14) : horizontal ? 14 : GAP_SIB;
  const gapCouple = tight ? 8 : GAP_COUPLE;

  const nodes: LayoutNode[] = [];
  const byId = new Map<string, number>();
  const segs = new Map<number, number[]>();
  const cseg: number[] = [];

  // axes: (a,b) -> (x,y)
  const X = (a: number, b: number) => (horizontal ? b : a);
  const Y = (a: number, b: number) => (horizontal ? a : b);
  const addNode = (id: string, a: number, b: number, dup: boolean, spouse: boolean, gen: number, more?: { key: string; count: number }, branch?: number) => {
    const p = ix.people.get(id);
    if (!p) return;
    const idx = nodes.length;
    nodes.push({ id, p, x: X(a, b), y: Y(a, b), dup, spouse, gen, ...(more ? { more } : {}), ...(branch !== undefined ? { branch } : {}) });
    if (!dup) {
      const prev = byId.get(id);
      // Prefer the blood-line occurrence over a partner occurrence.
      if (prev === undefined || (nodes[prev].spouse && !spouse)) byId.set(id, idx);
    } else if (!byId.has(id)) byId.set(id, idx);
  };
  const line = (out: number[], a1: number, b1: number, a2: number, b2: number) => {
    out.push(X(a1, b1), Y(a1, b1), X(a2, b2), Y(a2, b2));
  };
  /** Parent/child connector; `br` = branch colour slot, -1 for plain. */
  const eline = (br: number, a1: number, b1: number, a2: number, b2: number) => {
    let out = segs.get(br);
    if (!out) segs.set(br, out = []);
    line(out, a1, b1, a2, b2);
  };
  const branchRoots: BranchRoot[] = [];

  const rootId = params.rootId;
  let descRoot: Unit | null = null;
  let primaryOffset = 0;

  if (rootId && ix.people.has(rootId)) {
    // -------- single root: hourglass (ancestors above, descendants below)
    const maxDepth = params.descendantDepth >= ALL_GENERATIONS ? 1e9 : params.descendantDepth;
    const ctx: BuildCtx = { ix, placed: new Set(), expanded: new Set(), maxDepth, sa, gapCouple, condense, open };
    descRoot = makeUnit(rootId, 0, ctx);
    if (params.branches) {
      const pal: BranchPalette = { next: 0, roots: branchRoots, up: false };
      const paint = (u: Unit, br: number) => { u.branch = br; for (const c of u.children) paint(c, br); };
      for (const c of descRoot.children) paint(c, nextBranch(pal, c.primary));
    }
    primaryOffset = descRoot.primaryOff;
    layoutUnits(descRoot, gapSib);
    emitUnits(descRoot);

    if (params.ancestorDepth > 0) {
      const maxGen = params.ancestorDepth >= ALL_GENERATIONS ? 60 : params.ancestorDepth;
      const ancLines = maxGen >= 2 ? ancestorLinesFor(ix, rootId) : [];
      const activeLine = params.ancestorLineId ? ancLines.find((l) => l.personId === params.ancestorLineId) : undefined;
      let gpBranches: Map<string, number> | undefined;
      if (params.branches && ancLines.length) {
        gpBranches = new Map();
        for (const l of ancLines) {
          gpBranches.set(l.personId, l.branch);
          branchRoots.push({ branch: l.branch, personId: l.personId, up: true });
        }
      }
      const anc = makeAnc(ix, rootId, 0, maxGen, new Set(), {
        fold: condense ? { condense, open } : undefined,
        gpBranches,
        filter: activeLine ? { parentId: activeLine.parentId, grandparentId: activeLine.personId } : undefined,
      });
      if (anc.parents.length) {
        const h = hierarchy(anc, (n) => n.parents);
        d3tree<AncNode>().nodeSize([1, 1]).separation(() => sa + gapSib)(h);
        // d3 x is the spread coordinate; root lands at 0. Align root with the focal person's card.
        h.each((n) => {
          n.data.a = (n.x ?? 0) + primaryOffset;
          if (n.depth === 0) return;
          addNode(n.data.id, n.data.a, -n.depth * pitchB, n.data.dup, false, -n.depth, n.data.more, n.data.branch);
        });
        h.each((n) => {
          if (!n.children?.length) return;
          const b = -n.depth * pitchB;
          const a = n.data.a;
          const busB = b - sb / 2 - genGap / 2;
          eline(n.data.branch ?? -1, a, b - sb / 2, a, busB);
          busSegments(a, n.children.map((c) => ({ a: c.data.a, br: c.data.branch ?? -1 })), (br, from, to) => eline(br, from, busB, to, busB));
          for (const c of n.children) eline(c.data.branch ?? -1, c.data.a, busB, c.data.a, b - pitchB + sb / 2);
        });
      }
    }
  } else {
    // -------- whole forest: all lines of descent side by side under a hidden root
    const maxDepth = params.descendantDepth >= ALL_GENERATIONS ? 1e9 : params.descendantDepth;
    const ctx: BuildCtx = { ix, placed: new Set(), expanded: new Set(), maxDepth, sa, gapCouple, condense: null, open };
    const memo = new Map<string, number>();
    const stack = new Set<string>();
    const order = [...ix.roots].sort((x, y) => countDescendants(ix, y, memo, stack) - countDescendants(ix, x, memo, stack));
    const units: Unit[] = [];
    for (const r of order) {
      if (ctx.placed.has(r)) continue;
      units.push(makeUnit(r, 0, ctx));
    }
    // A couple of roots can both have no parents; the second was absorbed as a partner above.
    descRoot = { primary: '', members: [], anchors: [], children: units, childAnchor: units.map(() => 0), width: 0, primaryOff: 0, depth: -1, a: 0, dupPrimary: false, virtual: true };
    layoutUnits(descRoot, gapSib);
    emitUnits(descRoot);
  }

  // -------- unit layout and emission (closures over nodes/seg)
  function layoutUnits(root: Unit, gap: number) {
    const h = hierarchy(root, (u) => u.children);
    d3tree<Unit>().nodeSize([1, 1]).separation((p, q) => (p.data.width + q.data.width) / 2 + gap + (p.parent !== q.parent ? gap : 0))(h);
    h.each((n) => { n.data.a = n.x ?? 0; });
  }

  function emitUnits(root: Unit) {
    const stackU: Unit[] = [root];
    while (stackU.length) {
      const u = stackU.pop()!;
      for (const c of u.children) stackU.push(c);
      if (u.virtual) continue;
      const b = u.depth * pitchB;
      for (const m of u.members) {
        const isPrimary = m.id === u.primary && !m.spouse;
        addNode(m.id, u.a + m.off, b, isPrimary ? u.dupPrimary : m.dup, m.spouse, u.depth, isPrimary ? u.more : undefined, u.branch);
      }
      // partner links
      for (let i = 0; i + 1 < u.members.length; i++) {
        const l = u.a + u.members[i].off + sa / 2;
        const r = u.a + u.members[i + 1].off - sa / 2;
        line(cseg, l, b, r, b);
      }
      // children connectors per family anchor
      if (u.children.length) {
        const groups = new Map<number, Unit[]>();
        u.children.forEach((c, i) => {
          const ai = u.childAnchor[i];
          const g = groups.get(ai);
          if (g) g.push(c); else groups.set(ai, [c]);
        });
        for (const [ai, kids] of groups) {
          const anchor = u.anchors[ai];
          const a0 = u.a + anchor.off;
          const partnered = u.members.length > 1 && anchor.off !== u.primaryOff;
          const startB = partnered ? b : b + sb / 2;
          const busB = b + sb / 2 + genGap / 2;
          eline(u.branch ?? -1, a0, startB, a0, busB);
          busSegments(a0, kids.map((k) => ({ a: k.a + k.primaryOff, br: k.branch ?? -1 })), (br, from, to) => eline(br, from, busB, to, busB));
          for (const k of kids) { const ka = k.a + k.primaryOff; eline(k.branch ?? -1, ka, busB, ka, k.depth * pitchB - sb / 2); }
        }
      }
    }
  }

  // bounds
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    if (n.x - CARD_W / 2 < minX) minX = n.x - CARD_W / 2;
    if (n.x + CARD_W / 2 > maxX) maxX = n.x + CARD_W / 2;
    if (n.y - CARD_H / 2 < minY) minY = n.y - CARD_H / 2;
    if (n.y + CARD_H / 2 > maxY) maxY = n.y + CARD_H / 2;
  }
  if (!nodes.length) { minX = minY = -100; maxX = maxY = 100; }

  let total = 0;
  for (const arr of segs.values()) total += arr.length;
  const edges = new Float32Array(total);
  const edgeGroups: EdgeGroup[] = [];
  let off = 0;
  for (const br of [...segs.keys()].sort((x, y) => x - y)) {
    const arr = segs.get(br)!;
    edges.set(arr, off);
    edgeGroups.push({ branch: br, start: off, end: off + arr.length });
    off += arr.length;
  }

  return {
    nodes, byId,
    edges,
    edgeGroups,
    branches: branchRoots,
    coupleEdges: new Float32Array(cseg),
    bounds: { minX, minY, maxX, maxY },
    params,
  };
}
