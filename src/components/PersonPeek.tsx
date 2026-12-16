import { useMemo } from 'react';
import { ChevronRight, GitFork, X } from 'lucide-react';
import { mediaUrl } from '../lib/api';
import { initials, lifeSpan, sexTint } from '../lib/format';
import { useApp } from '../lib/store';
import { relationTo, relationshipIndexOf } from '../tree/relationship';
import { Button, IconButton, useIsMobile } from './ui';

/**
 * Phone-only summary of the tapped person. Tapping a card should not throw a full-screen record over the
 * chart, so this compact card sits at the bottom and "Details" opens the full drawer when wanted.
 */
export default function PersonPeek() {
  const mobile = useIsMobile();
  const selectedId = useApp((s) => s.selectedId);
  const drawerOpen = useApp((s) => s.drawerOpen);
  const graph = useApp((s) => s.graph);
  const homeId = useApp((s) => s.homeId);
  const view = useApp((s) => s.view);
  const selectPerson = useApp((s) => s.selectPerson);
  const setView = useApp((s) => s.setView);

  const relation = useMemo(
    () => (graph && homeId && selectedId ? relationTo(relationshipIndexOf(graph, homeId), selectedId) : null),
    [graph, homeId, selectedId],
  );
  const p = selectedId ? graph?.people.find((x) => x.id === selectedId) : undefined;
  if (!mobile || !p || drawerOpen) return null;

  const sub = [lifeSpan(p.b, p.d, !!p.dc), p.bp].filter(Boolean).join(' · ');

  return (
    <section aria-label="Selected person" className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 flex items-center gap-3 rounded-2xl border border-line bg-surface p-2.5 shadow-card backdrop-blur animate-[slide-up_.18s_ease-out]">
      <button type="button" onClick={() => selectPerson(p.id, { drawer: true })} aria-label={`Open details for ${p.n}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left cursor-pointer">
        <span className={`grid size-12 shrink-0 place-items-center overflow-hidden rounded-full font-serif text-base font-semibold ${sexTint(p.x)}`}>
          {p.ph ? <img src={mediaUrl(p.ph, 'thumb')} alt="" className="size-full object-cover" /> : <span aria-hidden="true">{initials(p.n)}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-serif text-base font-semibold leading-tight">{p.n}</span>
          {relation && <span className="block truncate text-xs font-medium text-accent">{relation.label}</span>}
          <span className="block truncate text-xs text-ink-3">{sub || 'No dates'}</span>
        </span>
      </button>
      {view.mode !== 'focus' && (
        <IconButton label="Focus tree on this person" onClick={() => { setView({ mode: 'focus' }); selectPerson(p.id, { focus: true, fly: true, drawer: false }); }}><GitFork className="size-[18px]" /></IconButton>
      )}
      <Button variant="primary" aria-label="Open details" className="size-11 shrink-0 !p-0" onClick={() => selectPerson(p.id, { drawer: true })}><ChevronRight className="size-5" /></Button>
      <IconButton label="Dismiss" onClick={() => selectPerson(null)}><X className="size-4" /></IconButton>
    </section>
  );
}
