import type { GraphFamily, GraphPerson, Sex, TreeGraph } from '@shared/types';

/** Deterministic pseudo-random generator so benchmark runs are comparable. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GIVEN_M = ['William', 'John', 'George', 'Thomas', 'James', 'Henry', 'Arthur', 'Frederick', 'Charles', 'Edward', 'Peter', 'Samuel'];
const GIVEN_F = ['Mary', 'Elizabeth', 'Sarah', 'Ann', 'Jane', 'Margaret', 'Alice', 'Emma', 'Amanda', 'Florence', 'Ellen', 'Harriet'];
const SURNAMES = ['Kemp', 'Watson', 'Hardy', 'Clarke', 'Bell', 'Stephenson', 'Ward', 'Hodgson', 'Marshall', 'Dawson', 'Brigham', 'Fenwick'];
const PLACES = ['Hull, East Yorkshire', 'Beverley, Yorkshire', 'Leeds, West Yorkshire', 'York, North Yorkshire', 'Lincoln, Lincolnshire', 'Sculcoates, Yorkshire'];

/** Generate a realistic multi-line forest of roughly `target` people. */
export function syntheticGraph(target: number, seed = 7): TreeGraph {
  const rnd = mulberry32(seed);
  const people: GraphPerson[] = [];
  const families: GraphFamily[] = [];
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const mk = (sex: Sex, surname: string, birth: number): GraphPerson => {
    const g = pick(sex === 'M' ? GIVEN_M : GIVEN_F);
    const p: GraphPerson = { id: `s${people.length}`, n: `${g} ${surname}`, g, s: surname, x: sex, b: birth, bp: pick(PLACES), bd: `${1 + Math.floor(rnd() * 28)} MAR ${birth}` };
    if (birth < 1950) { p.d = birth + 45 + Math.floor(rnd() * 40); p.dd = String(p.d); p.dc = 1; }
    people.push(p);
    return p;
  };
  type Couple = { fam: GraphFamily; gen: number; birth: number };
  let queue: Couple[] = [];
  const roots = Math.max(6, Math.round(target / 450));
  for (let r = 0; r < roots; r++) {
    const sn = SURNAMES[r % SURNAMES.length];
    const b = 1760 + Math.floor(rnd() * 40);
    const h = mk('M', sn, b), w = mk('F', pick(SURNAMES), b + 2);
    const fam: GraphFamily = { id: `f${families.length}`, h: h.id, w: w.id, c: [], my: b + 24 };
    families.push(fam);
    queue.push({ fam, gen: 0, birth: b + 26 });
  }
  while (people.length < target && queue.length) {
    const next: Couple[] = [];
    for (const cp of queue) {
      const kids = 1 + Math.floor(rnd() * 4);
      const surname = people.find((p) => p.id === cp.fam.h)!.s;
      for (let k = 0; k < kids && people.length < target; k++) {
        const sex: Sex = rnd() < 0.5 ? 'M' : 'F';
        const birth = cp.birth + k * 2 + Math.floor(rnd() * 2);
        const child = mk(sex, surname, birth);
        cp.fam.c.push(child.id);
        if (rnd() < 0.85 && people.length < target) {
          const spouse = mk(sex === 'M' ? 'F' : 'M', pick(SURNAMES), birth + Math.floor(rnd() * 5) - 2);
          const fam: GraphFamily = { id: `f${families.length}`, [sex === 'M' ? 'h' : 'w']: child.id, [sex === 'M' ? 'w' : 'h']: spouse.id, c: [], my: birth + 24 } as GraphFamily;
          families.push(fam);
          next.push({ fam, gen: cp.gen + 1, birth: birth + 25 });
        }
      }
    }
    queue = next;
  }
  return { tree: { id: 'synthetic', name: `Synthetic ${people.length}` }, people, families, homeId: people[Math.floor(people.length * 0.7)]?.id };
}
