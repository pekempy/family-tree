import { useEffect } from 'react';
import { AlertTriangle, Upload } from 'lucide-react';
import { useApp } from './lib/store';
import { setShareToken } from './lib/api';
import { syntheticGraph } from './tree/synthetic';
import TopBar from './components/TopBar';
import TreeView from './components/TreeView';
import ViewPanel from './components/ViewPanel';
import PersonDrawer from './components/PersonDrawer';
import PersonPeek from './components/PersonPeek';
import ImportModal from './components/ImportModal';
import SettingsModal from './components/SettingsModal';
import NewPersonModal from './components/NewPersonModal';
import WhatsNewModal from './components/WhatsNewModal';
import { Button } from './components/ui';

const shareMatch = /^\/share\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname);

export default function App() {
  const error = useApp((s) => s.error);
  const readOnly = useApp((s) => s.readOnly);
  const graph = useApp((s) => s.graph);
  const loading = useApp((s) => s.loading);
  const openModal = useApp((s) => s.openModal);

  useEffect(() => {
    const stress = Number(new URLSearchParams(location.search).get('stress'));
    if (stress > 0) {
      const g = syntheticGraph(stress);
      useApp.setState({ graph: g, treeId: g.tree.id, homeId: g.homeId ?? null, focusId: g.homeId ?? null, loading: false, readOnly: true });
      return;
    }
    if (shareMatch) setShareToken(shareMatch[1]);
    void useApp.getState().init({ shareToken: shareMatch?.[1] });
  }, []);

  if (error) {
    const empty = !readOnly && !graph && /No trees/i.test(error);
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-sm text-center">
          <span className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-surface-2 text-accent">{empty ? <Upload className="size-6" /> : <AlertTriangle className="size-6" />}</span>
          <h1 className="font-serif text-xl font-semibold">{empty ? 'Your tree is empty' : shareMatch ? 'This link is no longer available' : 'Something went wrong'}</h1>
          <p className="mt-2 text-sm text-ink-2">{shareMatch ? 'The share link may have been revoked or mistyped.' : error}</p>
          {empty && <Button variant="primary" className="mt-5" onClick={() => openModal('import')}>Import a GEDCOM file</Button>}
        </div>
        {empty && <ImportModal />}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <TreeView />
        <ViewPanel />
        <PersonDrawer />
        <PersonPeek />
      </main>
      {loading && !graph && <div className="pointer-events-none fixed inset-0 grid place-items-center bg-bg text-sm text-ink-3">Loading family tree…</div>}
      <WhatsNewModal />
      {!readOnly && (<><ImportModal /><SettingsModal /><NewPersonModal /></>)}
    </div>
  );
}
