import { useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import { Search as SearchIcon, X } from 'lucide-react';
import { useApp } from '../lib/store';
import { relationTo, relationshipIndexOf } from '../tree/relationship';
import { cx, useIsMobile } from './ui';

interface Entry { id: string; name: string; years: string; places: string; sex: string }

export default function Search() {
  const graph = useApp((s) => s.graph);
  const homeId = useApp((s) => s.homeId);
  const selectPerson = useApp((s) => s.selectPerson);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const mobile = useIsMobile();

  const fuse = useMemo(() => {
    const entries: Entry[] = (graph?.people ?? []).map((p) => ({
      id: p.id, name: p.n, sex: p.x,
      years: `${p.b ?? ''} ${p.d ?? ''}`.trim(),
      places: `${p.bp ?? ''} ${p.dp ?? ''}`.trim(),
    }));
    const fuse = new Fuse(entries, {
      keys: [{ name: 'name', weight: 0.65 }, { name: 'years', weight: 0.2 }, { name: 'places', weight: 0.15 }],
      threshold: 0.32, ignoreLocation: true, minMatchCharLength: 2,
    });
    return fuse;
  }, [graph]);

  const results = useMemo(() => {
    const term = q.trim();
    if (term.length < 2) return [] as Entry[];
    return fuse.search(term, { limit: 8 }).map((r) => r.item);
  }, [q, fuse]);

  const byId = useMemo(() => new Map((graph?.people ?? []).map((p) => [p.id, p])), [graph]);
  const relIndex = useMemo(() => (graph && homeId ? relationshipIndexOf(graph, homeId) : null), [graph, homeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); inputRef.current?.focus(); inputRef.current?.select(); }
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') { e.preventDefault(); inputRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setActive(0), [q]);

  const choose = (id: string) => {
    // On a phone the record would cover the chart the search is about to fly to, so only show it on request.
    selectPerson(id, { fly: true, focus: useApp.getState().view.mode === 'focus', drawer: !window.matchMedia('(max-width: 639px)').matches });
    setOpen(false);
    setQ('');
    inputRef.current?.blur();
  };

  return (
    <div className="relative w-full max-w-md">
      <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
      <input
        ref={inputRef} value={q} role="combobox" aria-expanded={open && results.length > 0} aria-controls="search-results" aria-label="Search people"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && results[active]) choose(results[active].id);
          else if (e.key === 'Escape') { setQ(''); inputRef.current?.blur(); }
        }}
        placeholder={mobile ? 'Search people…' : 'Search name, year or place…'}
        className="w-full rounded-xl border border-line bg-surface py-2 pl-9 pr-9 text-sm placeholder:text-ink-3 transition focus:border-accent focus:outline-none max-sm:h-11 sm:pr-16"
      />
      {q ? (
        <button aria-label="Clear search" onClick={() => setQ('')} className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-2 text-ink-3 hover:text-ink cursor-pointer sm:right-2 sm:p-1"><X className="size-4" /></button>
      ) : (
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1.5 py-0.5 text-[10px] text-ink-3 sm:block">⌘K</kbd>
      )}
      {open && q.trim().length >= 2 && (
        <ul id="search-results" role="listbox" className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl border border-line bg-surface shadow-card max-sm:fixed max-sm:inset-x-2 max-sm:top-[calc(3.5rem+env(safe-area-inset-top))] max-sm:max-h-[60dvh] max-sm:overflow-y-auto">
          {results.length === 0 && <li className="px-3 py-3 text-sm text-ink-3">No one matches “{q}”.</li>}
          {results.map((r, i) => {
            const p = byId.get(r.id)!;
            const rel = relIndex ? relationTo(relIndex, r.id) : null;
            return (
              <li key={r.id} role="option" aria-selected={i === active}>
                <button
                  onMouseDown={(e) => e.preventDefault()} onClick={() => choose(r.id)} onMouseEnter={() => setActive(i)}
                  className={cx('flex w-full items-center gap-3 px-3 py-2 text-left cursor-pointer max-sm:min-h-14', i === active && 'bg-surface-2')}
                >
                  <span className={cx('size-2 shrink-0 rounded-full', p.x === 'M' ? 'bg-male' : p.x === 'F' ? 'bg-female' : 'bg-ink-3')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-serif text-sm font-semibold">{p.n}</span>
                    <span className="block truncate text-xs text-ink-3">{[rel?.label, p.b ? `b. ${p.b}` : '', p.d ? `d. ${p.d}` : '', p.bp].filter(Boolean).join(' · ') || 'No dates'}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
