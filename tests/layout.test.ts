import { describe, expect, it } from 'vitest';
import { ALL_GENERATIONS, ancestorLinesFor, autoRootFor, buildIndex, CARD_H, CARD_W, computeLayout, DEFAULT_CONDENSE, type Layout } from '../src/tree/layout';
import { syntheticGraph } from '../src/tree/synthetic';

/** Cards that share a row (same y for vertical, same x for horizontal) must never overlap. */
function overlaps(layout: Layout, axis: 'x' | 'y'): number {
  const rows = new Map<number, number[]>();
  const row = axis === 'x' ? 'y' : 'x';
  const size = axis === 'x' ? CARD_W : CARD_H;
  for (const n of layout.nodes) {
    const key = Math.round(n[row]);
    const list = rows.get(key);
    if (list) list.push(n[axis]); else rows.set(key, [n[axis]]);
  }
  let bad = 0;
  for (const xs of rows.values()) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] < size - 0.5) bad++;
  }
  return bad;
}

describe('tree layout', () => {
  const graph = syntheticGraph(6000);
  const ix = buildIndex(graph);

  it('lays out 6000 people as a whole forest without overlaps, quickly', () => {
    const t0 = performance.now();
    const layout = computeLayout(ix, { rootId: null, ancestorDepth: 0, descendantDepth: ALL_GENERATIONS, orientation: 'vertical' });
    const ms = performance.now() - t0;
    expect(layout.nodes.length).toBeGreaterThanOrEqual(6000);
    expect(overlaps(layout, 'x')).toBe(0);
    expect(ms).toBeLessThan(1500);
  });

  it('keeps horizontal charts overlap-free along the spread axis', () => {
    const root = autoRootFor(ix, graph.homeId ?? null);
    const layout = computeLayout(ix, { rootId: root, ancestorDepth: 0, descendantDepth: ALL_GENERATIONS, orientation: 'horizontal' });
    expect(layout.nodes.length).toBeGreaterThan(1);
    expect(overlaps(layout, 'y')).toBe(0);
  });

  it('hourglass: ancestors sit above the focal person and descendants below, limited by depth', () => {
    // pick a person with both parents and children, deep enough in the tree
    const withKids = graph.families.find((f) => f.c.length > 1 && ix.childFams.has(f.h ?? '') && ix.childFams.has(ix.people.get(f.h ?? '')?.id ?? ''));
    const focus = withKids!.h!;
    const layout = computeLayout(ix, { rootId: focus, ancestorDepth: 2, descendantDepth: 1, orientation: 'vertical' });
    const me = layout.nodes[layout.byId.get(focus)!];
    const gens = layout.nodes.map((n) => n.gen);
    expect(Math.min(...gens)).toBeGreaterThanOrEqual(-2);
    expect(Math.max(...gens)).toBeLessThanOrEqual(1);
    for (const n of layout.nodes) {
      if (n.gen < 0) expect(n.y).toBeLessThan(me.y);
      if (n.gen > 0) expect(n.y).toBeGreaterThan(me.y);
    }
    expect(overlaps(layout, 'x')).toBe(0);
  });

  it('shows a person who appears twice only once as a non-ghost', () => {
    const layout = computeLayout(ix, { rootId: null, ancestorDepth: 0, descendantDepth: ALL_GENERATIONS, orientation: 'vertical' });
    const real = new Map<string, number>();
    for (const n of layout.nodes) if (!n.dup && !n.spouse) real.set(n.id, (real.get(n.id) ?? 0) + 1);
    expect([...real.values()].every((c) => c === 1)).toBe(true);
  });

  describe('condensed focus', () => {
    const root = autoRootFor(ix, graph.homeId ?? null)!;
    const base = { rootId: root, ancestorDepth: 0, descendantDepth: ALL_GENERATIONS, orientation: 'vertical' as const };

    it('folds far descendants into counted badges instead of drawing them', () => {
      const full = computeLayout(ix, base);
      const folded = computeLayout(ix, { ...base, condensed: DEFAULT_CONDENSE });
      const badges = folded.nodes.filter((n) => n.more);
      expect(folded.nodes.length).toBeLessThan(full.nodes.length);
      expect(badges.length).toBeGreaterThan(0);
      expect(badges.every((n) => n.gen >= 2 && n.more!.count > 0 && n.more!.key === `d:${n.id}`)).toBe(true);
      expect(Math.max(...folded.nodes.map((n) => n.gen))).toBeLessThanOrEqual(2);
      expect(overlaps(folded, 'x')).toBe(0);
    });

    it('opening a folded branch reveals one generation and loses nobody', () => {
      const accounted = (l: Layout) => l.nodes.filter((n) => !n.dup && !n.spouse).length + l.nodes.reduce((sum, n) => sum + (n.more?.count ?? 0), 0);
      const folded = computeLayout(ix, { ...base, condensed: DEFAULT_CONDENSE });
      const badge = folded.nodes.find((n) => n.more)!;
      const opened = computeLayout(ix, { ...base, condensed: DEFAULT_CONDENSE, open: new Set([badge.more!.key]) });
      expect(opened.nodes.length).toBeGreaterThan(folded.nodes.length);
      expect(opened.nodes[opened.byId.get(badge.id)!].more).toBeUndefined();
      expect(accounted(opened)).toBe(accounted(folded));
      expect(overlaps(opened, 'x')).toBe(0);
    });

    it('folds distant ancestors too, and never folds the focal person', () => {
      const kid = graph.families.find((f) => f.c.length)!.c[0];
      const folded = computeLayout(ix, { rootId: kid, ancestorDepth: ALL_GENERATIONS, descendantDepth: 0, orientation: 'vertical', condensed: DEFAULT_CONDENSE });
      for (const n of folded.nodes) if (n.more) expect(n.gen).toBeLessThanOrEqual(-3);
      expect(folded.nodes[folded.byId.get(kid)!].more).toBeUndefined();
      expect(Math.min(...folded.nodes.map((n) => n.gen))).toBeGreaterThanOrEqual(-3);
    });
  });

  describe('condense options', () => {
    const root = autoRootFor(ix, graph.homeId ?? null)!;
    const base = { rootId: root, ancestorDepth: 0, descendantDepth: ALL_GENERATIONS, orientation: 'vertical' as const };
    const badgeGen = (l: Layout) => Math.min(...l.nodes.filter((n) => n.more).map((n) => n.gen));

    it('shows as many generations as asked before folding', () => {
      const two = computeLayout(ix, { ...base, condensed: { ...DEFAULT_CONDENSE, descGenerations: 2 } });
      const four = computeLayout(ix, { ...base, condensed: { ...DEFAULT_CONDENSE, descGenerations: 4 } });
      expect(badgeGen(two)).toBe(2);
      expect(badgeGen(four)).toBe(4);
      expect(four.nodes.length).toBeGreaterThan(two.nodes.length);
    });

    it('opening a branch "whole" leaves nothing folded inside it', () => {
      const cond = { ...DEFAULT_CONDENSE, openWhole: true };
      const folded = computeLayout(ix, { ...base, condensed: cond });
      const badge = folded.nodes.find((n) => n.more)!;
      const opened = computeLayout(ix, { ...base, condensed: cond, open: new Set([badge.more!.key]) });
      const step = computeLayout(ix, { ...base, condensed: DEFAULT_CONDENSE, open: new Set([badge.more!.key]) });
      expect(opened.nodes.length).toBeGreaterThan(step.nodes.length);
      expect(opened.nodes.filter((n) => n.more).length).toBeLessThan(folded.nodes.filter((n) => n.more).length);
    });

    it('roomy spacing is wider than tight', () => {
      const tight = computeLayout(ix, { ...base, condensed: { ...DEFAULT_CONDENSE, spacing: 'tight' } });
      const roomy = computeLayout(ix, { ...base, condensed: { ...DEFAULT_CONDENSE, spacing: 'normal' } });
      const width = (l: Layout) => l.bounds.maxX - l.bounds.minX;
      expect(width(roomy)).toBeGreaterThan(width(tight));
    });
  });

  describe('branch colours', () => {
    it('colours each grandparent line and each child line, leaving the focal person and parents plain', () => {
      const kid = graph.families.find((f) => f.c.length > 1 && ix.childFams.has(f.h ?? '') && ix.childFams.has(f.w ?? ''))?.h
        ?? graph.families.find((f) => f.c.length)!.c[0];
      const l = computeLayout(ix, { rootId: kid, ancestorDepth: 4, descendantDepth: 3, orientation: 'vertical', branches: true });
      for (const n of l.nodes) {
        if (n.gen === 0 || n.gen === -1) expect(n.branch).toBeUndefined();
        else if (n.gen <= -2) expect(n.branch).toBeLessThan(4);
        else expect(n.branch).toBeGreaterThanOrEqual(4);
      }
      const kids = new Set(l.nodes.filter((n) => n.gen === 1 && !n.spouse).map((n) => n.id));
      expect(l.branches.filter((b) => !b.up).length).toBe(kids.size);
      expect(l.branches.filter((b) => b.up).length).toBeLessThanOrEqual(4);
    });

    it('groups connectors by branch without losing any segment, and is off by default', () => {
      const params = { rootId: autoRootFor(ix, graph.homeId ?? null)!, ancestorDepth: 0, descendantDepth: 3, orientation: 'vertical' as const };
      const plain = computeLayout(ix, params);
      const coloured = computeLayout(ix, { ...params, branches: true });
      expect(plain.edgeGroups.every((g) => g.branch === -1) && plain.nodes.every((n) => n.branch === undefined)).toBe(true);
      expect(coloured.edges.length).toBe(plain.edges.length);
      expect(coloured.edgeGroups.reduce((sum, g) => sum + g.end - g.start, 0)).toBe(coloured.edges.length);
      expect(coloured.edgeGroups.some((g) => g.branch >= 4)).toBe(true);
    });
  });

  describe('male-left ordering', () => {
    it('places male left of female in both ancestor rows (even if HUSB/WIFE swapped) and couple units', () => {
      const custom = buildIndex({
        tree: { id: 't', name: 'Test' },
        people: [
          { id: 'mum', n: 'Mary', g: 'Mary', s: '', x: 'F' },
          { id: 'dad', n: 'John', g: 'John', s: '', x: 'M' },
          { id: 'daughter', n: 'Louisa', g: 'Louisa', s: '', x: 'F' },
          { id: 'husband', n: 'William', g: 'William', s: '', x: 'M' },
          { id: 'child', n: 'Stanley', g: 'Stanley', s: '', x: 'M' },
        ],
        families: [
          // Swapped HUSB/WIFE slots for ancestors
          { id: 'f1', h: 'mum', w: 'dad', c: ['daughter'] },
          // Female primary with male spouse
          { id: 'f2', h: 'husband', w: 'daughter', c: ['child'] },
        ],
      });
      const layout = computeLayout(custom, { rootId: 'daughter', ancestorDepth: 2, descendantDepth: 2, orientation: 'vertical' });
      const xOf = (id: string) => layout.nodes[layout.byId.get(id)!].x;
      expect(xOf('dad')).toBeLessThan(xOf('mum'));
      expect(xOf('husband')).toBeLessThan(xOf('daughter'));
    });
  });

  describe('single ancestor line filter', () => {
    const family = buildIndex({
      tree: { id: 't', name: 'Test' },
      people: [
        { id: 'me', n: 'Pete', g: 'Pete', s: 'Kemp', x: 'M' },
        { id: 'dad', n: 'Dad', g: 'Dad', s: 'Kemp', x: 'M' },
        { id: 'mum', n: 'Mum', g: 'Mum', s: 'Watson', x: 'F' },
        { id: 'pgf', n: 'PGF', g: 'PGF', s: 'Kemp', x: 'M' },
        { id: 'pgm', n: 'PGM', g: 'PGM', s: 'Smith', x: 'F' },
        { id: 'mgf', n: 'MGF', g: 'MGF', s: 'Watson', x: 'M' },
        { id: 'mgm', n: 'MGM', g: 'MGM', s: 'Brown', x: 'F' },
        { id: 'pggf', n: 'PGGF', g: 'PGGF', s: 'Kemp', x: 'M' },
        { id: 'mggf', n: 'MGGF', g: 'MGGF', s: 'Brown', x: 'M' },
      ],
      families: [
        { id: 'f0', h: 'dad', w: 'mum', c: ['me'] },
        { id: 'f1', h: 'pgf', w: 'pgm', c: ['dad'] },
        { id: 'f2', h: 'mgf', w: 'mgm', c: ['mum'] },
        { id: 'f3', h: 'pggf', c: ['pgf'] },
        { id: 'f4', h: 'mggf', c: ['mgm'] },
      ],
    });

    it('lists grandparent lines in male-left order with stable colours and roles', () => {
      const lines = ancestorLinesFor(family, 'me');
      expect(lines.map((l) => [l.personId, l.role, l.branch])).toEqual([
        ['pgf', 'Paternal grandfather', 0],
        ['pgm', 'Paternal grandmother', 1],
        ['mgf', 'Maternal grandfather', 2],
        ['mgm', 'Maternal grandmother', 3],
      ]);
    });

    it('isolates a single grandparent ancestor line while keeping all 4 lines in the legend', () => {
      const filtered = computeLayout(family, {
        rootId: 'me',
        ancestorDepth: 4,
        descendantDepth: 0,
        orientation: 'vertical',
        branches: true,
        ancestorLineId: 'mgm',
      });
      const shownIds = new Set(filtered.nodes.map((n) => n.id));
      expect(shownIds).toEqual(new Set(['me', 'mum', 'mgm', 'mggf']));
      // Stable colour slot for MGM (branch 3) and all 4 legend entries preserved
      expect(filtered.nodes[filtered.byId.get('mgm')!].branch).toBe(3);
      expect(filtered.nodes[filtered.byId.get('mggf')!].branch).toBe(3);
      expect(filtered.branches.filter((b) => b.up).map((b) => b.personId)).toEqual(['pgf', 'pgm', 'mgf', 'mgm']);
      expect(overlaps(filtered, 'x')).toBe(0);
    });

    it('ignores an ancestorLineId that does not belong to the focal person', () => {
      const fallback = computeLayout(family, {
        rootId: 'me',
        ancestorDepth: 4,
        descendantDepth: 0,
        orientation: 'vertical',
        ancestorLineId: 'nonexistent',
      });
      expect(fallback.nodes.length).toBe(9);
    });
  });
});
