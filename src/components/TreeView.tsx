import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Maximize2, Minus, Plus, Users } from 'lucide-react';
import { useApp, type ViewSettings } from '../lib/store';
import { BRANCH_COUNT, autoRootFor, computeLayout, indexOf, type GraphIndex, type Layout, type LayoutParams } from '../tree/layout';
import { TreeRenderer } from '../tree/renderer';
import { IconButton, Spinner, cx, useIsMobile } from './ui';

export function layoutParamsFor(
  view: ViewSettings,
  focusId: string | null,
  index: GraphIndex | null,
  open?: ReadonlySet<string>,
  ancestorLineId?: string | null,
): LayoutParams {
  if (view.mode === 'focus') {
    return {
      rootId: focusId,
      ancestorDepth: view.ancestorDepth,
      descendantDepth: view.descendantDepth,
      orientation: view.focusOrientation,
      condensed: view.condensed ? view.condense : undefined,
      branches: view.colorBranches,
      open,
      ancestorLineId,
    };
  }
  const orientation = view.mode;
  if (view.chartKind === 'pedigree') {
    return {
      rootId: view.rootId && view.rootId !== '*' ? view.rootId : focusId,
      ancestorDepth: view.ancestorDepth,
      descendantDepth: 0,
      orientation,
      branches: view.colorBranches,
      ancestorLineId,
    };
  }
  const chosen = view.rootId && view.rootId !== '*' && index?.people.has(view.rootId) ? view.rootId : null;
  const rootId = view.rootId === '*' ? null : chosen ?? (index ? autoRootFor(index, focusId) : null);
  return { rootId, ancestorDepth: 0, descendantDepth: view.descendantDepth, orientation, branches: view.colorBranches };
}

declare global {
  interface Window { __tree?: { renderer: TreeRenderer; layoutSize: number } }
}

const BRANCH_VARS = Array.from({ length: BRANCH_COUNT }, (_, i) => `var(--c-b${i})`);

function BranchLegend({
  layout,
  index,
  activeAncestorLineId,
  onToggleAncestorLine,
  onClearAncestorLine,
  onFlyTo,
  right,
}: {
  layout: Layout;
  index: GraphIndex | null;
  activeAncestorLineId: string | null;
  onToggleAncestorLine: (id: string) => void;
  onClearAncestorLine: () => void;
  onFlyTo: (id: string) => void;
  right: number;
}) {
  const mobile = useIsMobile();
  // Phones start with a one-line chip so the legend never covers the chart; wider screens start expanded.
  const [expanded, setExpanded] = useState(() => window.innerWidth >= 640);
  const ancItems = layout.branches.filter((b) => b.up);
  const descItems = layout.branches.filter((b) => !b.up);
  const activeAnc = activeAncestorLineId && ancItems.some((b) => b.personId === activeAncestorLineId) ? activeAncestorLineId : null;
  const groups = [
    { title: 'Ancestor lines', up: true, items: ancItems },
    { title: 'Lines of descent', up: false, items: descItems },
  ].filter((g) => g.items.length);
  const open = expanded || !mobile;
  return (
    <div style={mobile ? undefined : { right }} className="absolute right-3 top-3 max-h-[50%] max-w-[calc(100%-6.5rem)] overflow-y-auto rounded-xl border border-line bg-surface/90 text-xs shadow-card backdrop-blur max-sm:bg-surface sm:top-4 sm:w-56" role="group" aria-label="Branch colours">
      {mobile && (
        <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="flex min-h-11 w-full items-center gap-2 px-3 text-ink-2 cursor-pointer">
          <span className="flex -space-x-1">{layout.branches.slice(0, 5).map((b) => <span key={`${b.up}-${b.personId}`} className="size-3 rounded-full ring-2 ring-surface" style={{ background: BRANCH_VARS[b.branch] }} />)}</span>
          <span className="font-medium">{activeAnc ? '1 line' : 'Lines'}</span>
          <ChevronDown className={cx('size-4 text-ink-3 transition', expanded && 'rotate-180')} />
        </button>
      )}
      {open && <div className={cx('p-2', mobile && 'border-t border-line pt-1')}>
        {groups.map((g) => (
          <div key={g.title} className="mb-1 last:mb-0">
            <div className="flex items-center justify-between gap-2 px-1.5 pb-0.5 pt-1 text-[10px] font-medium uppercase tracking-wide text-ink-3">
              <span>{g.title}</span>
              {g.up && activeAnc && (
                <button
                  type="button"
                  onClick={onClearAncestorLine}
                  className="text-[10px] font-semibold normal-case tracking-normal text-accent hover:underline cursor-pointer"
                >
                  Show all
                </button>
              )}
            </div>
            {g.items.map((b) => {
              const isSelected = g.up && activeAnc === b.personId;
              const isDimmed = g.up && activeAnc !== null && !isSelected;
              const name = index?.people.get(b.personId)?.n ?? 'Unknown';
              return (
                <button
                  key={`${b.up}-${b.personId}`}
                  type="button"
                  aria-pressed={g.up ? isSelected : undefined}
                  title={g.up ? (isSelected ? 'Show all ancestor lines' : `Filter to ${name}'s ancestor line`) : `Jump to ${name}`}
                  onClick={() => {
                    if (g.up) onToggleAncestorLine(b.personId);
                    else onFlyTo(b.personId);
                    if (mobile) setExpanded(false);
                  }}
                  className={cx(
                    'flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition cursor-pointer max-sm:min-h-11',
                    isSelected
                      ? 'bg-accent/15 font-medium text-ink ring-1 ring-accent/35'
                      : isDimmed
                        ? 'text-ink-3 opacity-55 hover:bg-surface-2 hover:text-ink hover:opacity-100'
                        : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: BRANCH_VARS[b.branch] }} />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {isSelected && <Check className="size-3 shrink-0 text-accent" aria-hidden="true" />}
                </button>
              );
            })}
            {g.up && !activeAnc && g.items.length > 1 && (
              <p className="px-1.5 pt-1 text-[10px] text-ink-3">Click a line to isolate it</p>
            )}
          </div>
        ))}
      </div>}
    </div>
  );
}

export default function TreeView() {
  const graph = useApp((s) => s.graph);
  const view = useApp((s) => s.view);
  const focusId = useApp((s) => s.focusId);
  const homeId = useApp((s) => s.homeId);
  const open = useApp((s) => s.openBranches);
  const ancestorLineId = useApp((s) => s.ancestorLineId);
  const toggleAncestorLine = useApp((s) => s.toggleAncestorLine);
  const setAncestorLine = useApp((s) => s.setAncestorLine);
  const selectedId = useApp((s) => s.selectedId);
  const flyNonce = useApp((s) => s.flyNonce);
  const theme = useApp((s) => s.theme);
  const font = useApp((s) => s.font);
  const drawerOpen = useApp((s) => s.drawerOpen);
  const loading = useApp((s) => s.loading);
  const mobile = useIsMobile();
  // On phones a tapped person gets a bottom peek card; the corner controls make room for it.
  const peeking = mobile && !!selectedId && !drawerOpen;

  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<TreeRenderer | null>(null);
  const firstLayout = useRef(true);
  /** Person to keep in place across the next layout swap (the owner of a branch just expanded). */
  const anchorOverride = useRef<string | null>(null);
  const [zoomPct, setZoomPct] = useState(100);
  const [showFps, setShowFps] = useState(false);
  const [fps, setFps] = useState('');

  const index = useMemo(() => (graph ? indexOf(graph) : null), [graph]);
  const params = useMemo(() => layoutParamsFor(view, focusId, index, open, ancestorLineId), [view, focusId, index, open, ancestorLineId]);
  const layout = useMemo(() => (index ? computeLayout(index, params) : null), [index, params]);

  // Renderer lifecycle
  useEffect(() => {
    const canvas = canvasRef.current!;
    const host = hostRef.current!;
    const r = new TreeRenderer(canvas, {
      onNodeClick: (id) => {
        const s = useApp.getState();
        // A phone shows a compact peek card; the full record only opens from its Details button.
        s.selectPerson(id, { focus: s.view.mode === 'focus', drawer: !window.matchMedia('(max-width: 639px)').matches });
      },
      onMoreClick: (key) => {
        anchorOverride.current = key.slice(2);
        useApp.getState().toggleBranch(key);
      },
      onCameraChange: (z) => setZoomPct(Math.round(z * 100)),
    });
    rendererRef.current = r;
    const ro = new ResizeObserver(([e]) => r.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(host);
    r.resize(host.clientWidth, host.clientHeight);
    const wantFps = new URLSearchParams(location.search).has('fps');
    setShowFps(wantFps);
    let timer = 0;
    if (wantFps) timer = window.setInterval(() => { const s = r.stats(); setFps(`${s.avgMs.toFixed(1)}ms avg · p95 ${s.p95Ms.toFixed(1)} · ${s.visibleNodes} vis · LOD${s.lod}`); }, 500);
    return () => { clearInterval(timer); ro.disconnect(); r.destroy(); rendererRef.current = null; };
  }, []);

  // Declared before the layout effect so camera moves triggered by the same click use the new inset.
  useEffect(() => { rendererRef.current?.setInsetRight(drawerOpen && window.innerWidth >= 640 ? 460 : 0); }, [drawerOpen]);

  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !layout) return;
    r.setLayout(layout, { anchorId: anchorOverride.current ?? focusId, initial: firstLayout.current });
    anchorOverride.current = null;
    firstLayout.current = false;
    window.__tree = { renderer: r, layoutSize: layout.nodes.length };
    // focusId deliberately excluded: focus changes re-run through `params`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  useEffect(() => { rendererRef.current?.setHighlight(focusId, selectedId, homeId); }, [focusId, selectedId, homeId, layout]);
  useEffect(() => { rendererRef.current?.setShowConfidence(view.showConfidence); }, [view.showConfidence, layout]);
  useEffect(() => {
    rendererRef.current?.setConfidenceFilter(
      view.filterConfidence ? { min: view.confidenceMin, max: view.confidenceMax } : null,
    );
  }, [view.filterConfidence, view.confidenceMin, view.confidenceMax, layout]);
  useEffect(() => { rendererRef.current?.refreshTheme(); }, [theme, font]);

  // Camera requests from search / drawer
  useEffect(() => {
    if (!flyNonce) return;
    const s = useApp.getState();
    const id = s.flyToId;
    if (!id) return;
    const r = rendererRef.current;
    if (r && !r.flyTo(id, { zoom: 1 })) {
      // Not part of the current chart: switch to focus view around them.
      s.setView({ mode: 'focus' });
      s.selectPerson(id, { focus: true, drawer: s.drawerOpen });
    }
  }, [flyNonce]);

  const empty = !!layout && layout.nodes.length === 0;

  return (
    <div ref={hostRef} className="absolute inset-0 touch-none select-none">
      <canvas ref={canvasRef} tabIndex={0} aria-label="Family tree. Drag to pan, scroll to zoom, click a person to open their record." className="block size-full cursor-grab outline-none" style={{ width: '100%', height: '100%' }} />
      {loading && <div className="absolute inset-0 grid place-items-center bg-bg/60"><Spinner className="size-7" /></div>}
      {empty && !loading && (
        <div className="absolute inset-0 grid place-items-center text-center text-ink-2">
          <div><Users className="mx-auto mb-3 size-8 text-ink-3" /><p className="font-serif text-lg">Nobody to show yet</p><p className="text-sm text-ink-3">Add a person or import a GEDCOM file.</p></div>
        </div>
      )}
      <div className={cx('absolute right-3 flex items-center gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-card backdrop-blur transition-[bottom] sm:bottom-4 sm:right-4', peeking ? 'bottom-[calc(5.5rem+max(0.75rem,env(safe-area-inset-bottom)))]' : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]')}>
        <IconButton label="Zoom out" onClick={() => rendererRef.current?.zoomBy(0.75, undefined, undefined, true)}><Minus className="size-4" /></IconButton>
        <span className="w-12 text-center text-xs tabular-nums text-ink-2 max-sm:hidden">{zoomPct}%</span>
        <IconButton label="Zoom in" onClick={() => rendererRef.current?.zoomBy(1.33, undefined, undefined, true)}><Plus className="size-4" /></IconButton>
        <span className="mx-0.5 h-5 w-px bg-line" />
        <IconButton label="Fit chart to screen" onClick={() => rendererRef.current?.fit()}><Maximize2 className="size-4" /></IconButton>
      </div>
      {layout && layout.branches.length > 0 && (
        <BranchLegend
          layout={layout}
          index={index}
          activeAncestorLineId={ancestorLineId}
          onToggleAncestorLine={toggleAncestorLine}
          onClearAncestorLine={() => setAncestorLine(null)}
          onFlyTo={(id) => rendererRef.current?.flyTo(id, { zoom: 0.9 })}
          right={drawerOpen && window.innerWidth >= 640 ? 476 : 16}
        />
      )}
      <div className={cx('pointer-events-none absolute left-3 rounded-lg bg-surface/80 px-2.5 py-1.5 text-xs text-ink-3 backdrop-blur transition-[bottom] sm:bottom-4 sm:left-4 sm:px-3', peeking ? 'bottom-[calc(5.5rem+max(0.75rem,env(safe-area-inset-bottom)))]' : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]')}>
        {layout ? `${layout.nodes.length.toLocaleString()}` : ''}{graph ? ` of ${graph.people.length.toLocaleString()}` : ''}<span className="max-sm:hidden"> people shown</span>
      </div>
      {showFps && <div className="absolute left-4 top-20 rounded bg-black/70 px-2 py-1 font-mono text-xs text-green-300">{fps}</div>}
    </div>
  );
}
