import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, FileUp, TreePine } from 'lucide-react';
import { useApp } from '../lib/store';
import { cx } from './ui';

/** Top-left tree picker: shows the active tree and lists every tree with its size. */
export default function TreeSwitcher() {
  const graph = useApp((s) => s.graph);
  const trees = useApp((s) => s.trees);
  const treeId = useApp((s) => s.treeId);
  const readOnly = useApp((s) => s.readOnly);
  const loadGraph = useApp((s) => s.loadGraph);
  const openModal = useApp((s) => s.openModal);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const name = graph?.tree.name ?? 'Family Tree';
  const stats = graph ? `${graph.people.length.toLocaleString()} people · ${graph.families.length.toLocaleString()} families` : ' ';
  const mark = <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink sm:size-8"><TreePine className="size-5 sm:size-[18px]" /></span>;

  if (readOnly) {
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        {mark}
        <div className="min-w-0 leading-tight max-sm:sr-only">
          <h1 className="max-w-[40vw] truncate font-serif text-base font-semibold sm:max-w-72">{name}</h1>
          <p className="hidden text-xs text-ink-3 sm:block">{stats}</p>
        </div>
      </div>
    );
  }

  const pick = (id: string) => { setOpen(false); if (id !== treeId) void loadGraph(id); };

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Switch tree. Current: ${name}`}
        onClick={() => setOpen((v) => !v)}
        className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg p-0.5 pr-2 text-left transition hover:bg-surface-2 max-sm:pr-0.5"
      >
        {mark}
        <span className="min-w-0 leading-tight max-sm:hidden">
          <span className="flex items-center gap-1">
            <span className="max-w-52 truncate font-serif text-base font-semibold">{name}</span>
            <ChevronDown className={cx('size-4 shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </span>
          <span className="block truncate text-xs text-ink-3">{stats}</span>
        </span>
      </button>

      {open && (
        <div id={menuId} role="menu" aria-label="Trees" className="absolute left-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          <div className="border-b border-line px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">Your trees</div>
          <ul className="max-h-72 overflow-y-auto overscroll-contain p-1">
            {trees.map((t) => {
              const active = t.id === treeId;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => pick(t.id)}
                    className={cx('flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-2 max-sm:min-h-11', active && 'bg-surface-2')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{t.name}</span>
                      <span className="block truncate text-xs text-ink-3">{t.peopleCount.toLocaleString()} people · {t.familyCount.toLocaleString()} families</span>
                    </span>
                    {active && <Check className="size-4 shrink-0 text-accent" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-line p-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); openModal('import'); }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-ink-2 transition hover:bg-surface-2 hover:text-ink max-sm:min-h-11"
            >
              <FileUp className="size-4 shrink-0" aria-hidden="true" />Import a GEDCOM…
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
