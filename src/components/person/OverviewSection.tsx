import { CalendarDays, MapPin, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PersonDetail, PersonInput } from '@shared/types';
import { fmtDate } from '../../lib/format';
import { Button, Field, TextArea, TextInput } from '../ui';

export type PersonDraft = {
  given: string;
  surname: string;
  prefix: string;
  suffix: string;
  nickname: string;
  sex: PersonDetail['sex'];
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  deceased: boolean;
  burialDate: string;
  burialPlace: string;
  notes: string;
};

export const toPersonDraft = (person: PersonDetail): PersonDraft => ({
  given: person.given,
  surname: person.surname,
  prefix: person.prefix ?? '',
  suffix: person.suffix ?? '',
  nickname: person.nickname ?? '',
  sex: person.sex,
  birthDate: person.birthDate ?? '',
  birthPlace: person.birthPlace ?? '',
  deathDate: person.deathDate ?? '',
  deathPlace: person.deathPlace ?? '',
  deceased: person.deceased,
  burialDate: person.burialDate ?? '',
  burialPlace: person.burialPlace ?? '',
  notes: person.notes ?? '',
});

export const toPersonInput = (draft: PersonDraft): PersonInput => ({
  given: draft.given.trim(),
  surname: draft.surname.trim(),
  prefix: draft.prefix.trim() || null,
  suffix: draft.suffix.trim() || null,
  nickname: draft.nickname.trim() || null,
  sex: draft.sex,
  birthDate: draft.birthDate.trim() || null,
  birthPlace: draft.birthPlace.trim() || null,
  deathDate: draft.deathDate.trim() || null,
  deathPlace: draft.deathPlace.trim() || null,
  deceased: draft.deceased,
  burialDate: draft.burialDate.trim() || null,
  burialPlace: draft.burialPlace.trim() || null,
  notes: draft.notes.trim() || null,
});

function Fact({ icon, label, date, place }: { icon: ReactNode; label: string; date?: string; place?: string }) {
  if (!date && !place) return null;
  return (
    <div className="flex gap-3 py-2.5">
      <span className="mt-0.5 text-ink-3">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-ink-3">{label}</p>
        {date && <p className="mt-0.5 text-sm text-ink">{fmtDate(date)}</p>}
        {place && <p className="mt-0.5 flex items-start gap-1.5 text-sm text-ink-2"><MapPin className="mt-0.5 size-3.5 shrink-0" />{place}</p>}
      </div>
    </div>
  );
}

export function OverviewSection({ person, editing, readOnly, draft, onDraftChange, onEdit, onSave, onCancel, busy, dirty }: {
  person: PersonDetail;
  readOnly: boolean;
  editing: boolean;
  draft: PersonDraft;
  onDraftChange: (draft: PersonDraft) => void;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  busy: boolean;
  dirty: boolean;
}) {
  const set = <K extends keyof PersonDraft>(key: K, value: PersonDraft[K]) => onDraftChange({ ...draft, [key]: value });
  return (
    <section aria-labelledby="person-overview-heading" className="border-b border-line pb-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 id="person-overview-heading" className="font-serif text-lg font-semibold">Overview</h3>
        {!readOnly && !editing && <Button type="button" className="px-2.5 py-1.5" variant="ghost" onClick={onEdit} aria-label="Edit overview"><Pencil className="size-3.5" />Edit</Button>}
      </div>
      {editing ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Given name"><TextInput value={draft.given} onChange={(e) => set('given', e.target.value)} autoComplete="given-name" /></Field>
            <Field label="Surname"><TextInput value={draft.surname} onChange={(e) => set('surname', e.target.value)} autoComplete="family-name" /></Field>
            <Field label="Prefix"><TextInput value={draft.prefix} onChange={(e) => set('prefix', e.target.value)} /></Field>
            <Field label="Suffix"><TextInput value={draft.suffix} onChange={(e) => set('suffix', e.target.value)} /></Field>
            <Field label="Nickname"><TextInput value={draft.nickname} onChange={(e) => set('nickname', e.target.value)} /></Field>
            <Field label="Sex"><select className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm" value={draft.sex} onChange={(e) => set('sex', e.target.value as PersonDetail['sex'])}><option value="U">Unknown</option><option value="F">Female</option><option value="M">Male</option></select></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Birth date"><TextInput value={draft.birthDate} onChange={(e) => set('birthDate', e.target.value)} placeholder="e.g. 25 Aug 1992" /></Field>
            <Field label="Birth place"><TextInput value={draft.birthPlace} onChange={(e) => set('birthPlace', e.target.value)} /></Field>
            <Field label="Death date"><TextInput value={draft.deathDate} onChange={(e) => set('deathDate', e.target.value)} placeholder="e.g. 1920" /></Field>
            <Field label="Death place"><TextInput value={draft.deathPlace} onChange={(e) => set('deathPlace', e.target.value)} /></Field>
            <Field label="Burial date"><TextInput value={draft.burialDate} onChange={(e) => set('burialDate', e.target.value)} /></Field>
            <Field label="Burial place"><TextInput value={draft.burialPlace} onChange={(e) => set('burialPlace', e.target.value)} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={draft.deceased} onChange={(e) => set('deceased', e.target.checked)} />Mark as deceased</label>
          <Field label="Notes / biography"><TextArea value={draft.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" onClick={onCancel}>Cancel</Button>
            <Button type="button" variant="primary" busy={busy} disabled={!dirty || !draft.given.trim()} onClick={onSave}>Save changes</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-4">
            <Fact icon={<CalendarDays className="size-4" />} label="Born" date={person.birthDate} place={person.birthPlace} />
            <Fact icon={<CalendarDays className="size-4" />} label="Died" date={person.deathDate} place={person.deathPlace} />
            <Fact icon={<MapPin className="size-4" />} label="Buried" date={person.burialDate} place={person.burialPlace} />
          </div>
          {person.deceased && <p className="mt-2 inline-flex rounded-full bg-surface-2 px-2.5 py-1 text-xs text-ink-2">Recorded as deceased</p>}
          {person.notes && <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-ink-2">{person.notes}</p>}
          {!person.birthDate && !person.birthPlace && !person.deathDate && !person.deathPlace && !person.burialDate && !person.burialPlace && !person.notes && !person.deceased && <p className="text-sm text-ink-3">No life details have been recorded.</p>}
        </>
      )}
    </section>
  );
}
