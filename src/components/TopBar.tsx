import { Eye, Home, Moon, Monitor, Plus, Settings, Sparkles, Sun, TreePine } from 'lucide-react';
import { useApp } from '../lib/store';
import { Button, IconButton } from './ui';
import Search from './Search';

export default function TopBar() {
  const graph = useApp((s) => s.graph);
  const homeId = useApp((s) => s.homeId);
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const selectPerson = useApp((s) => s.selectPerson);
  const readOnly = useApp((s) => s.readOnly);
  const themeMode = useApp((s) => s.themeMode);
  const setThemeMode = useApp((s) => s.setThemeMode);
  const nextMode = themeMode === 'light' ? 'dark' : themeMode === 'dark' ? 'system' : 'light';
  const openModal = useApp((s) => s.openModal);
  const trees = useApp((s) => s.trees);
  const loadGraph = useApp((s) => s.loadGraph);
  const treeId = useApp((s) => s.treeId);
  const homePerson = homeId ? graph?.people.find((p) => p.id === homeId) : undefined;
  const recentCount = graph ? graph.people.filter((p) => p.nk && p.nk.length > 0).length : 0;

  const goHome = () => {
    if (!homePerson) return;
    if (view.rootId && view.rootId !== '*' && view.rootId !== homePerson.id) setView({ rootId: null });
    selectPerson(homePerson.id, { focus: true, fly: true, drawer: false });
  };

  return (
    <header className="safe-header relative z-30 flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 sm:gap-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink sm:size-8"><TreePine className="size-5 sm:size-[18px]" /></span>
        {/* The tree name needs the room on phones; it stays available to screen readers and in the View sheet. */}
        <div className="min-w-0 leading-tight max-sm:sr-only">
          {!readOnly && trees.length > 1 ? (
            <select value={treeId ?? ''} onChange={(e) => void loadGraph(e.target.value)} aria-label="Switch tree" className="max-w-52 truncate bg-transparent font-serif text-base font-semibold focus:outline-none cursor-pointer">
              {trees.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          ) : (
            <h1 className="max-w-[40vw] truncate font-serif text-base font-semibold sm:max-w-72">{graph?.tree.name ?? 'Family Tree'}</h1>
          )}
          <p className="hidden text-xs text-ink-3 sm:block">{graph ? `${graph.people.length.toLocaleString()} people · ${graph.families.length.toLocaleString()} families` : ' '}</p>
        </div>
      </div>

      <div className="mx-auto flex w-full min-w-0 max-w-md flex-1 justify-center"><Search /></div>

      <div className="flex shrink-0 items-center sm:gap-0.5">
        {readOnly && <span className="mr-1 hidden items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-2 sm:inline-flex"><Eye className="size-3.5" aria-hidden="true" />Shared view</span>}
        {recentCount > 0 && (
          <Button
            type="button"
            variant="secondary"
            title={`${recentCount} people updated in the last 30 days`}
            onClick={() => openModal('whatsNew')}
            className="mr-1 h-9 px-2.5 py-1.5 text-xs max-sm:size-11 max-sm:px-0 sm:px-3"
          >
            <Sparkles className="size-4 shrink-0 text-ok" aria-hidden="true" />
            <span className="max-sm:sr-only">New</span>
            <span className="rounded-full bg-ok/15 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-ok max-sm:sr-only">
              {recentCount}
            </span>
          </Button>
        )}
        {homePerson && (
          <Button
            type="button"
            variant="secondary"
            title={`Go to home person (${homePerson.n})`}
            onClick={goHome}
            className="mr-1 h-9 px-2.5 py-1.5 text-xs max-sm:size-11 max-sm:px-0 sm:px-3"
          >
            <Home className="size-4 shrink-0 text-accent" aria-hidden="true" />
            <span className="max-sm:sr-only">Home</span>
          </Button>
        )}
        {!readOnly && <IconButton label="Add person" onClick={() => openModal('newPerson')}><Plus className="size-[18px]" aria-hidden="true" /></IconButton>}
        {!readOnly && <IconButton label="Settings, sharing and data" onClick={() => openModal('settings')}><Settings className="size-[18px]" /></IconButton>}
        <IconButton label={`Theme: ${themeMode}. Switch to ${nextMode}`} onClick={() => setThemeMode(nextMode)}>
          {themeMode === 'dark' ? <Moon className="size-[18px]" /> : themeMode === 'light' ? <Sun className="size-[18px]" /> : <Monitor className="size-[18px]" />}
        </IconButton>
      </div>
    </header>
  );
}
