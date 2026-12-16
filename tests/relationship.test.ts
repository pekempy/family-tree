import { describe, expect, it } from 'vitest';
import type { Sex, TreeGraph } from '@shared/types';
import { buildIndex, type GraphIndex } from '../src/tree/layout';
import { buildRelationshipIndex, relationBetween, relationTo } from '../src/tree/relationship';
import { syntheticGraph } from '../src/tree/synthetic';

/** Builds a graph from [husband, wife, ...children] tuples; sex defaults by slot unless overridden. */
function makeGraph(
  families: Array<Array<string | undefined>>,
  sexes: Record<string, Sex> = {},
): GraphIndex {
  const inferred = new Map<string, Sex>();
  const ensure = (id: string, fallback: Sex) => {
    const cur = inferred.get(id);
    if (!cur || (cur === 'U' && fallback !== 'U')) inferred.set(id, fallback);
  };
  const graph: TreeGraph = {
    tree: { id: 't', name: 'Test' },
    people: [],
    families: families.map(([h, w, ...c], i) => {
      if (h) ensure(h, 'M');
      if (w) ensure(w, 'F');
      for (const child of c) if (child) ensure(child, 'U');
      return { id: `f${i}`, h, w, c: c.filter((x): x is string => !!x) };
    }),
  };
  graph.people = [...inferred.entries()].map(([id, fallback]) => ({
    id, n: id, g: id, s: '', x: sexes[id] ?? fallback,
  }));
  return buildIndex(graph);
}

describe('relationship', () => {
  it('identifies direct ancestors including Great(xN) Grandparents', () => {
    const ix = makeGraph([
      ['g5', 'gm5', 'g4'],
      ['g4', 'gm4', 'g3'],
      ['g3', 'gm3', 'g2'],
      ['g2', 'gm2', 'g1'],
      ['g1', 'gm1', 'gp'],
      ['gp', 'gm', 'dad'],
      ['dad', 'mum', 'me'],
    ], { me: 'M' });

    const rel = buildRelationshipIndex(ix, 'me');
    expect(relationTo(rel, 'me')?.label).toBe('Home person');
    expect(relationTo(rel, 'dad')?.label).toBe('Father');
    expect(relationTo(rel, 'mum')?.label).toBe('Mother');
    expect(relationTo(rel, 'gp')?.label).toBe('Grandfather');
    expect(relationTo(rel, 'gm')?.label).toBe('Grandmother');
    expect(relationTo(rel, 'g1')?.label).toBe('Great Grandfather');
    expect(relationTo(rel, 'gm1')?.label).toBe('Great Grandmother');
    expect(relationTo(rel, 'g2')?.label).toBe('Great(x2) Grandfather');
    expect(relationTo(rel, 'g5')?.label).toBe('Great(x5) Grandfather');
    expect(relationTo(rel, 'gm5')?.label).toBe('Great(x5) Grandmother');
    expect(relationTo(rel, 'g5')?.steps).toHaveLength(8);
  });

  it('identifies direct descendants including Great(xN) Grandchildren', () => {
    const ix = makeGraph([
      ['me', 'wife', 'son'],
      ['son', 'w1', 'gs'],
      ['gs', 'w2', 'ggs'],
      ['ggs', 'w3', 'gggs'],
      ['gggs', 'w4', 'g4s'],
      ['g4s', 'w5', 'g5s'],
      ['g5s', 'w6', 'g6s'],
    ], { son: 'M', gs: 'M', ggs: 'F', gggs: 'M', g4s: 'F', g5s: 'M', g6s: 'F' });

    const rel = buildRelationshipIndex(ix, 'me');
    expect(relationTo(rel, 'son')?.label).toBe('Son');
    expect(relationTo(rel, 'gs')?.label).toBe('Grandson');
    expect(relationTo(rel, 'ggs')?.label).toBe('Great Granddaughter');
    expect(relationTo(rel, 'gggs')?.label).toBe('Great(x2) Grandson');
    expect(relationTo(rel, 'g6s')?.label).toBe('Great(x5) Granddaughter');
  });

  it('distinguishes full siblings, half-siblings, and single-parent siblings', () => {
    const ix = makeGraph([
      ['dad', 'mum', 'me', 'bro', 'sis'],
      ['dad', 'mum2', 'halfBro'],
      ['singleDad', undefined, 's1', 's2'],
    ], { me: 'M', bro: 'M', sis: 'F', halfBro: 'M', s1: 'M', s2: 'F' });

    expect(relationBetween(ix, 'me', 'bro')?.label).toBe('Brother');
    expect(relationBetween(ix, 'me', 'sis')?.label).toBe('Sister');
    expect(relationBetween(ix, 'me', 'halfBro')?.label).toBe('Half-brother');
    expect(relationBetween(ix, 's1', 's2')?.label).toBe('Sister');
  });

  it('identifies aunts, uncles, nieces, nephews, and cousins', () => {
    const ix = makeGraph([
      ['ggp', 'ggm', 'gp', 'gu'],
      ['gp', 'gm', 'dad', 'aunt'],
      ['dad', 'mum', 'me', 'sis'],
      ['sis', 'bil', 'niece'],
      ['niece', 'nh', 'gn'],
      ['aunt', 'uncleM', 'c1'],
      ['c1', 'c1w', 'c1r1'],
      ['gu', 'guw', 'c1r1Up'],
      ['c1r1Up', 'c1r1UpW', 'c2'],
      ['c2', 'c2w', 'c2r1'],
    ], {
      me: 'M', sis: 'F', aunt: 'F', gu: 'M', niece: 'F', gn: 'M',
      c1: 'M', c1r1: 'F', c1r1Up: 'M', c2: 'F', c2r1: 'M',
    });

    const rel = buildRelationshipIndex(ix, 'me');
    expect(relationTo(rel, 'aunt')?.label).toBe('Aunt');
    expect(relationTo(rel, 'gu')?.label).toBe('Great Uncle');
    expect(relationTo(rel, 'niece')?.label).toBe('Niece');
    expect(relationTo(rel, 'gn')?.label).toBe('Great Nephew');
    expect(relationTo(rel, 'c1')?.label).toBe('First cousin');
    expect(relationTo(rel, 'c1r1')?.label).toBe('First cousin once removed');
    expect(relationTo(rel, 'c1r1Up')?.label).toBe('First cousin once removed');
    expect(relationTo(rel, 'c2')?.label).toBe('Second cousin');
    expect(relationTo(rel, 'c2r1')?.label).toBe('Second cousin once removed');
  });

  it('identifies spouses, in-laws, step-relatives, and aunts/uncles by marriage', () => {
    const ix = makeGraph([
      ['gp', 'gm', 'dad', 'aunt'],
      ['dad', 'mum', 'me', 'sis'],
      ['dad', 'stepmum'],
      ['prevDad', 'stepmum', 'stepbro'],
      ['fil', 'mil', 'wife', 'wbil'],
      ['gfil', 'gmil', 'fil'],
      ['me', 'wife', 'son'],
      ['prevH', 'wife', 'stepdaughter'],
      ['son', 'dil'],
      ['sis', 'sbil'],
      ['aunt', 'uncleByMarriage'],
    ], {
      me: 'M', sis: 'F', aunt: 'F', stepbro: 'M', wbil: 'M',
      son: 'M', stepdaughter: 'F', dil: 'F', sbil: 'M', uncleByMarriage: 'M',
    });

    const rel = buildRelationshipIndex(ix, 'me');
    expect(relationTo(rel, 'wife')?.label).toBe('Wife');
    expect(relationTo(rel, 'fil')?.label).toBe('Father-in-law');
    expect(relationTo(rel, 'mil')?.label).toBe('Mother-in-law');
    expect(relationTo(rel, 'gfil')?.label).toBe('Grandfather-in-law');
    expect(relationTo(rel, 'wbil')?.label).toBe('Brother-in-law');
    expect(relationTo(rel, 'sbil')?.label).toBe('Brother-in-law');
    expect(relationTo(rel, 'dil')?.label).toBe('Daughter-in-law');
    expect(relationTo(rel, 'stepmum')?.label).toBe('Stepmother');
    expect(relationTo(rel, 'stepbro')?.label).toBe('Stepbrother');
    expect(relationTo(rel, 'stepdaughter')?.label).toBe('Stepdaughter');
    expect(relationTo(rel, 'uncleByMarriage')?.label).toBe('Uncle (by marriage)');
  });

  it('describes compound marriage chains and extended relatives', () => {
    const ix = makeGraph([
      ['ggp', 'ggm', 'gp', 'gu'],
      ['gp', 'gm', 'dad', 'aunt'],
      ['dad', 'mum', 'me', 'sis'],
      ['bil', 'sis'],
      ['bilDad', 'bilMum', 'bil'],
      ['aunt', 'um'],
      ['umDad', 'umMum', 'um', 'umSis'],
      ['gu', 'guw', 'c1r1'],
      ['c1r1', 'c1r1w', 'c2'],
      ['inlawP1', 'inlawP2', 'c1r1w', 'c1r1wSis'],
      ['c2', 'c2w'],
      ['c2wGp', 'c2wGm', 'c2wDad', 'c2wAunt'],
      ['c2wDad', 'c2wMum', 'c2w'],
      // Adoptive parent family on second cousin -> direct "Second cousin's aunt"
      ['adoptGp', 'adoptGm', 'adoptDad', 'adoptAunt'],
      ['adoptDad', 'adoptMum', 'c2'],
    ], {
      me: 'M', sis: 'F', aunt: 'F', um: 'M', umSis: 'F',
      c1r1: 'M', c1r1w: 'F', c1r1wSis: 'F', c2: 'M', c2w: 'F', c2wAunt: 'F', adoptAunt: 'F',
    });

    const rel = buildRelationshipIndex(ix, 'me');
    expect(relationTo(rel, 'bilMum')?.label).toBe("Brother-in-law's mother");
    expect(relationTo(rel, 'umSis')?.label).toBe("Aunt's sister-in-law");
    expect(relationTo(rel, 'c1r1wSis')?.label).toBe("First cousin once removed's sister-in-law");
    expect(relationTo(rel, 'c2wAunt')?.label).toBe("Second cousin's wife's aunt");
    expect(relationTo(rel, 'adoptAunt')?.label).toBe("Second cousin's aunt");
  });

  it('uses gender-neutral labels when sex is unknown', () => {
    const ix = makeGraph([
      ['p', undefined, 'me', 'sib'],
      ['me', 'sp'],
    ], { p: 'U', me: 'U', sib: 'U', sp: 'U' });

    const rel = buildRelationshipIndex(ix, 'me');
    expect(relationTo(rel, 'p')?.label).toBe('Parent');
    expect(relationTo(rel, 'sib')?.label).toBe('Sibling');
    expect(relationTo(rel, 'sp')?.label).toBe('Spouse');
  });

  it('handles pedigree collapse, disconnected people, and corrupt cycles safely', () => {
    const ix = makeGraph([
      ['gp', 'gm', 'dad', 'uncle'],
      ['dad', 'mum', 'me'],
      ['uncle', 'aunt', 'cousinWife'],
      ['me', 'cousinWife', 'kid'],
      ['stranger1', 'stranger2', 'stranger3'],
    ], { me: 'M', cousinWife: 'F', kid: 'M' });

    // Spouse beats first cousin (closer relationship)
    expect(relationBetween(ix, 'me', 'cousinWife')?.label).toBe('Wife');
    expect(relationBetween(ix, 'me', 'stranger1')).toBeNull();

    // Corrupt parent cycle terminates cleanly
    const cyclic = makeGraph([['a', undefined, 'b'], ['b', undefined, 'c'], ['c', undefined, 'a']]);
    expect(relationBetween(cyclic, 'a', 'b')?.label).toBe('Son');
  });

  it('builds a relationship index quickly for large trees', () => {
    const g = syntheticGraph(5000);
    const ix = buildIndex(g);
    const t0 = performance.now();
    const rel = buildRelationshipIndex(ix, g.homeId!);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(200);
    expect(relationTo(rel, g.homeId!)?.label).toBe('Home person');
  });
});
