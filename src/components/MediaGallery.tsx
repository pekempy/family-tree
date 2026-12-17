import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, Download, FilePlus2, FileText, ImageIcon, MoreHorizontal, Pencil, Star, Trash2, X } from 'lucide-react';
import { canBePrimary, isDocumentMedia } from '@shared/media';
import { isWithinRecentWindow } from '@shared/recent';
import type { MediaDTO, PersonDetail } from '@shared/types';
import { api, mediaUrl } from '../lib/api';
import { fmtDate, humanSize } from '../lib/format';
import { Button, Field, TextInput, cx } from './ui';
import { TagEditor, TagList } from './TagEditor';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALL = '\u0000all';
const PHOTOS = '\u0000photos';
const DOCUMENTS = '\u0000documents';

const isPdfFile = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
const isDoc = (item: MediaDTO) => isDocumentMedia(item.mimeType, item.tags);
const isPdf = (item: MediaDTO) => !item.mimeType.startsWith('image/');
const label = (item: MediaDTO, fallback: string) => item.caption || item.fileName || fallback;

interface FilterOption { key: string; text: string; count: number }
interface StagedFile { key: number; file: File; caption: string }
let stagedKey = 0;

/** Everything stored for one person: photos, certificates and other scans, filterable by tag. */
export default function MediaGallery({ person, readOnly, onChange }: { person: PersonDetail; readOnly: boolean; onChange: () => Promise<void> | void }) {
  const [filter, setFilter] = useState(ALL);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [uploading, setUploading] = useState<{ index: number; total: number } | null>(null);
  const [uploadTags, setUploadTags] = useState<string[]>([]);
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const media = useMemo(() => [...person.media].sort((a, b) => a.sortOrder - b.sortOrder), [person.media]);
  const options = useMemo<FilterOption[]>(() => {
    const photos = media.filter((m) => !isDoc(m)).length;
    const out: FilterOption[] = [{ key: ALL, text: 'All', count: media.length }];
    if (photos && photos < media.length) out.push({ key: PHOTOS, text: 'Photos', count: photos }, { key: DOCUMENTS, text: 'Documents', count: media.length - photos });
    const counts = new Map<string, { text: string; count: number }>();
    for (const m of media) for (const tag of m.tags) {
      const key = tag.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1; else counts.set(key, { text: tag, count: 1 });
    }
    for (const [key, { text, count }] of [...counts].sort((a, b) => b[1].count - a[1].count || a[1].text.localeCompare(b[1].text))) out.push({ key: `tag:${key}`, text, count });
    return out;
  }, [media]);
  // A tag that no longer exists (renamed, removed) quietly falls back to everything instead of showing an empty grid.
  const active = options.some((o) => o.key === filter) ? filter : ALL;
  const visible = useMemo(() => media.filter((m) => {
    if (active === ALL) return true;
    if (active === PHOTOS) return !isDoc(m);
    if (active === DOCUMENTS) return isDoc(m);
    return m.tags.some((t) => `tag:${t.toLowerCase()}` === active);
  }), [media, active]);

  const openLightbox = (index: number) => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLightboxIndex(index);
  };
  const closeLightbox = () => {
    setLightboxIndex(null);
    requestAnimationFrame(() => returnFocus.current?.focus());
  };

  useEffect(() => {
    if (lightboxIndex === null) return;
    lightboxRef.current?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeLightbox(); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); setLightboxIndex((i) => i === null ? null : (i - 1 + visible.length) % visible.length); }
      if (event.key === 'ArrowRight') { event.preventDefault(); setLightboxIndex((i) => i === null ? null : (i + 1) % visible.length); }
      if (event.key === 'Tab' && lightboxRef.current) {
        const focusable = Array.from(lightboxRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex="0"]'));
        if (!focusable.length) { event.preventDefault(); return; }
        const first = focusable[0]!; const last = focusable[focusable.length - 1]!;
        if (document.activeElement === lightboxRef.current) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
        else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, visible.length]);
  // Deleting or retagging while the viewer is open can shrink the list underneath it.
  useEffect(() => { if (lightboxIndex !== null && lightboxIndex >= visible.length) setLightboxIndex(visible.length ? visible.length - 1 : null); }, [lightboxIndex, visible.length]);

  /** Validates picked or dropped files and queues them so each can be captioned and tagged before it is uploaded. */
  const stageFiles = (files: File[]) => {
    if (readOnly || !files.length || uploading) return;
    setError('');
    const valid: File[] = [];
    const invalid: string[] = [];
    files.forEach((file) => {
      if (!file.type.startsWith('image/') && !isPdfFile(file)) invalid.push(`${file.name}: not an image or PDF`);
      else if (file.size > MAX_FILE_BYTES) invalid.push(`${file.name}: larger than 25 MB`);
      else valid.push(file);
    });
    if (invalid.length) setError(invalid.join('. '));
    if (valid.length) setStaged((current) => [...current, ...valid.map((file) => ({ key: (stagedKey += 1), file, caption: '' }))]);
    if (fileInput.current) fileInput.current.value = '';
  };

  const uploadStaged = async () => {
    if (readOnly || !staged.length || uploading) return;
    setError('');
    const batch = staged;
    let completed = 0;
    try {
      for (const item of batch) {
        setUploading({ index: completed + 1, total: batch.length });
        await api.uploadMedia(person.id, [item.file], { caption: item.caption.trim() || undefined, tags: uploadTags });
        completed += 1;
      }
    } catch (e) {
      // Keep only what did not upload so the user can retry without re-picking the files.
      setStaged(batch.slice(completed));
      const message = `${(e as Error).message || 'Upload failed.'}${completed ? ` ${completed} of ${batch.length} files were added.` : ''}`;
      setError(message);
      if (completed) {
        try { await onChange(); } catch (refreshError) { setError(`${message} Refresh failed: ${(refreshError as Error).message}`); }
      }
      setUploading(null);
      return;
    }
    setUploading(null);
    setStaged([]);
    setUploadTags([]);
    try { await onChange(); } catch (e) { setError(`Files were uploaded, but details could not be refreshed: ${(e as Error).message}`); }
  };
  const cancelStaged = () => { if (!uploading) { setStaged([]); setUploadTags([]); } };

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => { stageFiles(Array.from(event.target.files ?? [])); };
  const handleDrop = (event: DragEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(false); stageFiles(Array.from(event.dataTransfer.files)); };

  return (
    <div>
      {error && <p role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

      {options.length > 2 && <div role="group" aria-label="Filter media" className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {options.map((o) => <button key={o.key} type="button" aria-pressed={active === o.key} onClick={() => setFilter(o.key)}
          className={cx('shrink-0 rounded-full border px-3 py-1 text-xs transition max-sm:min-h-9', active === o.key ? 'border-accent bg-accent/15 font-medium text-ink' : 'border-line bg-surface-2/60 text-ink-2 hover:border-ink-3')}>
          {o.text} <span className="tabular-nums text-ink-3">{o.count}</span>
        </button>)}
      </div>}

      {visible.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {visible.map((item, index) => <MediaTile key={item.id} media={item} index={index} onOpen={() => openLightbox(index)} readOnly={readOnly} onError={setError} onChange={onChange} />)}
      </div> : readOnly ? <p className="rounded-xl bg-surface-2/55 px-4 py-5 text-center text-sm text-ink-3">No photos or documents.</p> : null}

      {!readOnly && <div onDragEnter={(e) => { e.preventDefault(); setDragging(true); }} onDragOver={(e) => e.preventDefault()} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={handleDrop}
        className={cx('mt-3 rounded-xl border border-dashed px-3 py-4 text-center transition', dragging ? 'border-accent bg-accent/10' : 'border-line bg-surface-2/45', !media.length && 'py-6')}>
        <input ref={fileInput} className="sr-only" type="file" accept="image/*,application/pdf,.pdf" multiple onChange={handleFiles} aria-label="Choose photos or documents to upload" />
        <FilePlus2 className="mx-auto mb-1.5 size-5 text-ink-3" aria-hidden="true" />
        <p className="text-sm font-medium text-ink-2">{media.length ? 'Add to this person' : 'Add photos, certificates and records'}</p>
        <p className="mt-0.5 text-xs text-ink-3">Images and PDFs, up to 25 MB each</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-ink-3">
          <span>{uploading ? `Uploading file ${uploading.index} of ${uploading.total}…` : 'Drop files here or'}</span>
          <Button type="button" className="px-2.5 py-1.5 text-xs" disabled={!!uploading} onClick={() => fileInput.current?.click()}>Choose files</Button>
        </div>
        {staged.length > 0 && <div className="mt-4 space-y-3 rounded-lg border border-line bg-surface p-3 text-left" aria-label="Files ready to upload" role="group">
          <ul className="space-y-2.5">
            {staged.map((item) => <li key={item.key} className="flex items-start gap-2.5">
              <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3">{isPdfFile(item.file) ? <FileText className="size-4" /> : <ImageIcon className="size-4" />}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-ink">{item.file.name} <span className="font-normal text-ink-3">· {humanSize(item.file.size)}</span></p>
                <input value={item.caption} maxLength={2000} disabled={!!uploading} aria-label={`Caption for ${item.file.name}`} placeholder="Add a caption (optional)"
                  onChange={(e) => setStaged((current) => current.map((s) => s.key === item.key ? { ...s, caption: e.target.value } : s))}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none" />
              </div>
              <button type="button" disabled={!!uploading} onClick={() => setStaged((current) => current.filter((s) => s.key !== item.key))} aria-label={`Remove ${item.file.name}`} className="mt-1 grid size-8 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink disabled:opacity-40"><X className="size-4" /></button>
            </li>)}
          </ul>
          <TagEditor value={uploadTags} onChange={setUploadTags} label={staged.length > 1 ? `Tags for all ${staged.length} files` : 'Tags'} disabled={!!uploading} />
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" className="px-3 py-1.5 text-xs" disabled={!!uploading} onClick={cancelStaged}>Cancel</Button><Button type="button" variant="primary" className="px-3 py-1.5 text-xs" busy={!!uploading} onClick={() => void uploadStaged()}>Upload {staged.length} {staged.length === 1 ? 'file' : 'files'}</Button></div>
        </div>}
        {uploading && <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={uploading.total} aria-valuenow={uploading.index} className="mx-auto mt-3 h-1 max-w-xs overflow-hidden rounded-full bg-line"><div className="h-full bg-accent transition-all" style={{ width: `${(uploading.index / uploading.total) * 100}%` }} /></div>}
      </div>}

      {lightboxIndex !== null && visible[lightboxIndex] && <Lightbox media={visible} index={lightboxIndex} dialogRef={lightboxRef} onClose={closeLightbox} onIndex={setLightboxIndex} />}
    </div>
  );
}

function MediaTile({ media, index, onOpen, readOnly, onChange, onError }: { media: MediaDTO; index: number; onOpen: () => void; readOnly: boolean; onChange: () => Promise<void> | void; onError: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState(media.caption ?? '');
  const [date, setDate] = useState(media.date ?? '');
  const [tags, setTags] = useState(media.tags);
  const [busy, setBusy] = useState(false);
  const pdf = isPdf(media);
  const name = label(media, pdf ? 'Document' : `Photo ${index + 1}`);

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true); onError('');
    try { await action(); await onChange(); return true; }
    catch (e) { onError((e as Error).message || failure); return false; }
    finally { setBusy(false); }
  };
  const save = async () => { if (await run(() => api.updateMedia(media.id, { caption: caption.trim() || null, date: date.trim() || null, tags }), 'Could not update this item.')) setEditing(false); };
  const setPrimary = () => run(() => api.updateMedia(media.id, { isPrimary: true }), 'Could not set the profile photo.');
  const remove = () => { if (window.confirm(`Delete "${name}"? This cannot be undone.`)) void run(() => api.deleteMedia(media.id), 'Could not delete this item.'); };
  const openEditor = () => { setCaption(media.caption ?? ''); setDate(media.date ?? ''); setTags(media.tags); setEditing((v) => !v); };

  return <article className="group relative overflow-visible rounded-xl border border-line bg-surface-2">
    <button type="button" onClick={onOpen} className="block aspect-square w-full overflow-hidden rounded-t-xl focus-visible:outline-offset-[-3px]" aria-label={`Open ${name}`}>
      {pdf
        ? <span className="flex size-full flex-col items-center justify-center gap-2 bg-surface-2 p-3 text-ink-3"><FileText className="size-9" aria-hidden="true" /><span className="line-clamp-2 break-all text-center text-[11px] leading-4 text-ink-2">{media.fileName ?? 'document.pdf'}</span></span>
        : <img src={mediaUrl(media.id, 'thumb')} alt={media.caption || ''} loading="lazy" className="size-full object-cover transition group-hover:scale-[1.02]" />}
    </button>
    <div className="pointer-events-none absolute left-2 top-2 flex flex-wrap items-center gap-1">
      {media.isPrimary && <span className="inline-flex items-center gap-1 rounded-full bg-surface/90 px-2 py-1 text-[10px] font-medium text-ink shadow-sm"><Star className="size-3 fill-current text-accent" />Profile</span>}
      {pdf && <span className="rounded-full bg-surface/90 px-2 py-1 text-[10px] font-semibold tracking-wide text-ink-2 shadow-sm">PDF</span>}
      {isWithinRecentWindow(media.createdAt) && <span className="rounded-full bg-ok px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent-ink shadow-sm">New</span>}
    </div>
    {!readOnly && <details className="absolute right-2 top-2">
      <summary className="grid size-8 cursor-pointer list-none place-items-center rounded-full bg-surface/90 text-ink shadow-sm hover:bg-surface" aria-label={`Actions for ${name}`}><MoreHorizontal className="size-4" /></summary>
      <div className="absolute right-0 top-9 z-10 w-48 rounded-xl border border-line bg-surface p-2 shadow-card">
        {canBePrimary(media.mimeType, media.tags) && <Button type="button" variant="ghost" className="w-full justify-start px-2.5 py-2 text-xs" disabled={busy || media.isPrimary} onClick={() => void setPrimary()}><Star className="size-3.5" />Set as profile photo</Button>}
        <Button type="button" variant="ghost" className="w-full justify-start px-2.5 py-2 text-xs" disabled={busy} onClick={openEditor}><Pencil className="size-3.5" />Edit details & tags</Button>
        <Button type="button" variant="ghost" className="w-full justify-start px-2.5 py-2 text-xs text-danger hover:text-danger" disabled={busy} onClick={remove}><Trash2 className="size-3.5" />Delete</Button>
      </div>
    </details>}
    <div className="space-y-1 px-2.5 py-2">
      {(media.caption || media.date || pdf) && <div><p className="line-clamp-2 break-words text-xs font-medium leading-4 text-ink">{media.caption || (pdf ? media.fileName : 'Untitled photo')}</p>{media.date && <p className="mt-0.5 text-[11px] text-ink-3">{fmtDate(media.date)}</p>}</div>}
      <TagList tags={media.tags} max={2} />
    </div>
    {editing && !readOnly && <div className="space-y-3 border-t border-line bg-surface p-2.5">
      <Field label="Caption"><TextInput value={caption} onChange={(e) => setCaption(e.target.value)} /></Field>
      <Field label="Date"><TextInput value={date} onChange={(e) => setDate(e.target.value)} placeholder="e.g. 12 MAR 1902" /></Field>
      <TagEditor value={tags} onChange={setTags} disabled={busy} />
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" className="px-3 py-1.5 text-xs" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button><Button type="button" variant="primary" className="px-3 py-1.5 text-xs" busy={busy} onClick={() => void save()}>Save</Button></div>
    </div>}
  </article>;
}

function Lightbox({ media, index, dialogRef, onClose, onIndex }: { media: MediaDTO[]; index: number; dialogRef: RefObject<HTMLDivElement | null>; onClose: () => void; onIndex: (index: number) => void }) {
  const item = media[index]!;
  const pdf = isPdf(item);
  const title = label(item, `${pdf ? 'Document' : 'Photo'} ${index + 1} of ${media.length}`);
  const src = mediaUrl(item.id, 'full');
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-3 sm:p-8" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={pdf ? 'Document viewer' : 'Photo viewer'} className="relative flex max-h-full w-full max-w-5xl flex-col outline-none">
      <div className="mb-3 flex items-center justify-between gap-3 text-white">
        <div className="min-w-0"><p className="truncate text-sm">{title}{item.date ? ` · ${fmtDate(item.date)}` : ''}</p>{item.size ? <p className="text-xs text-white/60">{humanSize(item.size)}</p> : null}</div>
        <div className="flex shrink-0 items-center gap-1">
          <a href={src} download={item.fileName ?? undefined} target={pdf ? '_blank' : undefined} rel="noreferrer" aria-label={pdf ? 'Open document in a new tab' : 'Download photo'} className="grid size-10 place-items-center rounded-full hover:bg-white/15"><Download className="size-5" /></a>
          <button type="button" onClick={onClose} aria-label="Close viewer" className="grid size-10 place-items-center rounded-full hover:bg-white/15"><X className="size-5" /></button>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {pdf
          ? <iframe key={item.id} src={src} title={title} className="h-[78vh] w-full rounded-lg bg-white" />
          : <img src={src} alt={item.caption || `Photo ${index + 1}`} className="max-h-[78vh] max-w-full rounded-lg object-contain" />}
        {media.length > 1 && <>
          <button type="button" onClick={() => onIndex((index - 1 + media.length) % media.length)} aria-label="Previous" className="absolute left-1 grid size-11 place-items-center rounded-full bg-black/45 text-white hover:bg-black/70"><ChevronLeft className="size-6" /></button>
          <button type="button" onClick={() => onIndex((index + 1) % media.length)} aria-label="Next" className="absolute right-1 grid size-11 place-items-center rounded-full bg-black/45 text-white hover:bg-black/70"><ChevronRight className="size-6" /></button>
        </>}
      </div>
      <div className="mt-3 flex flex-col items-center gap-2"><TagList tags={item.tags} className="justify-center" /><p className="text-xs text-white/70">{index + 1} of {media.length}</p></div>
    </div>
  </div>;
}
