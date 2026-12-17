import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, ChevronRight, CircleAlert, Home, Sparkles, Trash2, UserRound, X } from 'lucide-react';
import { formatRelativeAge, recentKindLabel } from '@shared/recent';
import type { PersonDetail } from '@shared/types';
import { api, mediaUrl } from '../lib/api';
import { useApp } from '../lib/store';
import { fmtDate, initials, sexTint } from '../lib/format';
import { Button, IconButton, Spinner, useIsMobile } from './ui';
import { indexOf } from '../tree/layout';
import { lineageOf } from '../tree/lineage';
import { relationTo, relationshipIndexOf } from '../tree/relationship';
import { LineageSummary } from './person/LineageSummary';
import { RelationBadge } from './person/RelationBadge';
import { EventsSection } from './person/EventsSection';
import { OverviewSection, toPersonDraft, toPersonInput, type PersonDraft } from './person/OverviewSection';
import { RelationshipManager } from './person/RelationshipManager';
import { DnaSection } from './person/DnaSection';
import MediaGallery from './MediaGallery';

export default function PersonDrawer() {
  const { selectedId, drawerOpen, readOnly, graph, homeId, setHomePerson, selectPerson, closeDrawer, refreshGraph, setView, view } = useApp();
  const mobile = useIsMobile();
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [draft, setDraft] = useState<PersonDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [settingHome, setSettingHome] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const deleteConfirmRef = useRef(false);
  const dirty = useMemo(() => !!detail && !!draft && JSON.stringify(draft) !== JSON.stringify(toPersonDraft(detail)), [detail, draft]);
  const graphIndex = useMemo(() => (graph ? indexOf(graph) : null), [graph]);
  // Hooks must all run before the early return below; recomputes only when the person or the tree changes.
  const lineage = useMemo(() => (graphIndex && selectedId ? lineageOf(graphIndex, selectedId) : null), [graphIndex, selectedId]);
  const relation = useMemo(
    () => (graph && homeId && selectedId ? relationTo(relationshipIndexOf(graph, homeId), selectedId) : null),
    [graph, homeId, selectedId],
  );

  useEffect(() => {
    if (!selectedId || !drawerOpen) return;
    if (detail?.id === selectedId) return;
    if (detail && detail.id !== selectedId && dirty) {
      if (!window.confirm('Discard your unsaved changes and open another person?')) {
        selectPerson(detail.id, { drawer: true });
        return;
      }
    }
    const id = selectedId;
    const request = ++requestId.current;
    setLoading(true); setError(''); setDetail(null); setDraft(null); setEditing(false);
    api.person(id).then((person) => {
      if (request !== requestId.current) return;
      setDetail(person); setDraft(toPersonDraft(person));
    }).catch((e: unknown) => {
      if (request === requestId.current) setError((e as Error).message || 'Could not load this person.');
    }).finally(() => { if (request === requestId.current) setLoading(false); });
    return () => { requestId.current += 1; };
  }, [selectedId, drawerOpen]);

  const close = useCallback(() => {
    if (dirty && !window.confirm('Discard your unsaved changes?')) return;
    closeDrawer();
  }, [closeDrawer, dirty]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('dialog[open]')) return;
        event.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, drawerOpen]);

  const refreshDetail = useCallback(async () => {
    if (!detail) return;
    const id = detail.id;
    const preserveDraft = dirty;
    const currentDraft = draft;
    await refreshGraph();
    const fresh = await api.person(id);
    setDetail(fresh);
    if (preserveDraft && currentDraft) setDraft(currentDraft);
    else { setDraft(toPersonDraft(fresh)); setEditing(false); }
    setError('');
  }, [detail, draft, dirty, refreshGraph]);

  const saveOverview = async () => {
    if (!detail || !draft) return;
    setBusy(true); setError('');
    try {
      await api.updatePerson(detail.id, toPersonInput(draft));
      await refreshDetail();
      setEditing(false);
    } catch (e) { setError((e as Error).message || 'Could not save this person.'); }
    finally { setBusy(false); }
  };

  const deletePerson = async () => {
    if (!detail || deleteConfirmRef.current) return;
    if (!window.confirm(`Permanently delete ${detail.given} ${detail.surname}? Their family links and photos will also be removed.`)) return;
    deleteConfirmRef.current = true; setBusy(true); setError('');
    try {
      await api.deletePerson(detail.id);
      await refreshGraph();
      selectPerson(null);
      setDetail(null); setDraft(null);
    } catch (e) { setError((e as Error).message || 'Could not delete this person.'); }
    finally { deleteConfirmRef.current = false; setBusy(false); }
  };

  const makeHome = async () => {
    if (!detail || detail.id === homeId || settingHome) return;
    setSettingHome(true); setError('');
    try { await setHomePerson(detail.id); }
    catch (e) { setError((e as Error).message || 'Could not set home person.'); }
    finally { setSettingHome(false); }
  };

  if (!drawerOpen || !selectedId) return null;
  const isHome = selectedId === homeId;
  const homePerson = homeId ? graphIndex?.people.get(homeId) : undefined;
  const name = detail ? [detail.prefix, detail.given, detail.nickname ? `“${detail.nickname}”` : '', detail.surname, detail.suffix].filter(Boolean).join(' ') : '';
  const graphPerson = graphIndex?.people.get(selectedId);
  const birth = detail?.birthDate ? fmtDate(detail.birthDate) : graphPerson?.bd ? fmtDate(graphPerson.bd) : graphPerson?.b ? `${graphPerson.b}` : '';
  const death = detail?.deathDate ? fmtDate(detail.deathDate) : graphPerson?.dd ? fmtDate(graphPerson.dd) : graphPerson?.d ? `${graphPerson.d}` : birth && !detail?.deceased ? 'present' : '';
  const life = detail && !detail.redacted && (birth || death) ? `${birth} – ${death}` : '';
  const primary = detail?.media.find((m) => m.isPrimary) ?? (graphPerson?.ph ? { id: graphPerson.ph } : undefined);

  return (
    <aside aria-label="Person details" className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-line bg-surface shadow-card animate-[slide-up_.22s_ease-out] sm:z-30 sm:w-[460px] sm:max-w-[calc(100vw-2rem)] sm:animate-[slide-in_.2s_ease-out]">
      <header className="shrink-0 border-b border-line px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5 sm:pb-4 sm:pt-5">
        <div className="flex items-start gap-3">
          <div className={`grid size-14 shrink-0 place-items-center overflow-hidden rounded-full font-serif text-lg font-semibold ${sexTint(detail?.sex ?? graphPerson?.x ?? 'U')}`}>
            {primary ? <img src={mediaUrl(primary.id, 'thumb')} alt="" className="size-full object-cover" /> : <span aria-hidden="true">{detail ? initials(name) : <UserRound className="size-6" />}</span>}
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            {detail ? <><h2 className="break-words font-serif text-2xl font-semibold leading-tight text-ink">{name || 'Unnamed person'}</h2>{!detail.redacted && <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-2"><CalendarDays className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />{life || 'Dates not recorded'}</p>}</> : loading ? <div className="space-y-2"><div className="h-6 w-40 rounded bg-surface-2" /><div className="h-4 w-28 rounded bg-surface-2" /></div> : <h2 className="font-serif text-xl font-semibold">Person</h2>}
          </div>
          <IconButton label="Close person details" onClick={close}><X className="size-4" /></IconButton>
        </div>
        {detail && graphIndex && <RelationBadge relation={relation} homePerson={homePerson} peopleById={graphIndex.people} onSelect={(id) => selectPerson(id, { fly: true, focus: view.mode === 'focus', drawer: true })} />}
        {detail && !detail.redacted && detail.recentKinds && detail.recentKinds.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {detail.recentKinds.map((kind) => (
              <span key={kind} className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2 py-0.5 text-[11px] font-semibold text-ok">
                <Sparkles className="size-3" aria-hidden="true" />
                {recentKindLabel(kind)}
              </span>
            ))}
            {detail.recentAt && <span className="text-[11px] text-ink-3">{formatRelativeAge(detail.recentAt)}</span>}
          </div>
        )}
        {detail && !detail.redacted && lineage && <LineageSummary above={lineage.above} below={lineage.below} />}
        {detail && <div className="mt-4 flex flex-wrap gap-2">
          {/* On a phone the record covers the chart, so these actions close it to show the result. */}
          <Button type="button" className="px-2.5 py-1.5 text-xs" variant="secondary" onClick={() => selectPerson(detail.id, { focus: true, fly: true, drawer: !mobile })}><ChevronRight className="size-3.5" aria-hidden="true" />Centre tree here</Button>
          <Button
            type="button"
            className={`px-2.5 py-1.5 text-xs ${isHome ? 'cursor-default opacity-75' : ''}`}
            variant={isHome ? 'secondary' : 'ghost'}
            busy={settingHome}
            aria-disabled={isHome || undefined}
            onClick={(e) => { if (isHome) { e.preventDefault(); return; } void makeHome(); }}
          >
            <Home className="size-3.5" aria-hidden="true" />{isHome ? 'Home Person' : 'Set Home Person'}
          </Button>
          <Button type="button" className="px-2.5 py-1.5 text-xs" variant="ghost" aria-pressed={view.mode === 'vertical' && view.chartKind === 'descendants' && view.rootId === detail.id} onClick={() => { setView({ mode: 'vertical', chartKind: 'descendants', rootId: detail.id }); if (mobile) closeDrawer(); }}><ArrowDown className="size-3.5" aria-hidden="true" />Descendants</Button>
          <Button type="button" className="px-2.5 py-1.5 text-xs" variant="ghost" aria-pressed={view.mode === 'vertical' && view.chartKind === 'pedigree' && view.rootId === detail.id} onClick={() => { setView({ mode: 'vertical', chartKind: 'pedigree', rootId: detail.id }); if (mobile) closeDrawer(); }}><ArrowUp className="size-3.5" aria-hidden="true" />Ancestors</Button>
        </div>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4 sm:px-5 sm:pt-5">
        {loading && <div className="space-y-4" aria-label="Loading person"><div className="h-24 rounded-xl bg-surface-2" /><div className="h-36 rounded-xl bg-surface-2" /><div className="h-28 rounded-xl bg-surface-2" /><div className="flex items-center justify-center py-4"><Spinner /></div></div>}
        {!loading && error && <div role="alert" className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger"><div className="mb-1 flex items-center gap-2 font-medium"><CircleAlert className="size-4" />Unable to load or save details</div><p>{error}</p><Button type="button" className="mt-3" onClick={() => { if (selectedId) { setError(''); setLoading(true); api.person(selectedId).then((p) => { setDetail(p); setDraft(toPersonDraft(p)); }).catch((e) => setError((e as Error).message)).finally(() => setLoading(false)); } }}>Try again</Button></div>}
        {!loading && detail && (detail.redacted ? <div className="rounded-xl border border-line bg-surface-2/55 p-4 text-sm leading-6 text-ink-2">Details for living people are private.</div> : <>
          {error && <p role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
          <OverviewSection person={detail} readOnly={readOnly} editing={editing && !readOnly} draft={draft ?? toPersonDraft(detail)} onDraftChange={(value) => setDraft(value)} onEdit={() => { setDraft(toPersonDraft(detail)); setEditing(true); }} onSave={() => void saveOverview()} onCancel={() => { setDraft(toPersonDraft(detail)); setEditing(false); }} busy={busy} dirty={dirty} />
          {graph && <RelationshipManager person={detail} graph={graph} homeId={homeId} readOnly={readOnly} onChange={refreshDetail} selectPerson={selectPerson} />}
          <EventsSection person={detail} readOnly={readOnly} onChange={refreshDetail} />
          <section aria-labelledby="person-media-heading" className="border-b border-line py-5"><h3 id="person-media-heading" className="mb-3 font-serif text-lg font-semibold">Media{detail.media.length > 0 && <span className="ml-2 font-sans text-sm font-normal tabular-nums text-ink-3">{detail.media.length}</span>}</h3><MediaGallery person={detail} readOnly={readOnly} onChange={refreshDetail} /></section>
          {!readOnly && <DnaSection person={detail} graph={graph} />}
          <section aria-labelledby="person-sources-heading" className="border-b border-line py-5"><h3 id="person-sources-heading" className="mb-3 font-serif text-lg font-semibold">Sources</h3>{detail.citations.length ? <ul className="space-y-2">{detail.citations.map((citation) => <li key={citation.id} className="rounded-lg bg-surface-2/55 px-3 py-2.5"><p className="text-sm font-medium text-ink">{citation.sourceTitle || citation.publication || 'Untitled source'}</p>{citation.page && <p className="mt-1 text-xs text-ink-2">Page {citation.page}</p>}{citation.author && <p className="mt-1 text-xs text-ink-3">{citation.author}</p>}{citation.context && <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-ink-3">{citation.context}</p>}</li>)}</ul> : <p className="text-sm text-ink-3">No sources attached.</p>}</section>
          {!readOnly && <section className="pt-6"><h3 className="font-serif text-lg font-semibold text-danger">Danger zone</h3><p className="mt-1 text-sm leading-5 text-ink-3">Deleting removes this person from the tree and permanently deletes their photos and documents.</p><Button type="button" variant="danger" className="mt-3" busy={busy} onClick={() => void deletePerson()}><Trash2 className="size-4" />Delete person</Button></section>}
        </>)}
      </div>
    </aside>
  );
}
