import { useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, ArrowLeftRight, ChevronDown, GitFork, Network, SlidersHorizontal, X } from 'lucide-react';
import { useApp, type ViewMode } from '../lib/store';
import { ALL_GENERATIONS, ancestorLinesFor, indexOf, type Condense } from '../tree/layout';
import { IconButton, Segmented, Select, Toggle, cx, useIsMobile } from './ui';

const MODES: { value: ViewMode; label: string; icon: typeof Network; title: string }[] = [
  { value: 'vertical', label: 'Vertical', icon: ArrowDownUp, title: 'Top-down tree' },
  { value: 'horizontal', label: 'Horizontal', icon: ArrowLeftRight, title: 'Left-to-right tree' },
  { value: 'focus', label: 'Focus', icon: GitFork, title: 'Hourglass around one person' },
];

function FoldSlider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between text-xs font-medium text-ink-2">{label}<span className="tabular-nums text-ink">{value}</span></span>
      <input type="range" min={1} max={12} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-1.5 w-full cursor-pointer accent-[var(--c-accent)] max-sm:h-7" aria-valuetext={`${value} generations`} />
    </label>
  );
}

function DepthSlider({ label, value, onChange, allowAll }: { label: string; value: number; onChange: (v: number) => void; allowAll?: boolean }) {
  const display = value >= ALL_GENERATIONS ? 'All' : value;
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline justify-between text-xs font-medium text-ink-2">
        {label}<span className="tabular-nums text-ink">{display}</span>
      </span>
      <input
        type="range" min={1} max={ALL_GENERATIONS} step={1} value={value}
        onChange={(e) => { const v = Number(e.target.value); onChange(!allowAll && v >= ALL_GENERATIONS ? 12 : v); }}
        className="h-1.5 w-full cursor-pointer accent-[var(--c-accent)] max-sm:h-7"
        aria-valuetext={value >= ALL_GENERATIONS ? 'All generations' : `${value} generations`}
      />
      <span className="mt-0.5 flex justify-between text-[10px] text-ink-3"><span>1</span><span>{allowAll ? '12+' : '12'}</span></span>
    </label>
  );
}

export default function ViewPanel() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const graph = useApp((s) => s.graph);
  const focusId = useApp((s) => s.focusId);
  const openCount = useApp((s) => s.openBranches.size);
  const foldAll = useApp((s) => s.foldAllBranches);
  const ancestorLineId = useApp((s) => s.ancestorLineId);
  const setAncestorLine = useApp((s) => s.setAncestorLine);
  const setCondense = (patch: Partial<Condense>) => setView({ condense: { ...view.condense, ...patch } });
  const [open, setOpen] = useState(() => window.innerWidth >= 900);
  const mobile = useIsMobile();
  const drawerOpen = useApp((s) => s.drawerOpen);
  const readOnly = useApp((s) => s.readOnly);
  const trees = useApp((s) => s.trees);
  const treeId = useApp((s) => s.treeId);
  const loadGraph = useApp((s) => s.loadGraph);
  // The sheet and the full-screen record would stack on a phone; the record wins.
  useEffect(() => { if (mobile && drawerOpen) setOpen(false); }, [mobile, drawerOpen]);

  const rootPerson = view.rootId && view.rootId !== '*' ? graph?.people.find((p) => p.id === view.rootId) : undefined;
  const focusPerson = focusId ? graph?.people.find((p) => p.id === focusId) : undefined;
  const showAnc = view.mode === 'focus' || view.chartKind === 'pedigree';
  const showDesc = view.mode === 'focus' || view.chartKind === 'descendants';
  const ancRootId = view.mode === 'focus' ? focusId : (view.rootId && view.rootId !== '*' ? view.rootId : focusId);
  const ancLines = useMemo(
    () => (graph && ancRootId ? ancestorLinesFor(indexOf(graph), ancRootId) : []),
    [graph, ancRootId],
  );
  const activeAncValue = ancestorLineId && ancLines.some((l) => l.personId === ancestorLineId) ? ancestorLineId : '';
  const confStats = useMemo(() => {
    if (!graph) return { total: 0, matched: 0 };
    let matched = 0;
    for (const p of graph.people) {
      if (p.cf !== undefined && p.cf >= view.confidenceMin && p.cf <= view.confidenceMax) matched++;
    }
    return { total: graph.people.length, matched };
  }, [graph, view.confidenceMin, view.confidenceMax]);

  return (
    <div className={cx(
      'border border-line bg-surface/95 shadow-card backdrop-blur max-sm:bg-surface',
      // Phone: a compact pill that opens into a bottom sheet. Larger screens: a floating panel.
      open ? 'max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-40 max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 sm:absolute sm:left-4 sm:top-4 sm:z-20 sm:w-[17.5rem] sm:rounded-2xl'
        : 'absolute left-3 top-3 z-20 rounded-2xl sm:left-4 sm:top-4 sm:w-[17.5rem]',
    )}>
      {mobile && open ? (
        <div className="flex items-center justify-between border-b border-line py-1 pl-4 pr-1">
          <span className="flex items-center gap-2 font-serif text-sm font-semibold"><SlidersHorizontal className="size-4 text-accent" />View</span>
          <IconButton label="Close view options" onClick={() => setOpen(false)}><X className="size-4" /></IconButton>
        </div>
      ) : (
        <button onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left cursor-pointer sm:px-4 sm:py-3" aria-expanded={open}>
          <span className="flex items-center gap-2 font-serif text-sm font-semibold"><SlidersHorizontal className="size-4 text-accent" />View</span>
          <ChevronDown className={cx('size-4 text-ink-3 transition max-sm:hidden', open && 'rotate-180')} />
        </button>
      )}
      {open && (
        <div className={cx('space-y-4 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 max-sm:max-h-[68dvh] sm:max-h-[calc(100dvh-9rem)]', !mobile && 'border-t border-line')}>
          {mobile && !readOnly && trees.length > 1 && (
            <label className="block text-xs">
              <span className="mb-1 block font-medium text-ink-2">Tree</span>
              <Select value={treeId ?? ''} onChange={(e) => void loadGraph(e.target.value)}>{trees.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
            </label>
          )}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-0.5">
            {MODES.map((m) => (
              <button
                key={m.value} title={m.title} onClick={() => setView({ mode: m.value })}
                className={cx('flex flex-col items-center gap-1 rounded-lg px-1 py-2 text-xs font-medium transition cursor-pointer', view.mode === m.value ? 'bg-surface text-accent shadow-sm' : 'text-ink-2 hover:text-ink')}
              >
                <m.icon className="size-4" />{m.label}
              </button>
            ))}
          </div>

          {view.mode !== 'focus' && (
            <Segmented
              className="w-full [&>button]:flex-1" value={view.chartKind} onChange={(v) => setView({ chartKind: v })}
              options={[{ value: 'descendants', label: 'Descendants' }, { value: 'pedigree', label: 'Pedigree' }]}
            />
          )}
          {view.mode === 'focus' && (
            <Segmented
              className="w-full [&>button]:flex-1" value={view.focusOrientation} onChange={(v) => setView({ focusOrientation: v })}
              options={[{ value: 'vertical', label: 'Up / down' }, { value: 'horizontal', label: 'Left / right' }]}
            />
          )}

          <Toggle checked={view.colorBranches} onChange={(v) => setView({ colorBranches: v })} label="Colour branches" hint="Colour each ancestor line and each line of descent." />
          <Toggle checked={view.showConfidence} onChange={(v) => setView({ showConfidence: v })} label="Show confidence" hint="Show each person's 1–10 confidence ring at the top-left of their card." />
          <Toggle checked={view.filterConfidence} onChange={(v) => setView({ filterConfidence: v })} label="Filter by confidence" hint="Fade out people outside the selected confidence range." />
          {view.filterConfidence && (
            <div className="space-y-2.5 rounded-xl bg-surface-2/60 p-3">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-ink-2">
                  Range: <span className="font-semibold tabular-nums text-ink">{view.confidenceMin === view.confidenceMax ? `${view.confidenceMin}/10` : `${view.confidenceMin}–${view.confidenceMax}/10`}</span>
                </span>
                <span className="tabular-nums text-[11px] text-ink-3">{confStats.matched} of {confStats.total}</span>
              </div>
              <div className="relative flex h-6 items-center">
                <div className="h-1.5 w-full rounded-full bg-line" />
                <div
                  className="pointer-events-none absolute h-1.5 rounded-full bg-accent"
                  style={{
                    left: `${((view.confidenceMin - 1) / 9) * 100}%`,
                    right: `${((10 - view.confidenceMax) / 9) * 100}%`,
                  }}
                />
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={view.confidenceMin}
                  aria-label="Minimum confidence"
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setView({ confidenceMin: Math.min(next, view.confidenceMax) });
                  }}
                  style={{ zIndex: view.confidenceMin >= 9 ? 2 : 1 }}
                  className="dual-range absolute inset-0 w-full"
                />
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={view.confidenceMax}
                  aria-label="Maximum confidence"
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setView({ confidenceMax: Math.max(next, view.confidenceMin) });
                  }}
                  style={{ zIndex: view.confidenceMin >= 9 ? 1 : 2 }}
                  className="dual-range absolute inset-0 w-full"
                />
              </div>
              <div className="flex justify-between text-[10px] tabular-nums text-ink-3">
                <span>1</span><span>5</span><span>10</span>
              </div>
              <div className="flex flex-wrap gap-1 pt-0.5">
                {([
                  { label: 'High 8–10', min: 8, max: 10 },
                  { label: 'Mid 5–7', min: 5, max: 7 },
                  { label: 'Low 1–4', min: 1, max: 4 },
                  { label: 'All', min: 1, max: 10 },
                ] as const).map((preset) => {
                  const active = view.confidenceMin === preset.min && view.confidenceMax === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setView({ confidenceMin: preset.min, confidenceMax: preset.max })}
                      className={cx(
                        'rounded-md px-2 py-0.5 text-[11px] font-medium transition cursor-pointer',
                        active ? 'bg-accent text-accent-ink' : 'bg-surface text-ink-2 border border-line hover:text-ink',
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {view.mode === 'focus' && (
            <Toggle checked={view.condensed} onChange={(v) => setView({ condensed: v })} label="Condensed" hint="Fold distant branches into +N badges; click one to open it." />
          )}
          {view.mode === 'focus' && view.condensed && (
            <div className="space-y-3 rounded-xl bg-surface-2/60 p-3">
              <FoldSlider label="Ancestors shown before folding" value={view.condense.ancGenerations} onChange={(v) => setCondense({ ancGenerations: v })} />
              <FoldSlider label="Descendants shown before folding" value={view.condense.descGenerations} onChange={(v) => setCondense({ descGenerations: v })} />
              <div>
                <div className="mb-1 text-xs font-medium text-ink-2">Opening a +N badge</div>
                <Segmented className="w-full [&>button]:flex-1" value={view.condense.openWhole ? 'whole' : 'step'} onChange={(v) => setCondense({ openWhole: v === 'whole' })} options={[{ value: 'step', label: 'One generation' }, { value: 'whole', label: 'Whole branch' }]} />
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-ink-2">Spacing</div>
                <Segmented className="w-full [&>button]:flex-1" value={view.condense.spacing} onChange={(v) => setCondense({ spacing: v })} options={[{ value: 'tight', label: 'Tight' }, { value: 'normal', label: 'Roomy' }]} />
              </div>
              {openCount > 0 && <button onClick={foldAll} className="text-xs text-accent hover:underline cursor-pointer">Fold {openCount} opened {openCount === 1 ? 'branch' : 'branches'} again</button>}
            </div>
          )}

          {showAnc && <DepthSlider label="Generations of ancestors" value={view.ancestorDepth} onChange={(v) => setView({ ancestorDepth: v })} allowAll />}
          {showAnc && ancLines.length > 1 && (
            <label className="block text-xs">
              <span className="mb-1 block font-medium text-ink-2">Ancestor line</span>
              <Select value={activeAncValue} onChange={(e) => setAncestorLine(e.target.value || null)}>
                <option value="">All ancestor lines ({ancLines.length})</option>
                {ancLines.map((l) => (
                  <option key={l.personId} value={l.personId}>
                    {graph?.people.find((p) => p.id === l.personId)?.n ?? 'Unknown'} ({l.role})
                  </option>
                ))}
              </Select>
            </label>
          )}
          {showDesc && <DepthSlider label="Generations of descendants" value={view.descendantDepth} onChange={(v) => setView({ descendantDepth: v })} allowAll />}

          {view.mode !== 'focus' && view.chartKind === 'descendants' && (
            <label className="block text-xs">
              <span className="mb-1 block font-medium text-ink-2">Descendants of</span>
              <Select
                value={view.rootId === '*' ? '*' : view.rootId ? 'person' : 'auto'}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'auto') setView({ rootId: null });
                  else if (v === '*') setView({ rootId: '*' });
                }}
              >
                <option value="auto">Founders of {focusPerson?.n ?? 'the focus person'}</option>
                <option value="*">Whole tree</option>
                {view.rootId && view.rootId !== '*' && <option value="person">{rootPerson?.n ?? 'Chosen person'}</option>}
              </Select>
              {focusPerson && view.rootId !== focusId && (
                <button onClick={() => setView({ rootId: focusId })} className="mt-1.5 text-accent hover:underline cursor-pointer">Start from {focusPerson.n}</button>
              )}
            </label>
          )}
          {view.mode !== 'focus' && view.chartKind === 'pedigree' && (
            <div className="text-xs">
              <div className="mb-1 font-medium text-ink-2">Pedigree of</div>
              <div className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink">{(rootPerson ?? focusPerson)?.n ?? '—'}</div>
              {view.rootId && view.rootId !== '*' && <button onClick={() => setView({ rootId: null })} className="mt-1.5 text-accent hover:underline cursor-pointer">Follow the focus person</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
