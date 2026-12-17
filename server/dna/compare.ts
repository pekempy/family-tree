import type { DnaComparisonDTO, DnaSharedSegment } from '../../shared/types.js';
import { decodeDnaBuffer, isAutosome, parseDnaText } from './parser.js';

/** GRCh37 autosomal physical lengths in Mb. */
export const CHROM_LENGTHS_MB: Record<string, number> = {
  '1': 249.3, '2': 243.2, '3': 198.0, '4': 191.2, '5': 180.9, '6': 171.1,
  '7': 159.1, '8': 146.4, '9': 141.2, '10': 135.5, '11': 135.0, '12': 133.9,
  '13': 115.2, '14': 107.3, '15': 102.5, '16': 90.4, '17': 81.2, '18': 78.1,
  '19': 59.1, '20': 63.0, '21': 48.1, '22': 51.3,
};

/** Approximate sex-averaged genetic map lengths (cM) per GRCh37 autosome (~3,525 cM total). */
const CHROM_LENGTHS_CM: Record<string, number> = {
  '1': 286, '2': 269, '3': 223, '4': 215, '5': 204, '6': 192,
  '7': 187, '8': 168, '9': 166, '10': 181, '11': 158, '12': 175,
  '13': 126, '14': 120, '15': 142, '16': 134, '17': 129, '18': 118,
  '19': 108, '20': 108, '21': 63, '22': 74,
};

const MIN_IBD1_CM = 7.0;
const MIN_IBD1_SNPS = 300;
const MIN_IBD2_CM = 5.0;
const MIN_IBD2_SNPS = 200;
const MAX_GAP_BP = 3_500_000;
const MAX_ERR_IN_SEG = 2;

interface CompactSite {
  pos: number;
  a1: number;
  a2: number;
}

function loadAutosomalCalls(buffer: Buffer): Map<string, CompactSite[]> {
  const text = decodeDnaBuffer(buffer);
  const byChrom = new Map<string, CompactSite[]>();

  parseDnaText(text, ({ chrom, pos, genotype }) => {
    if (!isAutosome(chrom) || genotype.length !== 2) return;
    let list = byChrom.get(chrom);
    if (!list) {
      list = [];
      byChrom.set(chrom, list);
    }
    const c1 = genotype.charCodeAt(0);
    const c2 = genotype.charCodeAt(1);
    list.push({ pos, a1: c1 <= c2 ? c1 : c2, a2: c1 <= c2 ? c2 : c1 });
  });

  for (const list of byChrom.values()) {
    let sorted = true;
    for (let i = 1; i < list.length; i++) {
      if (list[i].pos < list[i - 1].pos) { sorted = false; break; }
    }
    if (!sorted) list.sort((x, y) => x.pos - y.pos);
  }
  return byChrom;
}

function ibsState(x: CompactSite, y: CompactSite): 0 | 1 | 2 {
  if (x.a1 === y.a1 && x.a2 === y.a2) return 2;
  if (x.a1 === y.a1 || x.a1 === y.a2 || x.a2 === y.a1 || x.a2 === y.a2) return 1;
  return 0;
}

interface MergedSite {
  pos: number;
  ibs: 0 | 1 | 2;
}

function cmForSpan(chrom: string, startBp: number, endBp: number): number {
  const mb = Math.max(0, (endBp - startBp) / 1_000_000);
  const totalMb = CHROM_LENGTHS_MB[chrom] ?? 100;
  const totalCm = CHROM_LENGTHS_CM[chrom] ?? 100;
  return mb * (totalCm / totalMb);
}

function findRuns(
  chrom: string,
  sites: MergedSite[],
  minIbs: 1 | 2,
  minCm: number,
  minSnps: number,
  maxErrors: number,
): Array<{ startIdx: number; endIdx: number; start: number; end: number; cm: number; snps: number }> {
  const out: Array<{ startIdx: number; endIdx: number; start: number; end: number; cm: number; snps: number }> = [];
  let start = 0;
  const errIdx: number[] = [];

  const maybeEmit = (s: number, e: number) => {
    while (s <= e && sites[s].ibs < minIbs) s++;
    while (e >= s && sites[e].ibs < minIbs) e--;
    const snps = e - s + 1;
    if (snps < minSnps) return;
    const cm = cmForSpan(chrom, sites[s].pos, sites[e].pos);
    if (cm >= minCm) {
      out.push({ startIdx: s, endIdx: e, start: sites[s].pos, end: sites[e].pos, cm, snps });
    }
  };

  for (let i = 0; i < sites.length; i++) {
    if (i > start && sites[i].pos - sites[i - 1].pos > MAX_GAP_BP) {
      maybeEmit(start, i - 1);
      start = i;
      errIdx.length = 0;
    }

    if (sites[i].ibs < minIbs) {
      if (errIdx.length < maxErrors) {
        errIdx.push(i);
      } else {
        maybeEmit(start, i - 1);
        const oldest = errIdx.shift()!;
        start = oldest + 1;
        errIdx.push(i);
      }
    }
  }

  maybeEmit(start, sites.length - 1);
  return out;
}

export function estimateRelationship(totalCm: number, ibd2Cm: number, ibd2Rate: number): string {
  if (ibd2Cm >= 2800 || (totalCm >= 3000 && ibd2Rate >= 0.95)) {
    return 'Same person or identical twins';
  }
  if (totalCm >= 2376 && ibd2Cm < 200) {
    return 'Parent / child';
  }
  if (totalCm >= 1613 && ibd2Cm >= 200) {
    return 'Full siblings';
  }
  if (totalCm >= 1201) {
    return 'Grandparent / grandchild, half-sibling, aunt/uncle, or niece/nephew';
  }
  if (totalCm >= 396) {
    return '1st cousin, great-grandparent, half-aunt/uncle, or great-aunt/uncle';
  }
  if (totalCm >= 102) {
    return '1st cousin once removed, half-1st cousin, or 2nd cousin';
  }
  if (totalCm >= 41) {
    return '2nd–3rd cousin (or equivalent distant relative)';
  }
  if (totalCm >= 7) {
    return 'Distant relative (3rd–5th cousin or beyond)';
  }
  return 'No significant shared DNA detected (unrelated or very distant)';
}

export function compareDnaBuffers(
  personAId: string,
  bufA: Buffer,
  personBId: string,
  bufB: Buffer,
): DnaComparisonDTO {
  const mapA = loadAutosomalCalls(bufA);
  const mapB = loadAutosomalCalls(bufB);

  let sharedSnps = 0;
  let ibd0Count = 0;
  let ibd1Count = 0;
  let ibd2Count = 0;
  const segments: DnaSharedSegment[] = [];

  for (let c = 1; c <= 22; c++) {
    const chrom = String(c);
    const listA = mapA.get(chrom);
    const listB = mapB.get(chrom);
    if (!listA?.length || !listB?.length) continue;

    const merged: MergedSite[] = [];
    let i = 0;
    let j = 0;
    while (i < listA.length && j < listB.length) {
      const pa = listA[i].pos;
      const pb = listB[j].pos;
      if (pa === pb) {
        const state = ibsState(listA[i], listB[j]);
        merged.push({ pos: pa, ibs: state });
        sharedSnps++;
        if (state === 0) ibd0Count++;
        else if (state === 1) ibd1Count++;
        else ibd2Count++;
        i++;
        j++;
      } else if (pa < pb) {
        i++;
      } else {
        j++;
      }
    }

    if (merged.length < MIN_IBD1_SNPS) continue;

    const ibd1Runs = findRuns(chrom, merged, 1, MIN_IBD1_CM, MIN_IBD1_SNPS, MAX_ERR_IN_SEG);
    const ibd2Runs = findRuns(chrom, merged, 2, MIN_IBD2_CM, MIN_IBD2_SNPS, 1);

    // Emit non-overlapping IBD1 / IBD2 segments along the chromosome
    for (const r1 of ibd1Runs) {
      const overlapping2 = ibd2Runs.filter((r2) => r2.start >= r1.start && r2.end <= r1.end);
      if (!overlapping2.length) {
        const lengthMb = Math.round(((r1.end - r1.start) / 1_000_000) * 100) / 100;
        segments.push({
          chrom,
          start: r1.start,
          end: r1.end,
          lengthMb,
          cm: Math.round(r1.cm * 10) / 10,
          snps: r1.snps,
          ibd: 1,
        });
        continue;
      }

      let cursorStart = r1.start;
      for (const r2 of overlapping2) {
        if (r2.start > cursorStart) {
          const cm = cmForSpan(chrom, cursorStart, r2.start);
          if (cm >= 1.5) {
            segments.push({
              chrom,
              start: cursorStart,
              end: r2.start,
              lengthMb: Math.round(((r2.start - cursorStart) / 1_000_000) * 100) / 100,
              cm: Math.round(cm * 10) / 10,
              snps: Math.max(1, Math.round((r2.start - cursorStart) / Math.max(1, r1.end - r1.start) * r1.snps)),
              ibd: 1,
            });
          }
        }
        segments.push({
          chrom,
          start: r2.start,
          end: r2.end,
          lengthMb: Math.round(((r2.end - r2.start) / 1_000_000) * 100) / 100,
          cm: Math.round(r2.cm * 10) / 10,
          snps: r2.snps,
          ibd: 2,
        });
        cursorStart = r2.end;
      }
      if (r1.end > cursorStart) {
        const cm = cmForSpan(chrom, cursorStart, r1.end);
        if (cm >= 1.5) {
          segments.push({
            chrom,
            start: cursorStart,
            end: r1.end,
            lengthMb: Math.round(((r1.end - cursorStart) / 1_000_000) * 100) / 100,
            cm: Math.round(cm * 10) / 10,
            snps: Math.max(1, Math.round((r1.end - cursorStart) / Math.max(1, r1.end - r1.start) * r1.snps)),
            ibd: 1,
          });
        }
      }
    }
  }

  const ibd1Cm = Math.round(segments.filter((s) => s.ibd === 1).reduce((acc, s) => acc + s.cm, 0) * 10) / 10;
  const ibd2Cm = Math.round(segments.filter((s) => s.ibd === 2).reduce((acc, s) => acc + s.cm, 0) * 10) / 10;
  const totalCm = Math.round((ibd1Cm + ibd2Cm) * 10) / 10;
  const largestSegmentCm = segments.length ? Math.max(...segments.map((s) => s.cm)) : 0;

  const ibd0Rate = sharedSnps > 0 ? Math.round((ibd0Count / sharedSnps) * 10000) / 10000 : 0;
  const ibd1Rate = sharedSnps > 0 ? Math.round((ibd1Count / sharedSnps) * 10000) / 10000 : 0;
  const ibd2Rate = sharedSnps > 0 ? Math.round((ibd2Count / sharedSnps) * 10000) / 10000 : 0;

  return {
    personAId,
    personBId,
    sharedSnps,
    ibd0Rate,
    ibd1Rate,
    ibd2Rate,
    totalCm,
    ibd1Cm,
    ibd2Cm,
    largestSegmentCm,
    segmentCount: segments.length,
    estimatedRelation: estimateRelationship(totalCm, ibd2Cm, ibd2Rate),
    segments,
    chromLengthsMb: CHROM_LENGTHS_MB,
  };
}
