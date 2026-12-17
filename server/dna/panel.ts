import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DnaComboCall, DnaMarkerCall, DnaMarkerCategory, DnaPopulation } from '../../shared/types.js';

export interface PanelMarkerDef {
  rsid: string;
  aliases: string[];
  category: DnaMarkerCategory;
  gene: string;
  label: string;
  ref: string;
  effect: string;
  interp0: string;
  interp1: string;
  interp2: string;
  note: string;
}

export type PopulationFreqs = Partial<Record<DnaPopulation, number>>;

export interface PanelReference {
  markers: PanelMarkerDef[];
  allRsids: Set<string>;
  frequencies: Map<string, PopulationFreqs>;
}

const COMP: Record<string, string> = { A: 'T', T: 'A', C: 'G', G: 'C', I: 'I', D: 'D' };
const POPS: DnaPopulation[] = ['AFR', 'AMR', 'EAS', 'EUR', 'SAS'];
const VALID_CATS = new Set<DnaMarkerCategory>(['ancestry', 'trait', 'health', 'carrier', 'pgx']);

let cachedPanel: PanelReference | null = null;

function resolveDataDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'data'),
    path.join(here, 'dna', 'data'),
    path.resolve(process.cwd(), 'dist', 'server', 'dna', 'data'),
    path.resolve(process.cwd(), 'server', 'dna', 'data'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'markers.tsv'))) return dir;
  }
  throw new Error(`DNA marker reference data not found (checked ${candidates.join(', ')})`);
}

function parseTsv(filePath: string): Array<Record<string, string>> {
  const text = fs.readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0 && !l.startsWith('#'));
  if (!lines.length) return [];
  const headers = lines[0].split('\t').map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = (cols[j] ?? '').trim();
    rows.push(obj);
  }
  return rows;
}

export function loadPanelReference(): PanelReference {
  if (cachedPanel) return cachedPanel;
  const dir = resolveDataDir();
  const markerRows = parseTsv(path.join(dir, 'markers.tsv'));
  const freqRows = parseTsv(path.join(dir, 'marker_frequencies.tsv'));

  const markers: PanelMarkerDef[] = [];
  const allRsids = new Set<string>();

  for (const row of markerRows) {
    const cat = row.category as DnaMarkerCategory;
    if (!row.rsid || !VALID_CATS.has(cat)) continue;
    const aliases = (row.aliases || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    markers.push({
      rsid: row.rsid,
      aliases,
      category: cat,
      gene: row.gene || '',
      label: row.label || '',
      ref: (row.ref || '').toUpperCase(),
      effect: (row.effect || '').toUpperCase(),
      interp0: row.interp0 || '',
      interp1: row.interp1 || '',
      interp2: row.interp2 || '',
      note: row.note || '',
    });
    allRsids.add(row.rsid);
    for (const a of aliases) allRsids.add(a);
  }

  const frequencies = new Map<string, PopulationFreqs>();
  for (const row of freqRows) {
    if (!row.rsid) continue;
    const pops: PopulationFreqs = {};
    for (const p of POPS) {
      const n = Number.parseFloat(row[p]);
      if (Number.isFinite(n)) pops[p] = n;
    }
    frequencies.set(row.rsid, pops);
  }

  cachedPanel = { markers, allRsids, frequencies };
  return cachedPanel;
}

/** Hardy-Weinberg genotype frequency given effect-allele count n, ploidy (1 or 2), and effect-allele frequency p. */
export function genotypeFrequency(n: number, ploidy: number, af: number): number {
  const p = Math.min(1, Math.max(0, af));
  if (ploidy === 1) return n === 1 ? p : 1 - p;
  if (n === 0) return (1 - p) * (1 - p);
  if (n === 1) return 2 * p * (1 - p);
  return p * p;
}

export interface ObservedSite {
  chrom: string;
  pos: number;
  genotype: string;
}

export function evaluateMarker(
  def: PanelMarkerDef,
  observed: Map<string, ObservedSite>,
  frequencies: Map<string, PopulationFreqs>,
): DnaMarkerCall {
  const ids = [def.rsid, ...def.aliases];
  const matchedRsid = ids.find((id) => observed.has(id));
  const site = matchedRsid ? observed.get(matchedRsid) : undefined;

  const base: Omit<DnaMarkerCall, 'genotype' | 'status' | 'interpretation'> = {
    rsid: def.rsid,
    ...(matchedRsid && matchedRsid !== def.rsid ? { matchedRsid } : {}),
    category: def.category,
    gene: def.gene,
    label: def.label,
    ref: def.ref,
    effect: def.effect,
    ...(def.note ? { note: def.note } : {}),
  };

  if (!site) {
    return { ...base, genotype: 'not on array', status: 'not_on_array', interpretation: '' };
  }

  if (!site.genotype) {
    return { ...base, chrom: site.chrom, pos: site.pos, genotype: 'no call', status: 'no_call', interpretation: '' };
  }

  let gt = site.genotype;
  const alleles = new Set(gt.split(''));
  const expected = new Set([def.ref, def.effect]);
  let flipped = false;

  const allIn = (set: Set<string>, target: Set<string>) => [...set].every((a) => target.has(a));

  if (!allIn(alleles, expected)) {
    const compRef = COMP[def.ref] ?? '?';
    const compEff = COMP[def.effect] ?? '?';
    const compExpected = new Set([compRef, compEff]);
    const ambiguous = expected.size === compExpected.size && [...expected].every((a) => compExpected.has(a));
    if (allIn(alleles, compExpected) && !ambiguous) {
      gt = gt.split('').map((a) => COMP[a] ?? a).join('');
      flipped = true;
    } else {
      return {
        ...base,
        chrom: site.chrom,
        pos: site.pos,
        genotype: site.genotype,
        status: 'mismatch',
        interpretation: `Allele mismatch: observed ${site.genotype}, expected ${def.ref}/${def.effect} (possible strand issue); not interpreted.`,
      };
    }
  }

  const effectCount = gt.split('').filter((a) => a === def.effect).length;
  const ploidy = gt.length;
  const interpIdx = ploidy === 2 ? effectCount : (effectCount === 1 ? 2 : 0);
  const interpRaw = interpIdx === 0 ? def.interp0 : interpIdx === 1 ? def.interp1 : def.interp2;
  let interpretation = interpRaw || `${effectCount} copy(ies) of effect allele ${def.effect}`;
  if (ploidy === 1) interpretation += ' (hemizygous)';
  if (flipped) interpretation += ' [strand-flipped relative to reference; genotype shown as reported]';

  const popAfs = frequencies.get(def.rsid);
  let freq: PopulationFreqs | undefined;
  if (popAfs) {
    freq = {};
    for (const p of POPS) {
      const af = popAfs[p];
      if (af !== undefined) freq[p] = Math.round(genotypeFrequency(effectCount, ploidy, af) * 10000) / 10000;
    }
  }

  return {
    ...base,
    chrom: site.chrom,
    pos: site.pos,
    genotype: site.genotype,
    status: 'called',
    effectCount,
    ploidy,
    ...(flipped ? { flipped: true } : {}),
    interpretation,
    ...(freq ? { freq } : {}),
  };
}

export function evaluateCombos(observed: Map<string, ObservedSite>): DnaComboCall[] {
  const gtOf = (rsid: string) => observed.get(rsid)?.genotype || '';
  const combos: DnaComboCall[] = [];

  // APOE (health)
  const a = gtOf('rs429358');
  const b = gtOf('rs7412');
  if (a.length === 2 && b.length === 2 && /^[TC]{2}$/.test(a) && /^[CT]{2}$/.test(b)) {
    const e4 = (a[0] === 'C' ? 1 : 0) + (a[1] === 'C' ? 1 : 0);
    const e2 = (b[0] === 'T' ? 1 : 0) + (b[1] === 'T' ? 1 : 0);
    let label = 'unresolvable';
    if (e4 + e2 <= 2) {
      const alleles: string[] = [
        ...Array(e2).fill('ε2'),
        ...Array(2 - e4 - e2).fill('ε3'),
        ...Array(e4).fill('ε4'),
      ];
      label = alleles.join('/');
    }
    const notes: Record<string, string> = {
      'ε3/ε3': "Most common genotype; baseline population risk for Alzheimer's and lipids.",
      'ε3/ε4': "One ε4 copy (~2–3× population Alzheimer's odds); associated with higher LDL.",
      'ε4/ε4': "Two ε4 copies (substantially elevated Alzheimer's odds, ~8–12×); consider discussing with a clinician or genetic counselor.",
      'ε2/ε3': "One ε2 copy; modestly lower Alzheimer's odds. Type III hyperlipidemia risk applies only when homozygous.",
      'ε2/ε2': "Two ε2 copies; lower Alzheimer's odds, predisposition to type III hyperlipidemia.",
      'ε2/ε4': 'One protective and one risk allele (rarely ε1/ε3); roughly ε3/ε4-like risk.',
    };
    combos.push({
      id: 'apoe',
      category: 'health',
      title: 'APOE genotype',
      reading: `${label} (rs429358 ${a}, rs7412 ${b})`,
      note: notes[label] ?? '',
    });
  }

  // ABO blood group (trait)
  const o = gtOf('rs8176719');
  const bb = gtOf('rs8176746');
  if (o.length === 2 && bb.length === 2 && /^[ID]{2}$/.test(o) && /^[GT]{2}$/.test(bb)) {
    const nO = (o[0] === 'D' ? 1 : 0) + (o[1] === 'D' ? 1 : 0);
    const nB = (bb[0] === 'T' ? 1 : 0) + (bb[1] === 'T' ? 1 : 0);
    let grp: string;
    if (nO === 2) grp = 'O';
    else if (nB >= 1 && nO === 1) grp = 'B (B/O)';
    else if (nB === 2) grp = 'B (B/B)';
    else if (nB === 1) grp = 'AB';
    else if (nO === 1) grp = 'A (A/O)';
    else grp = 'A (A/A)';
    combos.push({
      id: 'abo',
      category: 'trait',
      title: 'ABO blood group',
      reading: `${grp} (rs8176719 ${o}, rs8176746 ${bb})`,
      note: 'Rh (+/-) is not typed on consumer arrays; A1 vs A2 subgroups are not distinguished.',
    });
  }

  // Lactase persistence (trait)
  const l1 = gtOf('rs4988235');
  const l2 = gtOf('rs182549');
  if (l1) {
    const persistent = l1.includes('A') || l2.includes('T');
    combos.push({
      id: 'lct',
      category: 'trait',
      title: 'Lactase persistence',
      reading: persistent ? 'Persistent (likely digests lactose as an adult)' : 'Non-persistent (likely adult lactose intolerance)',
      note: 'Based on European -13910 (rs4988235) and -22018 (rs182549) variants; non-European persistence alleles are rarely typed on arrays.',
    });
  }

  // TAS2R38 bitter taste (trait)
  const t1 = gtOf('rs713598');
  const t2 = gtOf('rs1726866');
  const t3 = gtOf('rs10246939');
  if (t1.length === 2 && t2.length === 2 && t3.length === 2) {
    const pav = (t1[0] === 'G' ? 1 : 0) + (t1[1] === 'G' ? 1 : 0)
      + (t2[0] === 'G' ? 1 : 0) + (t2[1] === 'G' ? 1 : 0)
      + (t3[0] === 'C' ? 1 : 0) + (t3[1] === 'C' ? 1 : 0);
    const reading = pav === 6
      ? 'PAV/PAV: strong bitter taster'
      : pav === 0
        ? 'AVI/AVI: non-taster'
        : 'PAV/AVI or mixed: medium bitter taster';
    combos.push({
      id: 'tas2r38',
      category: 'trait',
      title: 'TAS2R38 bitter taste (PTC/PROP)',
      reading,
      note: `Haplotype score ${pav}/6 across rs713598 (${t1}), rs1726866 (${t2}), rs10246939 (${t3}).`,
    });
  }

  return combos;
}

export function evaluatePanel(observed: Map<string, ObservedSite>): { markers: DnaMarkerCall[]; combos: DnaComboCall[] } {
  const ref = loadPanelReference();
  const markers = ref.markers.map((def) => evaluateMarker(def, observed, ref.frequencies));
  const combos = evaluateCombos(observed);
  return { markers, combos };
}
