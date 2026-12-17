import { create } from 'zustand';
import type { Me, TreeGraph, TreeSummary } from '@shared/types';
import { api, getShareToken } from './api';
import { DEFAULT_CONDENSE, type Condense } from '../tree/layout';

export type ViewMode = 'vertical' | 'horizontal' | 'focus';
/** For vertical/horizontal modes: which way the chart grows from the root. */
export type ChartKind = 'descendants' | 'pedigree';

export interface ViewSettings {
  mode: ViewMode;
  chartKind: ChartKind;
  /** Focus mode orientation (ancestors above/left, descendants below/right). */
  focusOrientation: 'vertical' | 'horizontal';
  ancestorDepth: number; // generations of ancestors (focus + pedigree)
  descendantDepth: number; // generations of descendants (focus + descendants), 0..20 (20 = all)
  /** Root of vertical/horizontal charts: a person id, '*' for the whole tree, null = founder line of the focus person. */
  rootId: string | null;
  /** Focus mode: fold far branches into "+N" badges and tighten spacing. */
  /** Colour ancestor lines and lines of descent. */
  colorBranches: boolean;
  /** Show each person's 1..10 confidence ring at the top-left of cards. */
  showConfidence: boolean;
  /** Fade out cards whose confidence rating falls outside [confidenceMin, confidenceMax]. */
  filterConfidence: boolean;
  confidenceMin: number;
  confidenceMax: number;
  condensed: boolean;
  /** Options for condensed focus charts. */
  condense: Condense;
}

export type ThemeMode = 'light' | 'dark' | 'system';
export type FontId = 'heirloom' | 'classic' | 'modern' | 'editorial' | 'system';
export const FONT_IDS: FontId[] = ['heirloom', 'classic', 'modern', 'editorial', 'system'];

export type ModalKind = null | 'settings' | 'import' | 'share' | 'backups' | 'newPerson' | 'whatsNew';

interface AppState {
  me: Me | null;
  readOnly: boolean;
  treeId: string | null;
  trees: TreeSummary[];
  graph: TreeGraph | null;
  loading: boolean;
  error: string | null;

  focusId: string | null; // the "focal" person (focus mode root; highlighted everywhere)
  homeId: string | null; // the user's "home" person (reference point for relationships)
  selectedId: string | null; // person shown in the drawer
  drawerOpen: boolean;
  modal: ModalKind;
  /** User preference; `theme` below is what it resolves to right now. */
  themeMode: ThemeMode;
  theme: 'light' | 'dark';
  font: FontId;
  view: ViewSettings;
  /** Folded branches the user has expanded (see LayoutParams.open). */
  openBranches: ReadonlySet<string>;
  /** Optional grandparent person id to isolate a single ancestor line. */
  ancestorLineId: string | null;
  toggleBranch: (key: string) => void;
  foldAllBranches: () => void;
  setAncestorLine: (personId: string | null) => void;
  toggleAncestorLine: (personId: string) => void;
  /** Camera request counter: increments whenever UI wants the canvas to fly to `flyToId`. */
  flyToId: string | null;
  flyNonce: number;

  init: (opts?: { shareToken?: string }) => Promise<void>;
  loadGraph: (treeId?: string) => Promise<void>;
  refreshGraph: () => Promise<void>;
  /** Select + open drawer; optionally recentre the tree on them. */
  selectPerson: (id: string | null, opts?: { focus?: boolean; fly?: boolean; drawer?: boolean }) => void;
  closeDrawer: () => void;
  openModal: (m: ModalKind) => void;
  setView: (patch: Partial<ViewSettings>) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setFont: (font: FontId) => void;
  setHomePerson: (personId: string) => Promise<void>;
  flyTo: (id: string) => void;
}

const homeStorageKey = (treeId: string) => {
  const token = getShareToken();
  return token ? `ft-home-share:${token}` : `ft-home:${treeId}`;
};

function resolveHomeId(graph: TreeGraph, readOnly: boolean): string | null {
  if (readOnly) {
    try {
      const saved = localStorage.getItem(homeStorageKey(graph.tree.id));
      if (saved && graph.people.some((p) => p.id === saved)) return saved;
    } catch { /* ignore storage errors */ }
  }
  if (graph.homeId && graph.people.some((p) => p.id === graph.homeId)) return graph.homeId;
  return graph.people[0]?.id ?? null;
}

const savedView = (): Partial<ViewSettings> => {
  try { return JSON.parse(localStorage.getItem('ft-view') ?? '{}'); } catch { return {}; }
};

const systemDark = matchMedia('(prefers-color-scheme: dark)');

/** Applies the mode to <html> and returns the resolved theme. */
function applyTheme(mode: ThemeMode): 'light' | 'dark' {
  const theme = mode === 'system' ? (systemDark.matches ? 'dark' : 'light') : mode;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  return theme;
}

export const useApp = create<AppState>((set, get) => ({
  me: null,
  readOnly: false,
  treeId: null,
  trees: [],
  graph: null,
  loading: true,
  error: null,
  focusId: null,
  homeId: null,
  selectedId: null,
  drawerOpen: false,
  modal: null,
  themeMode: (localStorage.getItem('ft-theme') as ThemeMode | null) ?? 'system',
  theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  font: (document.documentElement.dataset.font as FontId | undefined) ?? 'heirloom',
  view: { mode: 'focus', chartKind: 'descendants', focusOrientation: 'vertical', ancestorDepth: 4, descendantDepth: 3, rootId: null, colorBranches: true, showConfidence: false, filterConfidence: false, confidenceMin: 1, confidenceMax: 10, condensed: true, condense: DEFAULT_CONDENSE, ...savedView() },
  openBranches: new Set(),
  ancestorLineId: null,
  flyToId: null,
  flyNonce: 0,

  async init(opts) {
    set({ loading: true, error: null });
    try {
      if (opts?.shareToken) {
        const meta = await api.shareMeta(opts.shareToken);
        set({ readOnly: true, me: { readOnly: true } });
        document.title = `${meta.treeName} · Family Tree`;
        await get().loadGraph('shared');
      } else {
        const [me, trees] = await Promise.all([api.me(), api.trees()]);
        set({ me, trees, readOnly: me.readOnly });
        const stored = localStorage.getItem('ft-tree');
        const tree = trees.find((t) => t.id === stored) ?? trees[0];
        if (!tree) throw new Error('No trees yet — import a GEDCOM file to begin.');
        await get().loadGraph(tree.id);
      }
    } catch (e) {
      set({ error: (e as Error).message, loading: false });
    }
  },

  async loadGraph(treeId) {
    const id = treeId ?? get().treeId;
    if (!id) return;
    set({ loading: true });
    const graph = await api.graph(id);
    if (!getShareToken()) localStorage.setItem('ft-tree', graph.tree.id);
    const prevFocus = get().focusId;
    const exists = prevFocus && graph.people.some((p) => p.id === prevFocus);
    const homeId = resolveHomeId(graph, get().readOnly);
    set({
      graph, treeId: graph.tree.id, loading: false, error: null, homeId,
      focusId: exists ? prevFocus : homeId,
      ancestorLineId: null,
    });
  },

  async refreshGraph() {
    const id = get().treeId;
    if (!id) return;
    const graph = await api.graph(id);
    const { selectedId, focusId, readOnly } = get();
    const has = (pid: string | null) => !!pid && graph.people.some((p) => p.id === pid);
    const homeId = resolveHomeId(graph, readOnly);
    set({
      graph,
      homeId,
      selectedId: has(selectedId) ? selectedId : null,
      drawerOpen: has(selectedId) ? get().drawerOpen : false,
      focusId: has(focusId) ? focusId : homeId,
    });
    // the trees list carries counts
    if (!readOnly) api.trees().then((trees) => set({ trees })).catch(() => {});
  },

  selectPerson(id, opts) {
    const o = { focus: false, fly: false, drawer: true, ...opts };
    set((s) => {
      const nextFocus = id && o.focus ? id : s.focusId;
      const focusChanged = nextFocus !== s.focusId;
      // Centering on a person clears any pinned pedigree/descendant root and resets the ancestor-line filter to them.
      const clearPinnedRoot = Boolean(id && o.focus && s.view.rootId && s.view.rootId !== '*');
      const nextView = clearPinnedRoot ? { ...s.view, rootId: null } : s.view;
      if (clearPinnedRoot) localStorage.setItem('ft-view', JSON.stringify(nextView));
      return {
        selectedId: id,
        drawerOpen: id ? o.drawer : false,
        focusId: nextFocus,
        view: nextView,
        ancestorLineId: focusChanged || clearPinnedRoot ? null : s.ancestorLineId,
        flyToId: id && o.fly ? id : s.flyToId,
        flyNonce: id && o.fly ? s.flyNonce + 1 : s.flyNonce,
      };
    });
  },

  closeDrawer: () => set({ drawerOpen: false }),
  openModal: (modal) => set({ modal }),

  setView(patch) {
    const prev = get().view;
    const view = { ...prev, ...patch };
    localStorage.setItem('ft-view', JSON.stringify(view));
    const resetLine = patch.rootId !== undefined && patch.rootId !== prev.rootId;
    set(resetLine ? { view, ancestorLineId: null } : { view });
  },

  foldAllBranches: () => set({ openBranches: new Set() }),
  setAncestorLine: (ancestorLineId) => set((s) => {
    if (ancestorLineId && s.view.ancestorDepth < 2) {
      const view = { ...s.view, ancestorDepth: 4 };
      localStorage.setItem('ft-view', JSON.stringify(view));
      return { ancestorLineId, view };
    }
    return { ancestorLineId };
  }),
  toggleAncestorLine: (personId) => set((s) => ({ ancestorLineId: s.ancestorLineId === personId ? null : personId })),

  toggleBranch(key) {
    const next = new Set(get().openBranches);
    if (!next.delete(key)) next.add(key);
    set({ openBranches: next });
  },

  setThemeMode(themeMode) {
    localStorage.setItem('ft-theme', themeMode);
    set({ themeMode, theme: applyTheme(themeMode) });
  },

  setFont(font) {
    document.documentElement.dataset.font = font;
    localStorage.setItem('ft-font', font);
    set({ font });
  },

  async setHomePerson(personId) {
    const { graph, treeId, readOnly, trees } = get();
    if (!graph || !graph.people.some((p) => p.id === personId)) return;
    if (readOnly) {
      try { localStorage.setItem(homeStorageKey(graph.tree.id), personId); } catch { /* ignore */ }
      set({ homeId: personId });
      return;
    }
    if (!treeId) return;
    await api.setHomePerson(treeId, personId);
    set({
      homeId: personId,
      graph: { ...graph, homeId: personId },
      trees: trees.map((t) => (t.id === treeId ? { ...t, homePersonId: personId } : t)),
    });
  },

  flyTo: (id) => set((s) => ({ flyToId: id, flyNonce: s.flyNonce + 1 })),
}));

// Follow the OS while the preference is "system".
systemDark.addEventListener('change', () => {
  const { themeMode } = useApp.getState();
  if (themeMode === 'system') useApp.setState({ theme: applyTheme('system') });
});
