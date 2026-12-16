import { useState, type KeyboardEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { DOCUMENT_TAGS, MAX_TAGS, MAX_TAG_LENGTH, PHOTO_TAGS, normalizeTags } from '@shared/media';
import { cx } from './ui';

const chip = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition';

/** Pick from the suggested tags or type your own. Selected tags show first and can be removed. */
export function TagEditor({ value, onChange, label = 'Tags', disabled }: { value: string[]; onChange: (tags: string[]) => void; label?: string; disabled?: boolean }) {
  const [text, setText] = useState('');
  const has = (tag: string) => value.some((t) => t.toLowerCase() === tag.toLowerCase());
  const toggle = (tag: string) => onChange(has(tag) ? value.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : normalizeTags([...value, tag]));
  const commit = () => {
    const pieces = text.split(',');
    if (pieces.some((p) => p.trim())) onChange(normalizeTags([...value, ...pieces]));
    setText('');
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); commit(); }
    else if (event.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
  };
  const full = value.length >= MAX_TAGS;

  return (
    <div role="group" aria-label={label} className="space-y-2.5">
      <p className="text-xs font-medium text-ink-2">{label}</p>
      {value.length > 0 && <ul className="flex flex-wrap gap-1.5">
        {value.map((tag) => <li key={tag}>
          <span className={cx(chip, 'border-accent/40 bg-accent/10 text-ink')}>
            {tag}
            <button type="button" disabled={disabled} onClick={() => toggle(tag)} aria-label={`Remove tag ${tag}`} className="-mr-1 grid size-4 place-items-center rounded-full hover:bg-ink/10"><X className="size-3" /></button>
          </span>
        </li>)}
      </ul>}
      <div className="flex gap-1.5">
        <input
          value={text} disabled={disabled || full} maxLength={MAX_TAG_LENGTH} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onBlur={commit}
          placeholder={full ? `Up to ${MAX_TAGS} tags` : 'Add your own tag, then press Enter'} aria-label={`${label}: add a tag`}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
        />
        <button type="button" disabled={disabled || full || !text.trim()} onClick={commit} aria-label="Add tag" className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2 hover:border-ink-3 disabled:opacity-40"><Plus className="size-4" /></button>
      </div>
      <Suggestions title="Documents" tags={DOCUMENT_TAGS} has={has} toggle={toggle} disabled={disabled || full} />
      <Suggestions title="Photos" tags={PHOTO_TAGS} has={has} toggle={toggle} disabled={disabled || full} />
    </div>
  );
}

function Suggestions({ title, tags, has, toggle, disabled }: { title: string; tags: readonly string[]; has: (tag: string) => boolean; toggle: (tag: string) => void; disabled?: boolean }) {
  const open = tags.filter((tag) => !has(tag));
  if (!open.length) return null;
  return <div>
    <p className="mb-1 text-[11px] font-medium text-ink-3">{title}</p>
    <div className="flex flex-wrap gap-1.5">
      {open.map((tag) => <button key={tag} type="button" disabled={disabled} onClick={() => toggle(tag)} className={cx(chip, 'border-line bg-surface-2/60 text-ink-2 hover:border-ink-3 hover:text-ink disabled:opacity-40')}><Plus className="size-3" />{tag}</button>)}
    </div>
  </div>;
}

/** Read-only tag chips. */
export function TagList({ tags, max, className }: { tags: string[]; max?: number; className?: string }) {
  if (!tags.length) return null;
  const shown = max ? tags.slice(0, max) : tags;
  const rest = tags.length - shown.length;
  return <ul className={cx('flex flex-wrap gap-1', className)} aria-label="Tags">
    {shown.map((tag) => <li key={tag} className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-ink-2">{tag}</li>)}
    {rest > 0 && <li className="rounded-full bg-surface px-2 py-0.5 text-[10px] text-ink-3" title={tags.slice(max).join(', ')}>+{rest}</li>}
  </ul>;
}
