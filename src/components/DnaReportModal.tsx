import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, ChevronDown, Dna, GitCompare, Search, ShieldAlert, Sparkles, X,
} from 'lucide-react';
import type {
  DnaComboCall, DnaComparisonDTO, DnaKitSummary, DnaMarkerCall, DnaPopulation, DnaProfileDTO, DnaRsidLookup,
  DnaVendor, TreeGraph,
} from '@shared/types';
import { api } from '../lib/api';
import { relationTo, relationshipIndexOf } from '../tree/relationship';
import { Button, cx, IconButton, Select, Spinner, TextInput } from './ui';

export type DnaTab = 'overview' | 'traits' | 'health' | 'rsid' | 'compare';

const VENDOR_LABELS: Record<DnaVendor, string> = {
  ancestry: 'AncestryDNA',
  '23andme': '23andMe',
  myheritage: 'MyHeritage',
  ftdna: 'FamilyTreeDNA',
  unknown: 'Raw DNA',
};

const POPS: Array<{ code: DnaPopulation; name: string }> = [
  { code: 'AFR', name: 'African' },
  { code: 'AMR', name: 'American' },
  { code: 'EAS', name: 'East Asian' },
  { code: 'EUR', name: 'European' },
  { code: 'SAS', name: 'South Asian' },
];

function fmtPct(v: number, decimals = 1): string {
  return `${(v * 100).toFixed(decimals)}%`;
}

function fmtFreq(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  if (v < 0.005) return '<1%';
  if (v >= 0.995 && v < 1) return '>99%';
  return `${Math.round(v * 100)}%`;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function isNotableMarker(marker: DnaMarkerCall): boolean {
  return marker.status === 'called' && (marker.effectCount ?? 0) > 0;
}

function MarkerRow({ marker }: { marker: DnaMarkerCall }) {
  const called = marker.status === 'called';
  const mismatch = marker.status === 'mismatch';
  const notable = isNotableMarker(marker);
  const clinical = marker.category === 'health' || marker.category === 'carrier' || marker.category === 'pgx';
  return (
    <div
      className={cx(
        'rounded-xl border p-3 transition',
        notable
          ? 'border-accent/40 border-l-[3px] border-l-accent bg-accent/[0.04]'
          : 'border-line bg-surface-2/40',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-sm text-ink">{marker.gene}</span>
            <span className="text-sm text-ink-2">· {marker.label}</span>
            {notable && (
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                {clinical
                  ? marker.effectCount === 2 ? 'Homozygous variant' : 'Variant'
                  : 'Notable'}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-3">
            <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{marker.rsid}</code>
            {marker.matchedRsid && <span>via {marker.matchedRsid}</span>}
            {marker.chrom && marker.pos !== undefined && (
              <span className="tabular-nums">chr{marker.chrom}:{marker.pos.toLocaleString()}</span>
            )}
            <span>ref {marker.ref} / effect {marker.effect}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {called && marker.effectCount !== undefined && marker.ploidy !== undefined && (
            <span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink-3 border border-line">
              {marker.effectCount}/{marker.ploidy} {marker.effect}
            </span>
          )}
          <span
            className={cx(
              'rounded-md px-2 py-0.5 font-mono text-xs font-semibold',
              notable && 'bg-accent text-accent-ink border border-accent',
              called && !notable && 'bg-surface text-ink-2 border border-line',
              mismatch && 'bg-danger/15 text-danger border border-danger/30',
              !called && !mismatch && 'bg-surface-2 text-ink-3 border border-line',
            )}
          >
            {marker.genotype}
          </span>
        </div>
      </div>

      {marker.interpretation && (
        <p className={cx('mt-2 text-sm leading-5', mismatch ? 'text-danger' : notable ? 'font-medium text-ink' : 'text-ink-2')}>
          {marker.interpretation}
        </p>
      )}
      {marker.note && <p className="mt-1 text-xs leading-4 text-ink-3">{marker.note}</p>}

      {marker.freq && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-3">
          <span className="mr-0.5">1000G genotype share:</span>
          {POPS.map(({ code, name }) => (
            <span
              key={code}
              title={`${name} (1000 Genomes Phase 3)`}
              className={cx(
                'rounded px-1.5 py-0.5 tabular-nums border',
                code === 'EUR' ? 'border-accent/30 bg-accent/10 text-ink font-medium' : 'border-line bg-surface text-ink-2',
              )}
            >
              {code} {fmtFreq(marker.freq?.[code])}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function ComboCard({ combo }: { combo: DnaComboCall }) {
  return (
    <div className="rounded-xl border border-accent/25 bg-accent/5 p-3.5">
      <div className="text-xs font-medium uppercase tracking-wide text-accent">{combo.title}</div>
      <div className="mt-1 text-sm font-semibold text-ink">{combo.reading}</div>
      {combo.note && <p className="mt-1 text-xs leading-5 text-ink-2">{combo.note}</p>}
    </div>
  );
}

function ChromosomeBrowser({ comparison }: { comparison: DnaComparisonDTO }) {
  const autosomes = Array.from({ length: 22 }, (_, i) => String(i + 1));
  const maxLen = Math.max(...Object.values(comparison.chromLengthsMb), 250);
  const byChrom = useMemo(() => {
    const map = new Map<string, typeof comparison.segments>();
    for (const seg of comparison.segments) {
      const list = map.get(seg.chrom) ?? [];
      list.push(seg);
      map.set(seg.chrom, list);
    }
    return map;
  }, [comparison.segments]);

  const rowH = 18;
  const labelW = 36;
  const barMaxW = 540;
  const rightPad = 52;
  const svgW = labelW + barMaxW + rightPad;
  const svgH = autosomes.length * rowH + 8;

  return (
    <div className="rounded-xl border border-line bg-surface-2/35 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-ink-2">Autosomal Chromosome Browser (chr1–chr22)</div>
        <div className="flex items-center gap-3 text-xs text-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-4 rounded-xs bg-accent" aria-hidden="true" />
            Half-identical (IBD1)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-4 rounded-xs bg-ok" aria-hidden="true" />
            Fully identical (IBD2)
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        role="img"
        aria-label={`Shared DNA segments across chromosomes 1 to 22: ${comparison.totalCm} cM across ${comparison.segmentCount} segments`}
        className="w-full h-auto"
      >
        {autosomes.map((chr, idx) => {
          const y = idx * rowH + 4;
          const chrMb = comparison.chromLengthsMb[chr] ?? 100;
          const barW = (chrMb / maxLen) * barMaxW;
          const segs = byChrom.get(chr) ?? [];
          const chrCm = Math.round(segs.reduce((s, x) => s + x.cm, 0) * 10) / 10;
          return (
            <g key={chr} transform={`translate(0, ${y})`}>
              <text x={labelW - 6} y={10} textAnchor="end" fontSize="10" fill="var(--c-ink-2)" className="tabular-nums">
                {chr}
              </text>
              <rect x={labelW} y={2} width={barW} height={10} rx={5} fill="var(--c-surface-2)" stroke="var(--c-line)" strokeWidth="0.75" />
              {segs.map((seg, sIdx) => {
                const sx = labelW + ((seg.start / 1_000_000) / maxLen) * barMaxW;
                const sw = Math.max(2, (((seg.end - seg.start) / 1_000_000) / maxLen) * barMaxW);
                return (
                  <rect
                    key={sIdx}
                    x={sx}
                    y={2}
                    width={sw}
                    height={10}
                    rx={2}
                    fill={seg.ibd === 2 ? 'var(--c-ok)' : 'var(--c-accent)'}
                  >
                    <title>
                      {`chr${chr}: ${(seg.start / 1_000_000).toFixed(1)}–${(seg.end / 1_000_000).toFixed(1)} Mb · ${seg.cm} cM · ${seg.snps.toLocaleString()} SNPs (IBD${seg.ibd})`}
                    </title>
                  </rect>
                );
              })}
              {chrCm > 0 && (
                <text x={labelW + barW + 6} y={10} fontSize="9.5" fill="var(--c-ink-3)" className="tabular-nums">
                  {chrCm} cM
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function DnaReportModal({
  profile,
  personName,
  recordedSex,
  graph,
  initialTab = 'overview',
  onClose,
}: {
  profile: DnaProfileDTO;
  personName: string;
  recordedSex?: 'M' | 'F' | 'U';
  graph: TreeGraph | null;
  initialTab?: DnaTab;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [tab, setTab] = useState<DnaTab>(initialTab);
  const [traitFilter, setTraitFilter] = useState<'all' | 'trait' | 'ancestry'>('all');
  const [traitQuery, setTraitQuery] = useState('');
  const [hideMissing, setHideMissing] = useState(true);
  const [traitNotableOnly, setTraitNotableOnly] = useState(false);
  const [healthNotableOnly, setHealthNotableOnly] = useState(false);

  // rsID lookup state
  const [rsidInput, setRsidInput] = useState('');
  const [rsidLoading, setRsidLoading] = useState(false);
  const [rsidError, setRsidError] = useState('');
  const [rsidResult, setRsidResult] = useState<DnaRsidLookup | null>(null);

  // Compare state
  const [kits, setKits] = useState<DnaKitSummary[] | null>(null);
  const [kitsLoading, setKitsLoading] = useState(false);
  const [compareTargetId, setCompareTargetId] = useState('');
  const [comparison, setComparison] = useState<DnaComparisonDTO | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState('');

  const { report } = profile;
  const { qc, roh } = report;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();

    // Progressive enhancement light-dismiss fallback when closedby="any" is not supported (e.g. Safari)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => { pressedOutside = outside(e); };
      const onUp = (e: PointerEvent) => { if (pressedOutside && outside(e)) dialog.close(); };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      return () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }
  }, []);

  useEffect(() => {
    if (tab !== 'compare' || kits !== null) return;
    let cancelled = false;
    setKitsLoading(true);
    api.treeDnaKits(profile.treeId)
      .then((list) => {
        if (cancelled) return;
        setKits(list);
        const others = list.filter((k) => k.personId !== profile.personId);
        if (others.length && !compareTargetId) setCompareTargetId(others[0].personId);
      })
      .catch((e: unknown) => { if (!cancelled) setCompareError((e as Error).message || 'Could not load DNA kits.'); })
      .finally(() => { if (!cancelled) setKitsLoading(false); });
    return () => { cancelled = true; };
  }, [tab, kits, profile.treeId, profile.personId, compareTargetId]);

  useEffect(() => {
    if (tab !== 'compare' || !compareTargetId) return;
    let cancelled = false;
    setCompareLoading(true);
    setCompareError('');
    setComparison(null);
    api.compareTreeDna(profile.treeId, profile.personId, compareTargetId)
      .then((res) => { if (!cancelled) setComparison(res); })
      .catch((e: unknown) => { if (!cancelled) setCompareError((e as Error).message || 'Comparison failed.'); })
      .finally(() => { if (!cancelled) setCompareLoading(false); });
    return () => { cancelled = true; };
  }, [tab, compareTargetId, profile.treeId, profile.personId]);

  const traitMarkers = useMemo(() => {
    const q = traitQuery.trim().toLowerCase();
    return report.markers.filter((m) => {
      if (m.category !== 'trait' && m.category !== 'ancestry') return false;
      if (traitFilter !== 'all' && m.category !== traitFilter) return false;
      if (hideMissing && m.status === 'not_on_array') return false;
      if (traitNotableOnly && !isNotableMarker(m)) return false;
      if (!q) return true;
      return (
        m.rsid.toLowerCase().includes(q) ||
        m.gene.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        m.interpretation.toLowerCase().includes(q)
      );
    });
  }, [report.markers, traitFilter, traitQuery, hideMissing, traitNotableOnly]);

  const traitCombos = useMemo(() => report.combos.filter((c) => c.category === 'trait'), [report.combos]);
  const healthCombos = useMemo(() => report.combos.filter((c) => c.category === 'health'), [report.combos]);
  const healthMarkers = useMemo(() => report.markers.filter((m) => m.category === 'health'), [report.markers]);
  const carrierMarkers = useMemo(() => report.markers.filter((m) => m.category === 'carrier'), [report.markers]);
  const pgxMarkers = useMemo(() => report.markers.filter((m) => m.category === 'pgx'), [report.markers]);

  const newInsights = useMemo(() => {
    const items: Array<{ tag: string; label: string; value: string; tone?: 'accent' | 'danger' }> = [];
    if (recordedSex === 'U' && (qc.inferredSex === 'M' || qc.inferredSex === 'F')) {
      items.push({
        tag: 'New',
        label: 'Genetic sex',
        value: qc.inferredSex === 'M' ? 'Male (XY) — tree sex is Unknown' : 'Female (XX) — tree sex is Unknown',
        tone: 'accent',
      });
    } else if ((recordedSex === 'M' || recordedSex === 'F') && (qc.inferredSex === 'M' || qc.inferredSex === 'F') && recordedSex !== qc.inferredSex) {
      items.push({
        tag: 'Mismatch',
        label: 'Genetic sex',
        value: `DNA indicates ${qc.inferredSex === 'M' ? 'Male' : 'Female'}, tree records ${recordedSex === 'M' ? 'Male' : 'Female'}`,
        tone: 'danger',
      });
    }
    const eye = report.markers.find((m) => m.rsid === 'rs12913832' && m.status === 'called');
    if (eye) items.push({ tag: 'From DNA', label: 'Eye color (HERC2)', value: `${eye.genotype} — ${eye.interpretation}` });
    for (const c of traitCombos) {
      items.push({ tag: 'From DNA', label: c.title, value: c.reading.replace(/\s*\([^)]*\)$/, '') });
    }
    return items;
  }, [recordedSex, qc.inferredSex, report.markers, traitCombos]);

  const notableHealthCount = useMemo(
    () => [...healthMarkers, ...carrierMarkers, ...pgxMarkers].filter(isNotableMarker).length,
    [healthMarkers, carrierMarkers, pgxMarkers],
  );

  const treeRelation = useMemo(() => {
    if (!graph || !compareTargetId) return null;
    return relationTo(relationshipIndexOf(graph, profile.personId), compareTargetId);
  }, [graph, profile.personId, compareTargetId]);

  const runRsidLookup = async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    setRsidInput(clean);
    setRsidLoading(true);
    setRsidError('');
    setRsidResult(null);
    try {
      const res = await api.lookupPersonRsid(profile.personId, clean);
      setRsidResult(res);
    } catch (e) {
      setRsidError((e as Error).message || 'Lookup failed.');
    } finally {
      setRsidLoading(false);
    }
  };

  const tabs: Array<{ id: DnaTab; label: string; icon: typeof Dna }> = [
    { id: 'overview', label: 'Overview & QC', icon: Activity },
    { id: 'traits', label: 'Traits & Ancestry', icon: Sparkles },
    { id: 'health', label: 'Health & PGx', icon: ShieldAlert },
    { id: 'rsid', label: 'rsID Lookup', icon: Search },
    { id: 'compare', label: 'Compare DNA', icon: GitCompare },
  ];

  const selectTab = (next: DnaTab, focusIdx?: number) => {
    setTab(next);
    if (focusIdx !== undefined) {
      const btn = tabRefs.current[focusIdx];
      btn?.focus();
      btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      selectTab(tabs[nextIdx].id, nextIdx);
    }
  };

  const otherKits = (kits ?? []).filter((k) => k.personId !== profile.personId);
  const calledCount = (arr: DnaMarkerCall[]) => arr.filter((m) => m.status === 'called').length;
  const notableCount = (arr: DnaMarkerCall[]) => arr.filter(isNotableMarker).length;
  const filterHealth = (arr: DnaMarkerCall[]) => (healthNotableOnly ? arr.filter(isNotableMarker) : arr);

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClose={onClose}
      className="dna-dialog m-auto w-[min(96vw,56rem)] max-h-[92dvh] rounded-2xl border border-line bg-surface shadow-card sm:max-h-[88dvh]"
    >
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-accent">
            <Dna className="size-3.5" aria-hidden="true" />
            <span>Private Local DNA Analysis</span>
          </div>
          <h1 id={titleId} className="mt-0.5 truncate font-serif text-xl font-semibold text-ink">
            {personName}
          </h1>
          <p className="mt-0.5 text-xs text-ink-3">
            {VENDOR_LABELS[profile.vendor]} · {profile.build} · {profile.calledSnps.toLocaleString()} / {profile.totalSnps.toLocaleString()} SNPs called
            {profile.originalName ? ` · ${profile.originalName}` : ''} ({formatBytes(profile.fileSize)} gz)
          </p>
        </div>
        <IconButton label="Close DNA report" onClick={() => dialogRef.current?.close()}>
          <X className="size-4" />
        </IconButton>
      </header>

      <div
        role="tablist"
        aria-label="DNA report sections"
        className="flex shrink-0 overflow-x-auto border-b border-line px-4 sm:px-5"
      >
        {tabs.map((t, idx) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => { tabRefs.current[idx] = el; }}
              id={`dna-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => selectTab(t.id, idx)}
              onKeyDown={(e) => onTabKeyDown(e, idx)}
              className={cx(
                'dna-tab flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-sm font-medium transition cursor-pointer',
                active ? 'text-accent' : 'text-ink-2 hover:text-ink',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        {/* ------------------------------------------------------------ OVERVIEW & QC */}
        {tab === 'overview' && (
          <div role="tabpanel" aria-labelledby="dna-tab-overview" className="space-y-5">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Call rate</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-ink">{fmtPct(qc.callRate, 2)}</div>
                <div className="text-xs text-ink-3 tabular-nums">{qc.noCallSnps.toLocaleString()} no-calls</div>
              </div>
              <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Genetic sex</div>
                <div className="mt-1 text-lg font-semibold text-ink">
                  {qc.inferredSex === 'M' ? 'Male (XY)' : qc.inferredSex === 'F' ? 'Female (XX)' : 'Ambiguous'}
                </div>
                <div className="text-xs text-ink-3">
                  {qc.xHetRate !== null ? `X het ${fmtPct(qc.xHetRate, 2)}` : 'No X data'}
                </div>
              </div>
              <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Autosomal het</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-ink">{fmtPct(qc.autosomalHetRate, 1)}</div>
                <div className="text-xs text-ink-3">Typical 20–40%</div>
              </div>
              <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">ROH (≥ 3 Mb)</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-ink">{roh.totalMb.toFixed(1)} Mb</div>
                <div className="text-xs text-ink-3 tabular-nums">
                  {roh.count} run{roh.count === 1 ? '' : 's'} · F<sub>ROH</sub> {(roh.fRoh * 100).toFixed(2)}%
                </div>
              </div>
            </div>

            {qc.flags.length > 0 ? (
              <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-3.5 text-sm text-danger">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  Quality-control flags
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-5">
                  {qc.flags.map((flag, i) => <li key={i}>{flag}</li>)}
                </ul>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-xl border border-ok/30 bg-ok/10 p-3.5 text-sm text-ink">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
                <div>
                  <div className="font-medium text-ink">Quality checks passed</div>
                  <p className="mt-0.5 text-xs text-ink-2">{qc.inferredSexDetail}</p>
                </div>
              </div>
            )}

            {(newInsights.length > 0 || notableHealthCount > 0) && (
              <section className="rounded-xl border border-accent/30 bg-accent/[0.05] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-4 text-accent" aria-hidden="true" />
                    <h2 className="font-serif text-base font-semibold text-ink">New information from DNA</h2>
                  </div>
                  <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent">
                    DNA-derived
                  </span>
                </div>
                {newInsights.length > 0 && (
                  <ul className="space-y-1.5 text-xs">
                    {newInsights.map((item, i) => (
                      <li key={i} className="flex flex-wrap items-baseline gap-2">
                        <span
                          className={cx(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                            item.tone === 'danger' ? 'bg-danger/15 text-danger' : 'bg-accent/15 text-accent',
                          )}
                        >
                          {item.tag}
                        </span>
                        <span className="font-medium text-ink">{item.label}:</span>
                        <span className="text-ink-2">{item.value}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button type="button" variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => selectTab('traits', 1)}>
                    Explore traits &amp; ancestry
                  </Button>
                  {notableHealthCount > 0 && (
                    <Button type="button" variant="ghost" className="px-2.5 py-1 text-xs text-accent" onClick={() => selectTab('health', 2)}>
                      {notableHealthCount} health/PGx variant{notableHealthCount === 1 ? '' : 's'} (collapsed)
                    </Button>
                  )}
                </div>
              </section>
            )}

            <section className="space-y-2.5">
              <h2 className="font-serif text-base font-semibold text-ink">Runs of Homozygosity (ROH)</h2>
              <p className="text-sm leading-6 text-ink-2">{roh.interpretation}</p>
              {roh.runs.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line bg-surface-2/60 text-ink-2">
                      <tr>
                        <th className="px-3 py-2 font-medium">Chr</th>
                        <th className="px-3 py-2 font-medium">Start – End (Mb)</th>
                        <th className="px-3 py-2 text-right font-medium">Length</th>
                        <th className="px-3 py-2 text-right font-medium">SNPs</th>
                        <th className="px-3 py-2 text-right font-medium">Hets</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {roh.runs.slice(0, 30).map((r, i) => (
                        <tr key={i} className="hover:bg-surface-2/30">
                          <td className="px-3 py-1.5 font-medium text-ink">chr{r.chrom}</td>
                          <td className="px-3 py-1.5 text-ink-2">{(r.start / 1_000_000).toFixed(2)} – {(r.end / 1_000_000).toFixed(2)}</td>
                          <td className="px-3 py-1.5 text-right font-medium text-ink">{r.lengthMb.toFixed(2)} Mb</td>
                          <td className="px-3 py-1.5 text-right text-ink-2">{r.snps.toLocaleString()}</td>
                          <td className="px-3 py-1.5 text-right text-ink-3">{r.hetCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg border border-line bg-surface-2/35 px-3 py-2 text-xs text-ink-3">
                  No autosomal runs of homozygosity ≥ 3.0 Mb (≥ 150 SNPs) detected.
                </p>
              )}
            </section>

            <section className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-serif text-base font-semibold text-ink">Per-chromosome breakdown</h2>
                <span className="text-xs text-ink-3">
                  {qc.yTotal === 0 ? 'No Y-DNA probes' : `Y: ${qc.yCalled}/${qc.yTotal}`} · {qc.mtTotal === 0 ? 'No mtDNA probes' : `MT: ${qc.mtCalled}/${qc.mtTotal}`}
                </span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-surface-2/60 text-ink-2">
                    <tr>
                      <th className="px-3 py-2 font-medium">Chr</th>
                      <th className="px-3 py-2 text-right font-medium">SNPs</th>
                      <th className="px-3 py-2 text-right font-medium">Called</th>
                      <th className="px-3 py-2 text-right font-medium">No-call</th>
                      <th className="px-3 py-2 text-right font-medium">Het %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {qc.chroms.map((c) => (
                      <tr key={c.chrom} className="hover:bg-surface-2/30">
                        <td className="px-3 py-1.5 font-medium text-ink">chr{c.chrom}</td>
                        <td className="px-3 py-1.5 text-right text-ink-2">{c.total.toLocaleString()}</td>
                        <td className="px-3 py-1.5 text-right text-ink">{c.called.toLocaleString()}</td>
                        <td className="px-3 py-1.5 text-right text-ink-3">{c.noCall.toLocaleString()}</td>
                        <td className="px-3 py-1.5 text-right text-ink-2">{fmtPct(c.hetRate, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* ------------------------------------------------------------ TRAITS & ANCESTRY */}
        {tab === 'traits' && (
          <div role="tabpanel" aria-labelledby="dna-tab-traits" className="space-y-4">
            {traitCombos.length > 0 && (
              <section className="space-y-2">
                <h2 className="font-serif text-base font-semibold text-ink">Combined multi-SNP readings</h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {traitCombos.map((c) => <ComboCard key={c.id} combo={c} />)}
                </div>
              </section>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-surface-2 p-0.5 text-xs">
                {(['all', 'trait', 'ancestry'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setTraitFilter(cat)}
                    className={cx(
                      'rounded-md px-2.5 py-1 font-medium capitalize transition cursor-pointer',
                      traitFilter === cat ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                    )}
                  >
                    {cat === 'all' ? 'All' : cat === 'trait' ? 'Traits' : 'Ancestry'}
                  </button>
                ))}
              </div>
              <TextInput
                value={traitQuery}
                onChange={(e) => setTraitQuery(e.target.value)}
                placeholder="Filter by gene, trait, or rsID…"
                aria-label="Filter traits and ancestry markers"
                className="flex-1 min-w-[180px] py-1.5 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-ink-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={traitNotableOnly}
                  onChange={(e) => setTraitNotableOnly(e.target.checked)}
                  className="accent-accent"
                />
                Notable only
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-ink-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideMissing}
                  onChange={(e) => setHideMissing(e.target.checked)}
                  className="accent-accent"
                />
                Hide not on array
              </label>
            </div>

            <div className="space-y-2.5">
              {traitMarkers.length > 0 ? (
                traitMarkers.map((m) => <MarkerRow key={m.rsid} marker={m} />)
              ) : (
                <p className="rounded-xl border border-line bg-surface-2/35 p-4 text-sm text-ink-3">
                  No markers match your filter.
                </p>
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------ HEALTH & PGX (COLLAPSED BY DEFAULT) */}
        {tab === 'health' && (
          <div role="tabpanel" aria-labelledby="dna-tab-health" className="space-y-4">
            <div className="rounded-xl border border-accent/35 bg-accent/10 p-3.5 text-xs leading-5 text-ink">
              <div className="flex items-center gap-2 text-sm font-semibold text-accent">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                Informational only — not medical advice
              </div>
              <p className="mt-1 text-ink-2">
                These sections are collapsed by default. Consumer genotyping arrays only sample a small set of positions,
                cannot rule out genetic conditions (most pathogenic variants are absent from arrays), and have non-zero
                error rates — especially for rare alleles. Any clinically relevant finding must be confirmed by a
                certified clinical laboratory and discussed with a healthcare professional or genetic counselor.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-ink-2">
                {notableHealthCount > 0
                  ? `${notableHealthCount} non-baseline variant${notableHealthCount === 1 ? '' : 's'} highlighted across health, carrier & PGx panels.`
                  : 'No non-baseline variants detected across called health, carrier & PGx sites.'}
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs text-ink-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={healthNotableOnly}
                  onChange={(e) => setHealthNotableOnly(e.target.checked)}
                  className="accent-accent"
                />
                Show variants only
              </label>
            </div>

            <details className="dna-disclosure rounded-xl border border-line bg-surface">
              <summary className="flex items-center gap-2 px-4 py-3 text-sm font-semibold text-ink hover:bg-surface-2/40">
                <ChevronDown className="dna-chevron size-4 shrink-0 text-ink-2" aria-hidden="true" />
                <span>Health-related markers &amp; APOE</span>
                <span className="ml-auto flex items-center gap-2 text-xs font-normal tabular-nums text-ink-3">
                  {notableCount(healthMarkers) > 0 && (
                    <span className="rounded-full bg-accent/15 px-2 py-0.5 font-semibold text-accent">
                      {notableCount(healthMarkers)} variant{notableCount(healthMarkers) === 1 ? '' : 's'}
                    </span>
                  )}
                  <span>{calledCount(healthMarkers)}/{healthMarkers.length} called</span>
                </span>
              </summary>
              <div className="space-y-2.5 border-t border-line p-3.5">
                {healthCombos.map((c) => <ComboCard key={c.id} combo={c} />)}
                {filterHealth(healthMarkers).length > 0
                  ? filterHealth(healthMarkers).map((m) => <MarkerRow key={m.rsid} marker={m} />)
                  : <p className="text-xs text-ink-3">No variants in this section.</p>}
              </div>
            </details>

            <details className="dna-disclosure rounded-xl border border-line bg-surface">
              <summary className="flex items-center gap-2 px-4 py-3 text-sm font-semibold text-ink hover:bg-surface-2/40">
                <ChevronDown className="dna-chevron size-4 shrink-0 text-ink-2" aria-hidden="true" />
                <span>Carrier status markers</span>
                <span className="ml-auto flex items-center gap-2 text-xs font-normal tabular-nums text-ink-3">
                  {notableCount(carrierMarkers) > 0 && (
                    <span className="rounded-full bg-accent/15 px-2 py-0.5 font-semibold text-accent">
                      {notableCount(carrierMarkers)} variant{notableCount(carrierMarkers) === 1 ? '' : 's'}
                    </span>
                  )}
                  <span>{calledCount(carrierMarkers)}/{carrierMarkers.length} called</span>
                </span>
              </summary>
              <div className="space-y-2.5 border-t border-line p-3.5">
                {filterHealth(carrierMarkers).length > 0
                  ? filterHealth(carrierMarkers).map((m) => <MarkerRow key={m.rsid} marker={m} />)
                  : <p className="text-xs text-ink-3">No variants in this section.</p>}
              </div>
            </details>

            <details className="dna-disclosure rounded-xl border border-line bg-surface">
              <summary className="flex items-center gap-2 px-4 py-3 text-sm font-semibold text-ink hover:bg-surface-2/40">
                <ChevronDown className="dna-chevron size-4 shrink-0 text-ink-2" aria-hidden="true" />
                <span>Pharmacogenomics (PGx — medication response)</span>
                <span className="ml-auto flex items-center gap-2 text-xs font-normal tabular-nums text-ink-3">
                  {notableCount(pgxMarkers) > 0 && (
                    <span className="rounded-full bg-accent/15 px-2 py-0.5 font-semibold text-accent">
                      {notableCount(pgxMarkers)} variant{notableCount(pgxMarkers) === 1 ? '' : 's'}
                    </span>
                  )}
                  <span>{calledCount(pgxMarkers)}/{pgxMarkers.length} called</span>
                </span>
              </summary>
              <div className="space-y-2.5 border-t border-line p-3.5">
                {filterHealth(pgxMarkers).length > 0
                  ? filterHealth(pgxMarkers).map((m) => <MarkerRow key={m.rsid} marker={m} />)
                  : <p className="text-xs text-ink-3">No variants in this section.</p>}
              </div>
            </details>
          </div>
        )}

        {/* ------------------------------------------------------------ RSID LOOKUP */}
        {tab === 'rsid' && (
          <div role="tabpanel" aria-labelledby="dna-tab-rsid" className="space-y-4">
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => { e.preventDefault(); void runRsidLookup(rsidInput); }}
            >
              <TextInput
                value={rsidInput}
                onChange={(e) => setRsidInput(e.target.value)}
                placeholder="Enter any rsID (e.g. rs12913832)…"
                aria-label="rsID to look up"
                className="flex-1 min-w-[200px] font-mono"
              />
              <Button type="submit" variant="primary" busy={rsidLoading} disabled={!rsidInput.trim()}>
                <Search className="size-4" aria-hidden="true" />
                Look up
              </Button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
              <span>Examples:</span>
              {['rs12913832', 'rs4988235', 'rs1815739', 'rs762551', 'rs17822931'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => void runRsidLookup(ex)}
                  className="rounded-md border border-line bg-surface-2/60 px-2 py-0.5 font-mono text-ink-2 hover:border-accent hover:text-ink cursor-pointer"
                >
                  {ex}
                </button>
              ))}
            </div>

            {rsidError && (
              <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
                {rsidError}
              </div>
            )}

            {rsidResult && (
              rsidResult.found ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-line bg-surface-2/45 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-mono text-base font-semibold text-ink">{rsidResult.rsid}</div>
                        <div className="mt-0.5 text-xs text-ink-2 tabular-nums">
                          Chromosome {rsidResult.chrom} · Position {rsidResult.pos?.toLocaleString()} ({profile.build})
                        </div>
                      </div>
                      <span className="rounded-lg border border-accent/30 bg-accent/15 px-3 py-1 font-mono text-base font-bold text-accent">
                        {rsidResult.genotype}
                      </span>
                    </div>
                  </div>
                  {rsidResult.panel && <MarkerRow marker={rsidResult.panel} />}
                </div>
              ) : (
                <div className="rounded-xl border border-line bg-surface-2/35 p-4 text-sm text-ink-2">
                  <code className="font-mono font-semibold text-ink">{rsidResult.rsid}</code> is not present in this DNA file.
                </div>
              )
            )}
          </div>
        )}

        {/* ------------------------------------------------------------ COMPARE DNA */}
        {tab === 'compare' && (
          <div role="tabpanel" aria-labelledby="dna-tab-compare" className="space-y-4">
            {kitsLoading && (
              <div className="flex items-center justify-center py-8"><Spinner /></div>
            )}
            {!kitsLoading && otherKits.length === 0 && (
              <div className="rounded-xl border border-line bg-surface-2/40 p-5 text-sm leading-6 text-ink-2">
                <div className="font-serif text-base font-semibold text-ink">Upload a second kit to compare DNA</div>
                <p className="mt-1">
                  Only <strong>{personName}</strong> has a DNA kit in this tree right now. Upload a raw DNA file on
                  another person in this tree to compute shared centimorgans (cM), IBD1/IBD2 segments, an autosomal
                  chromosome browser, and cross-check DNA against the family tree.
                </p>
              </div>
            )}
            {!kitsLoading && otherKits.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="text-sm font-medium text-ink-2" htmlFor="dna-compare-select">
                    Compare {personName} with:
                  </label>
                  <Select
                    id="dna-compare-select"
                    value={compareTargetId}
                    onChange={(e) => setCompareTargetId(e.target.value)}
                    className="max-w-xs"
                  >
                    {otherKits.map((k) => (
                      <option key={k.personId} value={k.personId}>
                        {k.personName} ({VENDOR_LABELS[k.vendor]})
                      </option>
                    ))}
                  </Select>
                </div>

                {compareLoading && <div className="flex items-center justify-center py-8"><Spinner /></div>}
                {compareError && (
                  <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
                    {compareError}
                  </div>
                )}

                {comparison && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                        <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Total shared</div>
                        <div className="mt-1 text-lg font-semibold tabular-nums text-ink">{comparison.totalCm.toLocaleString()} cM</div>
                        <div className="text-xs text-ink-3 tabular-nums">{comparison.segmentCount} segments</div>
                      </div>
                      <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                        <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">IBD1 / IBD2</div>
                        <div className="mt-1 text-lg font-semibold tabular-nums text-ink">
                          {comparison.ibd1Cm} / {comparison.ibd2Cm}
                        </div>
                        <div className="text-xs text-ink-3">cM half / full</div>
                      </div>
                      <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                        <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Largest segment</div>
                        <div className="mt-1 text-lg font-semibold tabular-nums text-ink">{comparison.largestSegmentCm} cM</div>
                        <div className="text-xs text-ink-3 tabular-nums">{comparison.sharedSnps.toLocaleString()} overlapping SNPs</div>
                      </div>
                      <div className="rounded-xl border border-line bg-surface-2/45 p-3">
                        <div className="text-[11px] font-medium uppercase tracking-wide text-ink-3">IBS 0 / 1 / 2</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-ink">
                          {fmtPct(comparison.ibd0Rate, 1)} / {fmtPct(comparison.ibd1Rate, 1)} / {fmtPct(comparison.ibd2Rate, 1)}
                        </div>
                        <div className="text-xs text-ink-3">Site-level sharing</div>
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div className="rounded-xl border border-accent/25 bg-accent/5 p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-medium uppercase tracking-wide text-accent">DNA-estimated relationship</div>
                          {comparison.totalCm >= 7 && !treeRelation && (
                            <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent-ink">
                              New connection
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-sm font-semibold text-ink">{comparison.estimatedRelation}</div>
                      </div>
                      <div className="rounded-xl border border-line bg-surface-2/45 p-3.5">
                        <div className="text-xs font-medium uppercase tracking-wide text-ink-3">Recorded tree relationship</div>
                        <div className="mt-1 text-sm font-semibold text-ink">
                          {treeRelation ? treeRelation.label : 'Not connected in tree'}
                        </div>
                      </div>
                    </div>

                    <ChromosomeBrowser comparison={comparison} />

                    {comparison.segments.length > 0 && (
                      <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-line bg-surface-2/60 text-ink-2">
                            <tr>
                              <th className="px-3 py-2 font-medium">Chr</th>
                              <th className="px-3 py-2 font-medium">Position (Mb)</th>
                              <th className="px-3 py-2 text-right font-medium">cM</th>
                              <th className="px-3 py-2 text-right font-medium">SNPs</th>
                              <th className="px-3 py-2 text-right font-medium">Type</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line tabular-nums">
                            {comparison.segments.slice(0, 60).map((seg, i) => (
                              <tr key={i} className="hover:bg-surface-2/30">
                                <td className="px-3 py-1.5 font-medium text-ink">chr{seg.chrom}</td>
                                <td className="px-3 py-1.5 text-ink-2">
                                  {(seg.start / 1_000_000).toFixed(2)} – {(seg.end / 1_000_000).toFixed(2)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-medium text-ink">{seg.cm.toFixed(1)}</td>
                                <td className="px-3 py-1.5 text-right text-ink-2">{seg.snps.toLocaleString()}</td>
                                <td className="px-3 py-1.5 text-right">
                                  <span className={cx('rounded px-1.5 py-0.5 font-medium', seg.ibd === 2 ? 'bg-ok/15 text-ok' : 'bg-accent/15 text-accent')}>
                                    IBD{seg.ibd}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
