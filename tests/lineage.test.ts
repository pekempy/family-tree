import { describe, expect, it } from 'vitest';
import type { TreeGraph } from '@shared/types';
import { buildIndex, type GraphIndex } from '../src/tree/layout';
import { lineageOf } from '../src/tree/lineage';

/** families: [husband, wife, ...children], people are created on demand. */
function graphOf(...families: Array<Array<string | undefined>>): GraphIndex {
  const ids = new Set<string>();
  const graph: TreeGraph = {
    tree: { id: 't', name: 'Test' },
    people: [],
    families: families.map(([h, w, ...c], i) => {
      for (const id of [h, w, ...c]) if (id) ids.add(id);
      return { id: `f${i}`, h, w, c: c.filter((x): x is string => !!x) };
    }),
  };
  graph.people = [...ids].map((id) => ({ id, n: id, g: id, s: '', x: 'U' as const }));
  return buildIndex(graph);
}

describe('lineage', () => {
  it('counts generations and people in both directions', () => {
    const ix = graphOf(['a', 'a2', 'b'], ['b', 'b2', 'c'], ['c', undefined, 'd']);
    expect(lineageOf(ix, 'd')).toEqual({ above: { generations: 3, people: 5 }, below: { generations: 0, people: 0 } });
    expect(lineageOf(ix, 'b')).toEqual({ above: { generations: 1, people: 2 }, below: { generations: 2, people: 2 } });
    expect(lineageOf(ix, 'a').below).toEqual({ generations: 3, people: 3 });
  });

  it('reports nothing for someone with no recorded family', () => {
    expect(lineageOf(graphOf(['a', 'b', 'c'], ['x', undefined]), 'x')).toEqual({
      above: { generations: 0, people: 0 }, below: { generations: 0, people: 0 },
    });
  });

  it('follows the longest line, not the shortest, when one side is recorded further back', () => {
    // mother's line goes back three generations, father's only one
    const ix = graphOf(['gg', undefined, 'g'], ['g', undefined, 'mother'], ['m1', 'm2', 'gg'], ['father', 'mother', 'kid'], ['dad1', 'dad2', 'father']);
    expect(lineageOf(ix, 'kid').above.generations).toBe(4);
  });

  it('counts a shared ancestor once when cousins marry', () => {
    // g1+g2 have two children (p1, p2) who each have a child; those cousins marry and have x
    const ix = graphOf(['g1', 'g2', 'p1', 'p2'], ['p1', 'w1', 'c1'], ['p2', 'w2', 'c2'], ['c1', 'c2', 'x']);
    const { above } = lineageOf(ix, 'x');
    expect(above.generations).toBe(3);
    expect(above.people).toBe(8); // c1 c2 p1 w1 p2 w2 g1 g2, with g1 and g2 reached by two routes
  });

  it('includes children from every marriage', () => {
    const ix = graphOf(['dad', 'mum1', 'k1'], ['dad', 'mum2', 'k2', 'k3'], ['k2', undefined, 'grand']);
    expect(lineageOf(ix, 'dad').below).toEqual({ generations: 2, people: 4 });
  });

  it('terminates on a corrupt loop and never counts the person as their own relative', () => {
    const ix = graphOf(['a', undefined, 'b'], ['b', undefined, 'c'], ['c', undefined, 'a']);
    for (const id of ['a', 'b', 'c']) {
      const { above, below } = lineageOf(ix, id);
      expect(above.people).toBeLessThanOrEqual(2);
      expect(below.people).toBeLessThanOrEqual(2);
    }
  });
});
