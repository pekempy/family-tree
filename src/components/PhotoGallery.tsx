import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type RefObject } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, ImagePlus, MoreHorizontal, Pencil, Star, Trash2, X } from 'lucide-react';
import type { MediaDTO, PersonDetail } from '@shared/types';
import { api, mediaUrl } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Button, Field, TextInput } from './ui';

const MAX_FILE_BYTES = 25 * 1024 * 1024;

export default function PhotoGallery({ person, readOnly, onChange }: { person: PersonDetail; readOnly: boolean; onChange: () => Promise<void> | void }) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [uploading, setUploading] = useState<{ index: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const media = [...person.media].sort((a, b) => a.sortOrder - b.sortOrder);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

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
      if (event.key === 'ArrowLeft') { event.preventDefault(); setLightboxIndex((index) => index === null ? null : (index - 1 + media.length) % media.length); }
      if (event.key === 'ArrowRight') { event.preventDefault(); setLightboxIndex((index) => index === null ? null : (index + 1) % media.length); }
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
  }, [lightboxIndex, media.length]);

  const uploadFiles = async (files: File[]) => {
    if (readOnly || !files.length || uploading) return;
    setError('');
    const valid: File[] = [];
    const invalid: string[] = [];
    files.forEach((file) => {
      if (!file.type.startsWith('image/')) invalid.push(`${file.name}: not an image`);
      else if (file.size > MAX_FILE_BYTES) invalid.push(`${file.name}: larger than 25 MB`);
      else valid.push(file);
    });
    if (invalid.length) setError(invalid.join('. '));
    if (!valid.length) return;
    let completed = 0;
    try {
      for (let index = 0; index < valid.length; index += 1) {
        setUploading({ index: index + 1, total: valid.length });
        await api.uploadMedia(person.id, [valid[index]!]);
        completed += 1;
      }
    } catch (e) {
      setError(`${(e as Error).message || 'Upload failed.'}${completed ? ` ${completed} of ${valid.length} photos were added.` : ''}`);
      if (completed) {
        try { await onChange(); } catch (refreshError) { setError(`${(e as Error).message || 'Upload failed.'} Refresh failed: ${(refreshError as Error).message}`); }
      }
      setUploading(null);
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    setUploading(null);
    if (fileInput.current) fileInput.current.value = '';
    try { await onChange(); } catch (e) { setError(`Photos were uploaded, but details could not be refreshed: ${(e as Error).message}`); }
  };

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => { void uploadFiles(Array.from(event.target.files ?? [])); };
  const handleDrop = (event: DragEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(false); void uploadFiles(Array.from(event.dataTransfer.files)); };

  return (
    <div>
      {error && <p role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {media.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {media.map((item, index) => <PhotoTile key={item.id} media={item} index={index} onOpen={() => openLightbox(index)} readOnly={readOnly} onError={setError} onChange={onChange} />)}
      </div> : !readOnly ? <button type="button" onClick={() => fileInput.current?.click()} className="flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface-2/45 px-4 py-6 text-center hover:border-accent/60 hover:bg-surface-2 focus-visible:outline-offset-2"><ImagePlus className="size-6 text-ink-3" /><span className="text-sm font-medium text-ink-2">Add a first photo</span><span className="text-xs text-ink-3">Choose an image up to 25 MB</span></button> : <p className="rounded-xl bg-surface-2/45 px-4 py-6 text-center text-sm text-ink-3">No photos have been shared.</p>}

      {!readOnly && <div onDragEnter={(e) => { e.preventDefault(); setDragging(true); }} onDragOver={(e) => e.preventDefault()} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={handleDrop} className={`mt-3 rounded-xl border border-dashed px-3 py-3 text-center transition-colors ${dragging ? 'border-accent bg-surface-2' : 'border-line'}`}>
        <input ref={fileInput} className="sr-only" type="file" accept="image/*" multiple onChange={handleFiles} aria-label="Choose photos to upload" />
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-ink-3"><span>{uploading ? `Uploading photo ${uploading.index} of ${uploading.total}…` : 'Drop photos here or'}</span><Button type="button" className="px-2.5 py-1.5 text-xs" disabled={!!uploading} onClick={() => fileInput.current?.click()}>{uploading && <span className="sr-only">Upload in progress</span>}<ImagePlus className="size-3.5" />Choose files</Button></div>
        {uploading && <div role="progressbar" aria-label="Photo upload progress" aria-valuemin={0} aria-valuemax={uploading.total} aria-valuenow={uploading.index} className="mx-auto mt-3 h-1 max-w-xs overflow-hidden rounded-full bg-line"><div className="h-full bg-accent transition-[width]" style={{ width: `${(uploading.index / uploading.total) * 100}%` }} /></div>}
      </div>}

      {lightboxIndex !== null && media[lightboxIndex] && <Lightbox media={media} index={lightboxIndex} dialogRef={lightboxRef} onClose={closeLightbox} onIndex={setLightboxIndex} />}
    </div>
  );
}

function PhotoTile({ media, index, onOpen, readOnly, onChange, onError }: { media: MediaDTO; index: number; onOpen: () => void; readOnly: boolean; onChange: () => Promise<void> | void; onError: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState(media.caption ?? '');
  const [date, setDate] = useState(media.date ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); onError('');
    try { await api.updateMedia(media.id, { caption: caption.trim() || null, date: date.trim() || null }); await onChange(); setEditing(false); }
    catch (e) { onError((e as Error).message || 'Could not update this photo.'); }
    finally { setBusy(false); }
  };
  const setPrimary = async () => {
    setBusy(true); onError('');
    try { await api.updateMedia(media.id, { isPrimary: true }); await onChange(); }
    catch (e) { onError((e as Error).message || 'Could not set the profile photo.'); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm('Delete this photo? This cannot be undone.')) return;
    setBusy(true); onError('');
    try { await api.deleteMedia(media.id); await onChange(); }
    catch (e) { onError((e as Error).message || 'Could not delete this photo.'); }
    finally { setBusy(false); }
  };
  return     <article className="group relative overflow-visible rounded-xl border border-line bg-surface-2">
      <button type="button" onClick={onOpen} className="block aspect-square w-full overflow-hidden rounded-t-xl focus-visible:outline-offset-[-3px]" aria-label={`Open photo ${media.caption || index + 1}`}><img src={mediaUrl(media.id, 'thumb')} alt={media.caption || `Photo ${index + 1}`} loading="lazy" className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.02]" /></button>
    {media.isPrimary && <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-surface/90 px-2 py-1 text-[10px] font-medium text-ink shadow-sm"><Star className="size-3 fill-current text-accent" />Profile</span>}
    {!readOnly && <details className="absolute right-2 top-2">
      <summary className="grid size-8 cursor-pointer list-none place-items-center rounded-full bg-surface/90 text-ink shadow-sm hover:bg-surface" aria-label={`Photo actions for ${media.caption || `photo ${index + 1}`}`}><MoreHorizontal className="size-4" /></summary>
      <div className="absolute right-0 top-9 z-10 w-48 rounded-xl border border-line bg-surface p-2 shadow-card">
        <Button type="button" variant="ghost" className="w-full justify-start px-2.5 py-2 text-xs" disabled={busy || media.isPrimary} onClick={() => void setPrimary()}><Star className="size-3.5" />Set as profile photo</Button>
        <Button type="button" variant="ghost" className="w-full justify-start px-2.5 py-2 text-xs" disabled={busy} onClick={() => setEditing((v) => !v)}><Pencil className="size-3.5" />Edit caption & date</Button>
        <Button type="button" variant="ghost" className="w-full justify-start px-2.5 py-2 text-xs text-danger hover:text-danger" disabled={busy} onClick={() => void remove()}><Trash2 className="size-3.5" />Delete photo</Button>
      </div>
    </details>}
    {(media.caption || media.date) && <div className="px-2.5 py-2"><p className="truncate text-xs font-medium text-ink">{media.caption || 'Untitled photo'}</p>{media.date && <p className="mt-0.5 text-[11px] text-ink-3">{fmtDate(media.date)}</p>}</div>}
    {editing && !readOnly && <div className="space-y-2 border-t border-line bg-surface p-2.5"><Field label="Caption"><TextInput value={caption} onChange={(e) => setCaption(e.target.value)} /></Field><Field label="Date"><TextInput value={date} onChange={(e) => setDate(e.target.value)} /></Field><div className="flex justify-end gap-1.5"><Button type="button" className="px-2 py-1 text-xs" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button type="button" className="px-2 py-1 text-xs" variant="primary" busy={busy} onClick={() => void save()}><Check className="size-3.5" />Save</Button></div></div>}
  </article>;
}

function Lightbox({ media, index, dialogRef, onClose, onIndex }: { media: MediaDTO[]; index: number; dialogRef: RefObject<HTMLDivElement | null>; onClose: () => void; onIndex: (index: number) => void }) {
  const item = media[index]!;
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-3 sm:p-8" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Photo viewer" className="relative flex max-h-full w-full max-w-5xl flex-col outline-none">
      <div className="mb-3 flex items-center justify-between text-white"><p className="truncate pr-3 text-sm">{item.caption || `Photo ${index + 1} of ${media.length}`}{item.date ? ` · ${fmtDate(item.date)}` : ''}</p><div className="flex items-center gap-1"><a href={mediaUrl(item.id, 'full')} download aria-label="Download photo" className="grid size-10 place-items-center rounded-lg hover:bg-white/10 focus-visible:outline-white"><Download className="size-4" /></a><button type="button" onClick={onClose} aria-label="Close photo viewer" className="grid size-10 place-items-center rounded-lg hover:bg-white/10 focus-visible:outline-white"><X className="size-5" /></button></div></div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <img src={mediaUrl(item.id, 'full')} alt={item.caption || `Photo ${index + 1}`} className="max-h-[78vh] max-w-full rounded-lg object-contain" />
        {media.length > 1 && <><button type="button" onClick={() => onIndex((index - 1 + media.length) % media.length)} aria-label="Previous photo" className="absolute left-1 grid size-11 place-items-center rounded-full bg-black/45 text-white hover:bg-black/70 sm:left-3"><ChevronLeft className="size-6" /></button><button type="button" onClick={() => onIndex((index + 1) % media.length)} aria-label="Next photo" className="absolute right-1 grid size-11 place-items-center rounded-full bg-black/45 text-white hover:bg-black/70 sm:right-3"><ChevronRight className="size-6" /></button></>}
      </div>
      <p className="mt-3 text-center text-xs text-white/70">{index + 1} of {media.length}</p>
    </div>
  </div>;
}
