import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { Check, Copy, ExternalLink, FileDown, FileUp, Link2, Monitor, Moon, Palette, Plus, RefreshCw, Shield, Sun, Trash2 } from 'lucide-react';
import type { BackupInfo, ShareDTO, ShareOptions } from '@shared/types';
import { api, shareUrl } from '../lib/api';
import { humanSize, timeAgo } from '../lib/format';
import { FONT_IDS, useApp, type FontId, type ThemeMode } from '../lib/store';
import { Button, Field, Modal, TextInput, Toggle } from './ui';

type Tab = 'sharing' | 'data' | 'appearance';
const TABS: Tab[] = ['sharing', 'data', 'appearance'];
const FONT_LABELS: Record<FontId, { name: string; hint: string }> = {
  heirloom: { name: 'Heirloom', hint: 'Fraunces with Inter. Warm, soft serif headings.' },
  classic: { name: 'Classic', hint: 'Source Serif with Source Sans. Book-like and quiet.' },
  modern: { name: 'Modern', hint: 'Plus Jakarta Sans with Inter. Clean and geometric.' },
  editorial: { name: 'Editorial', hint: 'Playfair Display with DM Sans. High-contrast display serif.' },
  system: { name: 'System', hint: 'Your device’s own serif and sans-serif fonts.' },
};
const THEME_CHOICES: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'Match device', icon: Monitor },
];
const DEFAULT_OPTIONS: ShareOptions = { redactLiving: true, hideBirthDates: false, hideNotes: false, hidePlaces: false, hidePhotos: false, hideDocuments: true };
const PRIVACY_OPTIONS: { key: keyof ShareOptions; label: string; hint?: string }[] = [
  { key: 'redactLiving', label: 'Redact living people', hint: 'People with no death date born in the last 100 years appear only as “Living”.' },
  { key: 'hideBirthDates', label: 'Hide birth, death & marriage dates' },
  { key: 'hideNotes', label: 'Hide notes and biographies' },
  { key: 'hidePlaces', label: 'Hide places' },
  { key: 'hidePhotos', label: 'Hide photos' },
  { key: 'hideDocuments', label: 'Hide documents and certificates', hint: 'PDFs and anything tagged as a certificate or record. Off means anyone with the link can read them.' },
];

export default function SettingsModal() {
  const { modal, openModal, treeId, trees, refreshGraph } = useApp();
  const tree = trees.find((item) => item.id === treeId);
  const [tab, setTab] = useState<Tab>('sharing');
  const [shares, setShares] = useState<ShareDTO[]>([]);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [loadingShares, setLoadingShares] = useState(false);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [error, setError] = useState('');
  const [copyState, setCopyState] = useState('');
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState('');
  const [options, setOptions] = useState<ShareOptions>(DEFAULT_OPTIONS);
  const [newToken, setNewToken] = useState('');
  const [editingTreeName, setEditingTreeName] = useState(tree?.name ?? '');
  const [renaming, setRenaming] = useState(false);
  const [updatingToken, setUpdatingToken] = useState('');

  useEffect(() => { if (tree) setEditingTreeName(tree.name); }, [tree?.id, tree?.name]);
  useEffect(() => {
    if (modal !== 'settings' || !treeId || tab !== 'sharing') return;
    setLoadingShares(true); setError('');
    api.shares(treeId).then(setShares).catch((e) => setError((e as Error).message || 'Could not load share links.')).finally(() => setLoadingShares(false));
  }, [modal, treeId, tab]);
  useEffect(() => {
    if (modal !== 'settings' || !treeId || tab !== 'data') return;
    setLoadingBackups(true); setError('');
    api.backups(treeId).then(setBackups).catch((e) => setError((e as Error).message || 'Could not load backups.')).finally(() => setLoadingBackups(false));
  }, [modal, treeId, tab]);

  const close = useCallback(() => openModal(null), [openModal]);
  if (modal !== 'settings') return null;
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, current: Tab) => {
    const i = TABS.indexOf(current);
    const next = event.key === 'Home' ? TABS[0] : event.key === 'End' ? TABS[TABS.length - 1] : event.key === 'ArrowRight' ? TABS[(i + 1) % TABS.length] : event.key === 'ArrowLeft' ? TABS[(i + TABS.length - 1) % TABS.length] : null;
    if (!next) return;
    event.preventDefault(); setTab(next); document.getElementById(`${next}-tab`)?.focus();
  };
  const updateShare = async (share: ShareDTO, patch: Partial<ShareOptions>) => {
    setUpdatingToken(share.token); setError('');
    try {
      const updated = await api.updateShare(share.token, patch);
      setShares((current) => current.map((item) => item.token === share.token ? updated : item));
    } catch (e) { setError((e as Error).message || 'Could not update this link.'); }
    finally { setUpdatingToken(''); }
  };
  const createLink = async () => {
    if (!treeId || creating) return;
    setCreating(true); setError(''); setCopyState('');
    try {
      const created = await api.createShare(treeId, { ...options, ...(label.trim() ? { label: label.trim() } : {}) });
      setShares((current) => [created, ...current]); setNewToken(created.token); setLabel(''); setOptions(DEFAULT_OPTIONS);
    } catch (e) { setError((e as Error).message || 'Could not create a share link.'); }
    finally { setCreating(false); }
  };
  const revoke = async (share: ShareDTO) => {
    if (!window.confirm(`Revoke${share.label ? ` “${share.label}”` : ''} share link? Anyone using it will lose access.`)) return;
    setUpdatingToken(share.token); setError('');
    try { const revoked = await api.revokeShare(share.token); setShares((current) => current.map((item) => item.token === share.token ? revoked : item)); }
    catch (e) { setError((e as Error).message || 'Could not revoke this link.'); }
    finally { setUpdatingToken(''); }
  };
  const rename = async () => {
    if (!treeId || !editingTreeName.trim() || editingTreeName.trim() === tree?.name) return;
    setRenaming(true); setError('');
    try { await api.renameTree(treeId, editingTreeName.trim()); await refreshGraph(); }
    catch (e) { setError((e as Error).message || 'Could not rename this tree.'); }
    finally { setRenaming(false); }
  };

  return <Modal title="Settings" onClose={close} wide>
    <div className="-mt-1">
      <div role="tablist" aria-label="Settings sections" className="mb-5 flex gap-1 border-b border-line">
        <button id="sharing-tab" type="button" role="tab" aria-selected={tab === 'sharing'} aria-controls="settings-sharing" onKeyDown={(event) => handleTabKey(event, 'sharing')} onClick={() => { setTab('sharing'); setError(''); }} className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${tab === 'sharing' ? 'border-accent text-ink' : 'border-transparent text-ink-3 hover:text-ink-2'}`}><Link2 className="mr-1.5 inline size-4" />Sharing</button>
        <button id="data-tab" type="button" role="tab" aria-selected={tab === 'data'} aria-controls="settings-data" onKeyDown={(event) => handleTabKey(event, 'data')} onClick={() => { setTab('data'); setError(''); }} className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${tab === 'data' ? 'border-accent text-ink' : 'border-transparent text-ink-3 hover:text-ink-2'}`}><FileDown className="mr-1.5 inline size-4" />Data & backups</button>
        <button id="appearance-tab" type="button" role="tab" aria-selected={tab === 'appearance'} aria-controls="settings-appearance" onKeyDown={(event) => handleTabKey(event, 'appearance')} onClick={() => { setTab('appearance'); setError(''); }} className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${tab === 'appearance' ? 'border-accent text-ink' : 'border-transparent text-ink-3 hover:text-ink-2'}`}><Palette className="mr-1.5 inline size-4" />Appearance</button>
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {tab === 'sharing' && copyState.startsWith('Copy failed') && <p role="status" className="mb-3 text-sm text-danger">{copyState}</p>}
      {tab === 'sharing' ? <div id="settings-sharing" role="tabpanel" aria-labelledby="sharing-tab" className="space-y-5">
        {newToken && <div className="rounded-xl border border-accent/35 bg-accent/5 p-3.5"><p className="mb-2 flex items-center gap-2 text-sm font-medium text-ink"><Check className="size-4 text-ok" />New share link created</p><ShareLink token={newToken} copyState={copyState} setCopyState={setCopyState} /></div>}
        <section><div className="mb-3 flex items-center justify-between"><div><h3 className="font-serif text-lg font-semibold">Your share links</h3><p className="mt-0.5 text-xs text-ink-3">Each link has its own privacy settings.</p></div><Button type="button" className="px-2.5 py-1.5" disabled={loadingShares} onClick={() => { if (treeId) { setLoadingShares(true); api.shares(treeId).then(setShares).catch((e) => setError((e as Error).message)).finally(() => setLoadingShares(false)); } }}><RefreshCw className="size-3.5" />Refresh</Button></div>
          {loadingShares ? <p className="py-5 text-center text-sm text-ink-3">Loading share links…</p> : shares.length ? <ul className="divide-y divide-line rounded-xl border border-line">{shares.map((share) => <li key={share.token} className="p-3.5"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h4 className="truncate text-sm font-medium text-ink">{share.label || 'Untitled link'}</h4><span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${share.revokedAt ? 'bg-surface-2 text-ink-3' : 'bg-ok/10 text-ok'}`}>{share.revokedAt ? 'Revoked' : 'Active'}</span></div><p className="mt-1 text-xs text-ink-3">Created {new Date(share.createdAt).toLocaleDateString()}{share.lastAccessedAt ? ` · Last opened ${timeAgo(share.lastAccessedAt)} · ${share.accessCount} visits` : ' · Not opened yet'}</p></div><div className="flex shrink-0 items-center gap-1"><CopyLink token={share.token} copyState={copyState} setCopyState={setCopyState} /><a href={shareUrl(share.token)} target="_blank" rel="noreferrer" aria-label="Open share link in new tab" title="Open in new tab" className="grid size-9 place-items-center rounded-lg text-ink-2 hover:bg-surface-2"><ExternalLink className="size-4" /></a>{!share.revokedAt && <Button type="button" variant="ghost" className="size-9 p-0! text-danger hover:text-danger" aria-label="Revoke share link" disabled={updatingToken === share.token} onClick={() => void revoke(share)}><Trash2 className="size-4" /></Button>}</div></div>
            {!share.revokedAt && <div className="mt-3 border-t border-line/70 pt-2"><p className="mb-1 text-[11px] font-medium text-ink-3">Privacy for this link</p>{PRIVACY_OPTIONS.map((item) => <Toggle key={item.key} label={item.label} hint={item.hint} checked={share[item.key]} onChange={(value) => void updateShare(share, { [item.key]: value })} />)}</div>}
          </li>)}</ul> : <div className="rounded-xl bg-surface-2/55 px-4 py-6 text-center"><Shield className="mx-auto size-5 text-ink-3" /><p className="mt-2 text-sm font-medium text-ink-2">No share links yet</p><p className="mt-1 text-xs text-ink-3">Create a private, read-only view to share your family tree.</p></div>}
        </section>
        <section className="rounded-xl border border-line p-4"><h3 className="font-serif text-lg font-semibold">Create a link</h3><p className="mt-1 text-xs leading-5 text-ink-3">Share links are read-only and can be revoked at any time.</p><Field label="Label (optional)" className="mt-3"><TextInput value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Cousins" /></Field><div className="mt-3 divide-y divide-line/70">{PRIVACY_OPTIONS.map((item) => <Toggle key={item.key} label={item.label} hint={item.hint} checked={options[item.key]} onChange={(value) => setOptions((current) => ({ ...current, [item.key]: value }))} />)}</div><Button type="button" variant="primary" busy={creating} className="mt-3" disabled={!treeId} onClick={() => void createLink()}><Plus className="size-4" />Create link</Button></section>
      </div> : tab === 'appearance' ? <AppearancePanel /> : <div id="settings-data" role="tabpanel" aria-labelledby="data-tab" className="space-y-5">
        <section className="rounded-xl border border-line p-4"><h3 className="font-serif text-lg font-semibold">Family tree</h3><Field label="Tree name" className="mt-3"><div className="flex gap-2"><TextInput value={editingTreeName} onChange={(e) => setEditingTreeName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void rename(); }} /><Button type="button" variant="primary" busy={renaming} disabled={!editingTreeName.trim() || editingTreeName.trim() === tree?.name} onClick={() => void rename()}>Save name</Button></div></Field>
          {tree && <div className="mt-4 grid grid-cols-3 gap-2"><Stat label="People" value={tree.peopleCount} /><Stat label="Families" value={tree.familyCount} /><Stat label="Media" value={tree.mediaCount} /></div>}
          <div className="mt-4 flex flex-wrap gap-2"><a href={treeId ? api.exportUrl(treeId) : '#'} download={tree ? `${tree.name}.ged` : 'family-tree.ged'} className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm font-medium text-ink hover:border-ink-3"><FileDown className="size-4" />Export GEDCOM</a><Button type="button" onClick={() => openModal('import')}><FileUp className="size-4" />Import GEDCOM…</Button></div>
        </section>
        <section><div className="mb-2 flex items-center justify-between"><div><h3 className="font-serif text-lg font-semibold">Backups</h3><p className="mt-0.5 text-xs text-ink-3">Automatic backups created before full overwrites.</p></div>{loadingBackups && <span className="text-xs text-ink-3">Loading…</span>}</div>
          {backups.length ? <ul className="divide-y divide-line rounded-xl border border-line">{backups.map((backup) => <li key={backup.name} className="flex items-center justify-between gap-3 px-3.5 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium text-ink">{backup.name}</p><p className="mt-0.5 text-xs text-ink-3">{backup.kind === 'sqlite' ? 'Database backup' : 'GEDCOM'} · {humanSize(backup.size)} · {new Date(backup.createdAt).toLocaleString()}</p></div><a href={api.backupUrl(backup.name)} download aria-label={`Download backup ${backup.name}`} className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-surface-2"><FileDown className="size-4" /></a></li>)}</ul> : !loadingBackups && <p className="rounded-xl bg-surface-2/55 px-4 py-5 text-center text-sm text-ink-3">No backups available.</p>}
        </section>
      </div>}
    </div>
  </Modal>;
}

function ShareLink({ token, copyState, setCopyState }: { token: string; copyState: string; setCopyState: (value: string) => void }) {
  const url = shareUrl(token);
  return <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 truncate rounded-lg bg-surface px-2.5 py-2 text-xs text-ink-2">{url}</code><CopyLink token={token} copyState={copyState} setCopyState={setCopyState} /><a href={url} target="_blank" rel="noreferrer" aria-label="Open share link in new tab" className="grid size-9 place-items-center rounded-lg text-ink-2 hover:bg-surface-2"><ExternalLink className="size-4" /></a></div>;
}

function CopyLink({ token, copyState, setCopyState }: { token: string; copyState: string; setCopyState: (value: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const text = shareUrl(token);
    try { await navigator.clipboard.writeText(text); }
    catch {
      const field = document.createElement('textarea'); field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0'; document.body.append(field); field.select();
      const ok = document.execCommand('copy'); field.remove(); if (!ok) { setCopyState('Copy failed — select the link text to copy it.'); setCopied(false); return; }
    }
    setCopyState(token); setCopied(true); window.setTimeout(() => setCopied(false), 1800);
  };
  const isCopied = copied || copyState === token;
  return <Button type="button" className="size-9 p-0!" aria-label={isCopied ? 'Link copied' : 'Copy share link'} onClick={() => void copy()}>{isCopied ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />}</Button>;
}

function Stat({ label, value }: { label: string; value: number }) { return <div className="rounded-lg bg-surface-2/65 px-3 py-2"><p className="font-serif text-xl font-semibold tabular-nums">{value}</p><p className="text-[11px] text-ink-3">{label}</p></div>; }

function AppearancePanel() {
  const themeMode = useApp((s) => s.themeMode);
  const setThemeMode = useApp((s) => s.setThemeMode);
  const font = useApp((s) => s.font);
  const setFont = useApp((s) => s.setFont);
  return <div id="settings-appearance" role="tabpanel" aria-labelledby="appearance-tab" className="space-y-5">
    <section className="rounded-xl border border-line p-4">
      <h3 className="font-serif text-lg font-semibold">Theme</h3>
      <div role="radiogroup" aria-label="Theme" className="mt-3 grid grid-cols-3 gap-2">
        {THEME_CHOICES.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="radio" aria-checked={themeMode === id} onClick={() => setThemeMode(id)} className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${themeMode === id ? 'border-accent bg-surface-2 text-ink' : 'border-line text-ink-2 hover:bg-surface-2'}`}><Icon className="size-4" />{label}</button>)}
      </div>
    </section>
    <section className="rounded-xl border border-line p-4">
      <h3 className="font-serif text-lg font-semibold">Typeface</h3>
      <p className="mt-1 text-sm text-ink-3">Applies to the whole app, including names on the tree.</p>
      <div role="radiogroup" aria-label="Typeface" className="mt-3 grid gap-2 sm:grid-cols-2">
        {FONT_IDS.map((id) => <button key={id} type="button" role="radio" aria-checked={font === id} data-font={id} onClick={() => setFont(id)} className={`rounded-lg border p-3 text-left transition-colors ${font === id ? 'border-accent bg-surface-2' : 'border-line hover:bg-surface-2'}`}>
          <span className="flex items-center justify-between"><span className="font-serif text-lg font-semibold text-ink">{FONT_LABELS[id].name}</span>{font === id && <Check className="size-4 text-accent" />}</span>
          <span className="mt-0.5 block font-serif text-base text-ink">Eleanor Margaret Watson</span>
          <span className="mt-0.5 block font-sans text-xs text-ink-2">b. 14 Mar 1921 · Leverton, Lincolnshire</span>
          <span className="mt-1.5 block font-sans text-xs text-ink-3">{FONT_LABELS[id].hint}</span>
        </button>)}
      </div>
    </section>
  </div>;
}
