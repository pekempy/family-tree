import type { DnaChromStat, DnaReport, DnaRohRun, DnaRohSummary, DnaRsidLookup, Sex } from '../../shared/types.js';
import { CHROM_ORDER, decodeDnaBuffer, isAutosome, parseDnaText } from './parser.js';
import { evaluateMarker, evaluatePanel, loadPanelReference, type ObservedSite } from './panel.js';

const ROH_MIN_MB = 3.0;
const ROH_MIN_SNPS = 150;
const ROH_MAX_HETS = 2;
const ROH_MAX_GAP_BP = 1_500_000;
const AUTOSOMAL_GENOME_MB = 2881;

interface ChromCounter {
  total: number;
  called: number;
  noCall: number;
  het: number;
}

interface RohPoint {
  pos: number;
  het: boolean;
}

function detectRohOnChrom(chrom: string, points: RohPoint[]): DnaRohRun[] {
  if (points.length < ROH_MIN_SNPS) return [];
  // Ensure ascending genomic order
  let sorted = true;
  for (let i = 1; i < points.length; i++) {
    if (points[i].pos < points[i - 1].pos) { sorted = false; break; }
  }
  if (!sorted) points.sort((a, b) => a.pos - b.pos);

  const runs: DnaRohRun[] = [];
  let start = 0;
  const hetIndices: number[] = [];

  const maybeEmit = (s: number, e: number, hets: number) => {
    const snps = e - s + 1;
    if (snps < ROH_MIN_SNPS) return;
    const lengthMb = (points[e].pos - points[s].pos) / 1_000_000;
    if (lengthMb >= ROH_MIN_MB) {
      runs.push({
        chrom,
        start: points[s].pos,
        end: points[e].pos,
        lengthMb: Math.round(lengthMb * 100) / 100,
        snps,
        hetCount: hets,
      });
    }
  };

  for (let i = 0; i < points.length; i++) {
    if (i > start && points[i].pos - points[i - 1].pos > ROH_MAX_GAP_BP) {
      maybeEmit(start, i - 1, hetIndices.length);
      start = i;
      hetIndices.length = 0;
    }

    if (points[i].het) {
      if (hetIndices.length < ROH_MAX_HETS) {
        hetIndices.push(i);
      } else {
        maybeEmit(start, i - 1, hetIndices.length);
        // Advance start past the earliest heterozygous call in the current window
        const oldestHet = hetIndices.shift()!;
        start = oldestHet + 1;
        hetIndices.push(i);
      }
    }
  }

  maybeEmit(start, points.length - 1, hetIndices.length);
  return runs;
}

function summarizeRoh(runs: DnaRohRun[]): DnaRohSummary {
  runs.sort((a, b) => b.lengthMb - a.lengthMb);
  const totalMb = Math.round(runs.reduce((sum, r) => sum + r.lengthMb, 0) * 100) / 100;
  const longestMb = runs.length ? runs[0].lengthMb : 0;
  const fRoh = Math.round((totalMb / AUTOSOMAL_GENOME_MB) * 10000) / 10000;

  let interpretation: string;
  if (totalMb < 20) {
    interpretation = 'Typical outbred range — short background runs reflect normal distant shared ancestry.';
  } else if (totalMb < 50) {
    interpretation = 'Mildly elevated ROH — common in populations with historical founder effects or modest regional endogamy.';
  } else if (totalMb < 150) {
    interpretation = 'Noticeable ROH — consistent with elevated population endogamy or distant parental relatedness (e.g. 2nd–3rd cousins).';
  } else {
    interpretation = 'Substantial ROH — consistent with close parental relatedness or strong multi-generational endogamy.';
  }

  return { runs, count: runs.length, totalMb, longestMb, fRoh, interpretation };
}

export function analyzeDnaBuffer(buffer: Buffer, recordedSex?: Sex): DnaReport {
  const text = decodeDnaBuffer(buffer);
  const panelRef = loadPanelReference();

  const chromCounts = new Map<string, ChromCounter>();
  const autosomePoints = new Map<string, RohPoint[]>();
  const observedPanel = new Map<string, ObservedSite>();

  let totalSnps = 0;
  let calledSnps = 0;
  let noCallSnps = 0;
  let autosomalSnps = 0;
  let autosomalCalled = 0;
  let autosomalHet = 0;

  const meta = parseDnaText(text, ({ rsid, chrom, pos, genotype }) => {
    totalSnps++;
    let counter = chromCounts.get(chrom);
    if (!counter) {
      counter = { total: 0, called: 0, noCall: 0, het: 0 };
      chromCounts.set(chrom, counter);
    }
    counter.total++;

    const called = genotype.length > 0;
    const het = genotype.length === 2 && genotype[0] !== genotype[1];
    if (called) {
      calledSnps++;
      counter.called++;
      if (het) counter.het++;
    } else {
      noCallSnps++;
      counter.noCall++;
    }

    if (isAutosome(chrom)) {
      autosomalSnps++;
      if (called) {
        autosomalCalled++;
        if (het) autosomalHet++;
        let arr = autosomePoints.get(chrom);
        if (!arr) {
          arr = [];
          autosomePoints.set(chrom, arr);
        }
        arr.push({ pos, het });
      }
    }

    if (panelRef.allRsids.has(rsid)) {
      observedPanel.set(rsid, { chrom, pos, genotype });
    }
  });

  const callRate = totalSnps > 0 ? calledSnps / totalSnps : 0;
  const autosomalHetRate = autosomalCalled > 0 ? autosomalHet / autosomalCalled : 0;

  const xStat = chromCounts.get('X') ?? { total: 0, called: 0, noCall: 0, het: 0 };
  const yStat = chromCounts.get('Y') ?? { total: 0, called: 0, noCall: 0, het: 0 };
  const mtStat = chromCounts.get('MT') ?? { total: 0, called: 0, noCall: 0, het: 0 };

  const xHetRate = xStat.called > 0 ? xStat.het / xStat.called : null;
  const yCallRate = yStat.total > 0 ? yStat.called / yStat.total : null;

  let inferredSex: Sex = 'U';
  let inferredSexDetail = 'Insufficient X/Y data to infer genetic sex.';
  if (xStat.called >= 100 && xHetRate !== null) {
    const xPct = `${(xHetRate * 100).toFixed(2)}%`;
    const yNote = yCallRate !== null ? `, Y call rate ${(yCallRate * 100).toFixed(0)}%` : ' (no Y markers in file)';
    if (xHetRate < 0.02) {
      if (yCallRate === null || yCallRate > 0.5) {
        inferredSex = 'M';
        inferredSexDetail = `Male (XY) — X heterozygosity ${xPct}${yNote}`;
      } else {
        inferredSex = 'U';
        inferredSexDetail = `Ambiguous — low X heterozygosity (${xPct}) with low Y call rate (${(yCallRate * 100).toFixed(0)}%)`;
      }
    } else if (xHetRate > 0.1) {
      if (yCallRate === null || yCallRate < 0.25) {
        inferredSex = 'F';
        inferredSexDetail = `Female (XX) — X heterozygosity ${xPct}${yNote}`;
      } else {
        inferredSex = 'U';
        inferredSexDetail = `Ambiguous — elevated X heterozygosity (${xPct}) with high Y call rate (${(yCallRate * 100).toFixed(0)}%)`;
      }
    } else {
      inferredSex = 'U';
      inferredSexDetail = `Ambiguous — intermediate X heterozygosity (${xPct})${yNote}`;
    }
  }

  const flags: string[] = [];
  if (totalSnps < 50_000) flags.push(`Low marker count (${totalSnps.toLocaleString()} SNPs); array may be partial or filtered.`);
  if (1 - callRate > 0.02) flags.push(`Elevated no-call rate (${((1 - callRate) * 100).toFixed(2)}%, expected < 2%).`);
  if (autosomalCalled > 1000 && (autosomalHetRate < 0.2 || autosomalHetRate > 0.4)) {
    flags.push(`Unusual autosomal heterozygosity (${(autosomalHetRate * 100).toFixed(1)}%, typical 20–40%).`);
  }
  if ((recordedSex === 'M' || recordedSex === 'F') && (inferredSex === 'M' || inferredSex === 'F') && recordedSex !== inferredSex) {
    flags.push(`Genetic sex (${inferredSex === 'M' ? 'Male' : 'Female'}) differs from sex recorded in tree (${recordedSex === 'M' ? 'Male' : 'Female'}).`);
  }

  const chroms: DnaChromStat[] = [];
  const seen = new Set<string>();
  for (const c of CHROM_ORDER) {
    const stat = chromCounts.get(c);
    if (!stat) continue;
    seen.add(c);
    chroms.push({
      chrom: c,
      total: stat.total,
      called: stat.called,
      noCall: stat.noCall,
      het: stat.het,
      hetRate: stat.called > 0 ? Math.round((stat.het / stat.called) * 10000) / 10000 : 0,
    });
  }
  for (const [c, stat] of chromCounts) {
    if (seen.has(c)) continue;
    chroms.push({
      chrom: c,
      total: stat.total,
      called: stat.called,
      noCall: stat.noCall,
      het: stat.het,
      hetRate: stat.called > 0 ? Math.round((stat.het / stat.called) * 10000) / 10000 : 0,
    });
  }

  const rohRuns: DnaRohRun[] = [];
  for (let i = 1; i <= 22; i++) {
    const c = String(i);
    const pts = autosomePoints.get(c);
    if (pts) rohRuns.push(...detectRohOnChrom(c, pts));
  }
  const roh = summarizeRoh(rohRuns);
  const { markers, combos } = evaluatePanel(observedPanel);

  return {
    qc: {
      vendor: meta.vendor,
      build: meta.build,
      totalSnps,
      calledSnps,
      noCallSnps,
      callRate: Math.round(callRate * 10000) / 10000,
      autosomalSnps,
      autosomalHetRate: Math.round(autosomalHetRate * 10000) / 10000,
      xTotal: xStat.total,
      xCalled: xStat.called,
      xHetRate: xHetRate !== null ? Math.round(xHetRate * 10000) / 10000 : null,
      yTotal: yStat.total,
      yCalled: yStat.called,
      yCallRate: yCallRate !== null ? Math.round(yCallRate * 10000) / 10000 : null,
      mtTotal: mtStat.total,
      mtCalled: mtStat.called,
      inferredSex,
      inferredSexDetail,
      flags,
      chroms,
    },
    roh,
    markers,
    combos,
    analyzedAt: Date.now(),
  };
}

export function lookupRsidInBuffer(buffer: Buffer, queryRsid: string): DnaRsidLookup {
  const target = queryRsid.trim();
  const targetLower = target.toLowerCase();
  const text = decodeDnaBuffer(buffer);
  const panelRef = loadPanelReference();
  const panelDef = panelRef.markers.find(
    (m) => m.rsid.toLowerCase() === targetLower || m.aliases.some((a) => a.toLowerCase() === targetLower),
  );
  const matchSet = new Set<string>([targetLower]);
  if (panelDef) {
    matchSet.add(panelDef.rsid.toLowerCase());
    for (const a of panelDef.aliases) matchSet.add(a.toLowerCase());
  }

  let foundSite: { rsid: string; chrom: string; pos: number; genotype: string } | null = null;
  parseDnaText(text, (snp) => {
    if (!foundSite && matchSet.has(snp.rsid.toLowerCase())) {
      foundSite = snp;
    }
  });

  if (!foundSite) {
    return { rsid: target, found: false };
  }

  const site = foundSite as { rsid: string; chrom: string; pos: number; genotype: string };
  let panel;
  if (panelDef) {
    const obs = new Map<string, ObservedSite>([[site.rsid, { chrom: site.chrom, pos: site.pos, genotype: site.genotype }]]);
    panel = evaluateMarker(panelDef, obs, panelRef.frequencies);
  }

  return {
    rsid: site.rsid,
    found: true,
    chrom: site.chrom,
    pos: site.pos,
    genotype: site.genotype || 'no call',
    ...(panel ? { panel } : {}),
  };
}
