import { Eye, Home, Moon, Monitor, Plus, Settings, Sparkles, Sun } from 'lucide-react';
import { useApp } from '../lib/store';
import { Button, IconButton } from './ui';
import Search from './Search';
import TreeSwitcher from './TreeSwitcher';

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
  const homePerson = homeId ? graph?.people.find((p) => p.id === homeId) : undefined;
  const recentCount = graph ? graph.people.filter((p) => p.nk && p.nk.length > 0).length : 0;

  const goHome = () => {
    if (!homePerson) return;
    if (view.rootId && view.rootId !== '*' && view.rootId !== homePerson.id) setView({ rootId: null });
    selectPerson(homePerson.id, { focus: true, fly: true, drawer: false });
  };

  return (
    <header className="safe-header relative z-30 flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 sm:gap-3 sm:px-4">
      <TreeSwitcher />

      <div className="mx-auto flex w-full min-w-0 max-w-md flex-1 justify-center"><Search /></div>

      <div className="flex shrink-0 items-center sm:gap-0.5">
        {readOnly && <span className="mr-1 hidden items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-2 sm:inline-flex"><Eye className="size-3.5" aria-hidden="true" />Shared view</span>}
        {recentCount > 0 && (
          <Button
            type="button"
            variant="secondary"
            title={`${recentCount} people with new photos, documents or details in the last 30 days`}
            onClick={() => openModal('whatsNew')}
            className="mr-1 h-9 px-2.5 py-1.5 text-xs max-sm:size-11 max-sm:px-0 sm:px-3"
          >
            <Sparkles className="size-4 shrink-0 text-ok" aria-hidden="true" />
            <span className="max-sm:sr-only">Recent</span>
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
