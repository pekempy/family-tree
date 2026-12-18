import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, Sparkles, X } from 'lucide-react';
import { formatRelativeAge, RECENT_DAYS, recentKindLabel } from '@shared/recent';
import type { GraphPerson, RecentUpdateKind } from '@shared/types';
import { mediaUrl } from '../lib/api';
import { initials, sexTint } from '../lib/format';
import { useApp } from '../lib/store';
import { relationTo, relationshipIndexOf } from '../tree/relationship';
import { cx, IconButton } from './ui';

type Filter = 'all' | 'media' | 'people' | 'dna';

function matchesFilter(kinds: RecentUpdateKind[], filter: Filter): boolean {
  if (filter === 'all') return true;
  if (filter === 'media') return kinds.includes('photo') || kinds.includes('doc');
  if (filter === 'people') return kinds.includes('person') || kinds.includes('info');
  if (filter === 'dna') return kinds.includes('dna');
  return true;
}

export default function WhatsNewModal() {
  const modal = useApp((s) => s.modal);
  const openModal = useApp((s) => s.openModal);
  const graph = useApp((s) => s.graph);
  const homeId = useApp((s) => s.homeId);
  const readOnly = useApp((s) => s.readOnly);
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const selectPerson = useApp((s) => s.selectPerson);

  const open = modal === 'whatsNew';
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let downOutside = false;
    const onDown = (e: PointerEvent) => { downOutside = outside(e); };
    const onUp = (e: PointerEvent) => { if (downOutside && outside(e)) dialog.close(); };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [open]);

  const recentPeople = useMemo<GraphPerson[]>(() => {
    if (!graph) return [];
    return graph.people
      .filter((p) => p.nk && p.nk.length > 0 && p.nu)
      .sort((a, b) => (b.nu ?? 0) - (a.nu ?? 0));
  }, [graph]);

  const relIndex = useMemo(
    () => (graph && homeId ? relationshipIndexOf(graph, homeId) : null),
    [graph, homeId],
  );

  const filtered = useMemo(
    () => recentPeople.filter((p) => p.nk && matchesFilter(p.nk, filter)),
    [recentPeople, filter],
  );

  const hasDna = !readOnly && recentPeople.some((p) => p.nk?.includes('dna'));

  const goToPerson = (person: GraphPerson) => {
    openModal(null);
    if (view.rootId && view.rootId !== '*' && view.rootId !== person.id) setView({ rootId: null });
    selectPerson(person.id, { focus: view.mode === 'focus', fly: true, drawer: true });
  };

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClose={() => openModal(null)}
      className="dna-dialog m-auto w-[min(94vw,36rem)] max-h-[88dvh] rounded-2xl border border-line bg-surface shadow-card"
    >
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-ok">
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>Last {RECENT_DAYS} days</span>
          </div>
          <h1 id={titleId} className="mt-0.5 font-serif text-xl font-semibold text-ink">
            What&apos;s new in this tree
          </h1>
          <p className="mt-0.5 text-xs text-ink-3">
            {recentPeople.length} {recentPeople.length === 1 ? 'person' : 'people'} with recent photos, documents, or updated details
          </p>
        </div>
        <IconButton label="Close recent updates" onClick={() => dialogRef.current?.close()}>
          <X className="size-4" />
        </IconButton>
      </header>

      <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-line px-4 py-2.5 sm:px-5">
        {([
          { id: 'all', label: `All (${recentPeople.length})` },
          { id: 'media', label: 'Photos & docs' },
          { id: 'people', label: 'Info & relatives' },
          ...(hasDna ? [{ id: 'dna' as const, label: 'DNA' }] : []),
        ] as Array<{ id: Filter; label: string }>).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={cx(
              'rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer',
              filter === item.id ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-2 hover:text-ink',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain p-3 sm:p-4">
        {filtered.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface-2/40 p-5 text-center text-sm text-ink-3">
            No matching updates in the last {RECENT_DAYS} days.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {filtered.map((p) => {
              const rel = relIndex ? relationTo(relIndex, p.id) : null;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => goToPerson(p)}
                    className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface-2/35 px-3 py-2.5 text-left transition hover:border-accent/50 hover:bg-surface-2/75 cursor-pointer"
                  >
                    <span className={`grid size-10 shrink-0 place-items-center overflow-hidden rounded-full font-serif text-sm font-semibold ${sexTint(p.x)}`}>
                      {p.ph ? <img src={mediaUrl(p.ph, 'thumb')} alt="" className="size-full object-cover" /> : <span aria-hidden="true">{initials(p.n)}</span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-serif text-sm font-semibold text-ink">{p.n}</span>
                        {p.nu && <span className="shrink-0 text-[11px] tabular-nums text-ink-3">{formatRelativeAge(p.nu)}</span>}
                      </span>
                      {rel && <span className="block truncate text-xs text-accent">{rel.label}</span>}
                      <span className="mt-1 flex flex-wrap gap-1">
                        {p.nk?.map((kind) => (
                          <span
                            key={kind}
                            className={cx(
                              'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                              kind === 'photo' || kind === 'doc'
                                ? 'bg-ok/15 text-ok'
                                : kind === 'dna'
                                  ? 'bg-accent/15 text-accent'
                                  : 'bg-surface text-ink-2 border border-line',
                            )}
                          >
                            {recentKindLabel(kind)}
                          </span>
                        ))}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </dialog>
  );
}
