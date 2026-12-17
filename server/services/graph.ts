import { and, asc, eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';
import type { GraphFamily, GraphPerson, ShareOptions, TreeGraph } from '../../shared/types.js';
import { livingSet, redactGraph, type PrivacyClock } from './privacy.js';
import { computeTreeRecentActivity } from './recent.js';

export function buildGraph(db: Db, treeId: string, redact?: ShareOptions, clock?: PrivacyClock): TreeGraph {
  const { trees, people, families, familyChildren, media } = schema;
  const tree = db.select().from(trees).where(eq(trees.id, treeId)).get();
  if (!tree) throw new Error('Tree not found');

  const peopleRows = db.select().from(people).where(eq(people.treeId, treeId)).orderBy(asc(people.createdAt)).all();
  const familyRows = db.select().from(families).where(eq(families.treeId, treeId)).all();
  const childRows = db.select({ familyId: familyChildren.familyId, personId: familyChildren.personId, sortOrder: familyChildren.sortOrder })
    .from(familyChildren).innerJoin(families, eq(familyChildren.familyId, families.id))
    .where(eq(families.treeId, treeId)).orderBy(asc(familyChildren.sortOrder)).all();
  const primaryRows = db.select({ id: media.id, personId: media.personId }).from(media)
    .where(and(eq(media.treeId, treeId), eq(media.isPrimary, 1))).orderBy(asc(media.sortOrder)).all();
  const primaryMedia = new Map<string, string>();
  for (const row of primaryRows) if (!primaryMedia.has(row.personId)) primaryMedia.set(row.personId, row.id);

  const childrenByFamily = new Map<string, string[]>();
  for (const child of childRows) {
    let children = childrenByFamily.get(child.familyId);
    if (!children) childrenByFamily.set(child.familyId, children = []);
    children.push(child.personId);
  }
  const recentMap = computeTreeRecentActivity(db, treeId, { now: clock?.().getTime(), redact });

  const graphPeople: GraphPerson[] = peopleRows.map((person) => {
    const name = [person.given, person.surname].filter(Boolean).join(' ').trim();
    const recent = recentMap.get(person.id);
    return {
      id: person.id,
      n: name || person.nickname || 'Unknown',
      g: person.given,
      s: person.surname,
      x: person.sex === 'M' || person.sex === 'F' ? person.sex : 'U',
      ...(person.birthYear !== null ? { b: person.birthYear } : {}),
      ...(person.deathYear !== null ? { d: person.deathYear } : {}),
      ...(person.birthDate ? { bd: person.birthDate } : {}),
      ...(person.deathDate ? { dd: person.deathDate } : {}),
      ...(person.birthPlace ? { bp: person.birthPlace } : {}),
      ...(person.deathPlace ? { dp: person.deathPlace } : {}),
      ...(primaryMedia.has(person.id) ? { ph: primaryMedia.get(person.id)! } : {}),
      ...(person.deceased ? { dc: 1 as const } : {}),
      ...(person.confidence !== null ? { cf: person.confidence } : {}),
      ...(recent ? { nu: recent.at, nk: recent.kinds } : {}),
    };
  });
  const graphFamilies: GraphFamily[] = familyRows.map((family) => ({
    id: family.id,
    ...(family.husbandId ? { h: family.husbandId } : {}),
    ...(family.wifeId ? { w: family.wifeId } : {}),
    c: childrenByFamily.get(family.id) ?? [],
    ...(family.marriageYear !== null ? { my: family.marriageYear } : {}),
    ...(family.marriageDate ? { md: family.marriageDate } : {}),
    ...(family.marriagePlace ? { mp: family.marriagePlace } : {}),
  }));
  const chosenHome = tree.homePersonId && graphPeople.some((p) => p.id === tree.homePersonId) ? tree.homePersonId : undefined;
  const first = chosenHome
    ? undefined
    : (db.all(sql`SELECT id FROM people WHERE tree_id = ${treeId} ORDER BY created_at ASC, rowid ASC LIMIT 1`) as Array<{ id: string }>)[0]?.id;
  const homeId = chosenHome ?? first;
  const graph: TreeGraph = {
    tree: { id: tree.id, name: tree.name },
    people: graphPeople,
    families: graphFamilies,
    ...(homeId ? { homeId } : {}),
  };
  if (redact) redactGraph(graph, redact, redact.redactLiving ? livingSet(db, treeId, clock) : new Set<string>());
  return graph;
}
