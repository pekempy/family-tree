import { useCallback, useRef, useState, type DragEvent } from 'react';
import { CheckCircle2, ChevronDown, FileUp, UploadCloud } from 'lucide-react';
import type { ImportResult } from '@shared/types';
import { api } from '../lib/api';
import { humanSize } from '../lib/format';
import { useApp } from '../lib/store';
import { Button, Field, Modal, TextInput } from './ui';

type ImportChoice = 'merge' | 'overwrite' | 'new';

export default function ImportModal() {
  const { modal, openModal, treeId, refreshGraph, loadGraph } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [choice, setChoice] = useState<ImportChoice>('merge');
  const [treeName, setTreeName] = useState('');
  const [overwritePhrase, setOverwritePhrase] = useState('');
  const [overwriteChecked, setOverwriteChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const acceptFile = (candidate?: File) => {
    setError(''); setResult(null);
    if (!candidate) return;
    if (!candidate.name.toLocaleLowerCase().endsWith('.ged')) { setFile(null); setError('Choose a GEDCOM file with a .ged extension.'); return; }
    setFile(candidate);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(false); acceptFile(event.dataTransfer.files[0]); };
  const close = useCallback(() => {
    if (busy) return;
    openModal(null); setFile(null); setChoice('merge'); setTreeName('');
    setOverwritePhrase(''); setOverwriteChecked(false); setError(''); setResult(null); setDragging(false);
    if (inputRef.current) inputRef.current.value = '';
  }, [busy, openModal]);
  // Keep this below every hook: returning earlier changes the hook count when the dialog opens (React error #310).
  if (modal !== 'import') return null;
  const isReady = !!file && !busy && (choice !== 'overwrite' || (overwriteChecked && overwritePhrase.trim().toLocaleUpperCase() === 'OVERWRITE'));
  const runImport = async () => {
    if (!file || busy || (choice === 'overwrite' && !isReady)) return;
    if (choice !== 'new' && !treeId) { setError('No family tree is selected.'); return; }
    setBusy(true); setError(''); setResult(null);
    try {
      const imported = choice === 'new'
        ? await api.importAsNewTree(file, treeName.trim() || undefined)
        : await api.importGedcom(treeId!, file, choice);
      if (choice === 'new') await loadGraph(imported.treeId);
      else await refreshGraph();
      setResult(imported);
    } catch (e) { setError((e as Error).message || 'The GEDCOM file could not be imported.'); }
    finally { setBusy(false); }
  };

  return <Modal title="Import GEDCOM" onClose={close} wide footer={<><Button type="button" onClick={close} disabled={busy}>{result ? 'Done' : 'Cancel'}</Button>{!result && <Button type="button" variant="primary" busy={busy} disabled={!isReady} onClick={() => void runImport()}><FileUp className="size-4" />{busy ? 'Importing…' : choice === 'new' ? 'Create new tree' : 'Import file'}</Button>}</>}>
    {!result ? <div className="space-y-5">
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <div onDragEnter={(e) => { e.preventDefault(); setDragging(true); }} onDragOver={(e) => e.preventDefault()} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={onDrop} className={`rounded-2xl border border-dashed px-5 py-6 text-center transition-colors ${dragging ? 'border-accent bg-surface-2' : 'border-line bg-surface-2/45'}`}>
        <input ref={inputRef} type="file" accept=".ged,application/x-gedcom" className="sr-only" aria-label="Choose a GEDCOM file" onChange={(e) => acceptFile(e.target.files?.[0])} />
        <UploadCloud className="mx-auto size-7 text-ink-3" />
        <p className="mt-2 text-sm font-medium text-ink">{file ? file.name : 'Drop a GEDCOM file here'}</p>
        <p className="mt-1 text-xs text-ink-3">{file ? humanSize(file.size) : 'or choose one from your device'}</p>
        <Button type="button" className="mt-3" onClick={() => inputRef.current?.click()}><FileUp className="size-4" />{file ? 'Choose another file' : 'Choose .ged file'}</Button>
      </div>
      <fieldset><legend className="mb-2 text-sm font-medium text-ink">How should this file be imported?</legend><div className="grid gap-2 sm:grid-cols-3">
        <ChoiceCard checked={choice === 'merge'} onSelect={() => setChoice('merge')} title="Smart merge" description="Matches by XREF, then name and birth year. Adds or updates records while keeping local photos and edits not present in the file." />
        <ChoiceCard checked={choice === 'overwrite'} onSelect={() => setChoice('overwrite')} title="Full overwrite" description="Replaces everything in this tree. An automatic backup is made first." />
        <ChoiceCard checked={choice === 'new'} onSelect={() => setChoice('new')} title="New tree" description="Creates a separate tree from this GEDCOM without changing the current one." />
      </div></fieldset>
      {choice === 'new' && <Field label="New tree name" hint="Leave blank to use the name stored in the GEDCOM file."><TextInput value={treeName} onChange={(e) => setTreeName(e.target.value)} placeholder="e.g. Hartley family" /></Field>}
      {choice === 'overwrite' && <div className="rounded-xl border border-danger/30 bg-danger/10 p-4">
        <p className="text-sm font-medium text-danger">This replaces all people, families, and sources in the selected tree.</p>
        <label className="mt-3 flex items-start gap-2 text-sm text-ink-2"><input type="checkbox" checked={overwriteChecked} onChange={(e) => setOverwriteChecked(e.target.checked)} className="mt-1" /><span>I understand this will replace the current tree. A backup will be created automatically.</span></label>
        <Field label="Type OVERWRITE to continue" className="mt-3"><TextInput value={overwritePhrase} onChange={(e) => setOverwritePhrase(e.target.value)} autoComplete="off" /></Field>
      </div>}
    </div> : <ImportSummary result={result} />}
  </Modal>;
}

function ChoiceCard({ checked, onSelect, title, description }: { checked: boolean; onSelect: () => void; title: string; description: string }) {
  return <label className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${checked ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:bg-surface-2/60'}`}>
    <span className="flex items-start gap-2.5"><input type="radio" name="import-choice" value={title} checked={checked} onChange={onSelect} className="mt-0.5 accent-[var(--c-accent)]" /><span><span className="block text-sm font-semibold text-ink">{title}</span><span className="mt-1 block text-xs leading-5 text-ink-3">{description}</span></span></span>
  </label>;
}

function ImportSummary({ result }: { result: ImportResult }) {
  const [showWarnings, setShowWarnings] = useState(false);
  const warnings = result.warnings.slice(0, 50);
  return <div className="space-y-4">
    <div className="flex items-start gap-3 rounded-xl border border-ok/25 bg-ok/10 p-4"><CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" /><div><h3 className="font-serif text-lg font-semibold">Import complete</h3><p className="mt-1 text-sm text-ink-2">{result.mode === 'new' ? 'A new family tree is ready.' : result.mode === 'merge' ? 'The file has been merged into the current tree.' : 'The tree has been replaced from the GEDCOM file.'}</p></div></div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Count label="People added" value={result.peopleAdded} /><Count label="Updated" value={result.peopleUpdated} /><Count label="Unchanged" value={result.peopleUnchanged} /><Count label="Removed" value={result.peopleRemoved} />
      <Count label="Families added" value={result.familiesAdded} /><Count label="Families updated" value={result.familiesUpdated} /><Count label="Families removed" value={result.familiesRemoved} /><Count label="Sources added" value={result.sourcesAdded} />
    </div>
    {result.backup && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-2">Automatic backup: <a className="font-medium text-accent underline underline-offset-2" href={api.backupUrl(result.backup)} download>{result.backup}</a></p>}
    {result.warnings.length > 0 && <div className="rounded-xl border border-line"><button type="button" aria-expanded={showWarnings} onClick={() => setShowWarnings((v) => !v)} className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left text-sm font-medium"><span>{result.warnings.length} {result.warnings.length === 1 ? 'warning' : 'warnings'}</span><ChevronDown className={`size-4 transition-transform ${showWarnings ? 'rotate-180' : ''}`} /></button>{showWarnings && <ul className="max-h-56 space-y-1 overflow-y-auto border-t border-line px-5 py-3 text-xs leading-5 text-ink-2">{warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}{result.warnings.length > warnings.length && <li className="pt-1 text-ink-3">{result.warnings.length - warnings.length} more warnings not shown.</li>}</ul>}</div>}
  </div>;
}

function Count({ label, value }: { label: string; value: number }) { return <div className="rounded-xl bg-surface-2/65 px-3 py-3"><p className="font-serif text-2xl font-semibold tabular-nums">{value}</p><p className="mt-0.5 text-xs text-ink-3">{label}</p></div>; }
