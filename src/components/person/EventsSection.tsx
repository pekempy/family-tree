import { useState } from 'react';
import { CalendarDays, MapPin, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { EventDTO, EventInput, PersonDetail } from '@shared/types';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { Button, Field, Select, TextArea, TextInput } from '../ui';

const EVENT_TYPES = [
  ['BIRT', 'Birth'], ['DEAT', 'Death'], ['BURI', 'Burial'], ['MARR', 'Marriage'],
  ['RESI', 'Residence'], ['CENS', 'Census'], ['OCCU', 'Occupation'], ['BAPM', 'Baptism'], ['CHR', 'Christening'],
  ['EMIG', 'Emigration'], ['IMMI', 'Immigration'], ['NATU', 'Naturalization'], ['EDUC', 'Education'],
  ['RELI', 'Religion'], ['_MILT', 'Military service'], ['EVEN', 'Other event'], ['WILL', 'Will'], ['PROB', 'Probate'],
] as const;

type EventDraft = { type: string; subtype: string; value: string; date: string; place: string; note: string };
const toDraft = (event?: EventDTO): EventDraft => ({
  type: event?.type ?? 'RESI', subtype: event?.subtype ?? '', value: event?.value ?? '',
  date: event?.date ?? '', place: event?.place ?? '', note: event?.note ?? '',
});
const toInput = (draft: EventDraft): EventInput => ({
  type: draft.type, subtype: draft.subtype || null, value: draft.value || null,
  date: draft.date || null, place: draft.place || null, note: draft.note || null,
});

export function EventsSection({ person, readOnly, onChange }: { person: PersonDetail; readOnly: boolean; onChange: () => Promise<void> | void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<EventDraft>(() => toDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const startNew = () => { setError(''); setDraft(toDraft()); setEditing('new'); };
  const startEdit = (event: EventDTO) => { setError(''); setDraft(toDraft(event)); setEditing(event.id); };
  const save = async () => {
    setBusy(true); setError('');
    try {
      if (editing === 'new') await api.addEvent(person.id, toInput(draft));
      else if (editing) await api.updateEvent(editing, toInput(draft));
      await onChange();
      setEditing(null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async (event: EventDTO) => {
    if (!window.confirm(`Delete the ${event.label.toLocaleLowerCase()} event?`)) return;
    setBusy(true); setError('');
    try {
      await api.deleteEvent(event.id);
      await onChange();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="person-events-heading" className="border-b border-line py-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 id="person-events-heading" className="font-serif text-lg font-semibold">Events</h3>
        {!readOnly && <Button type="button" variant="ghost" className="px-2.5 py-1.5" onClick={startNew}><Plus className="size-4" />Add event</Button>}
      </div>
      {error && <p role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {person.events.length === 0 && editing !== 'new' && <p className="text-sm text-ink-3">No other events recorded.</p>}
      <ul className="space-y-2">
        {person.events.map((event) => (
          <li key={event.id} className="rounded-xl bg-surface-2/60 px-3.5 py-3">
            {editing === event.id ? <EventFields draft={draft} setDraft={setDraft} busy={busy} onSave={save} onCancel={() => setEditing(null)} /> : (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{event.label}{event.subtype ? ` · ${event.subtype}` : ''}</p>
                  {event.value && <p className="mt-1 whitespace-pre-wrap text-sm text-ink-2">{event.value}</p>}
                  {(event.date || event.place) && <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">{event.date && <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" />{fmtDate(event.date)}</span>}{event.place && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{event.place}</span>}</p>}
                  {event.note && <p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-ink-2">{event.note}</p>}
                </div>
                {!readOnly && <div className="flex shrink-0 gap-1"><Button type="button" variant="ghost" className="size-8 p-0!" aria-label={`Edit ${event.label}`} onClick={() => startEdit(event)}><Pencil className="size-3.5" /></Button><Button type="button" variant="ghost" className="size-8 p-0! text-danger hover:text-danger" aria-label={`Delete ${event.label}`} disabled={busy} onClick={() => void remove(event)}><Trash2 className="size-3.5" /></Button></div>}
              </div>
            )}
          </li>
        ))}
        {editing === 'new' && <li className="rounded-xl border border-accent/30 bg-surface-2/60 px-3.5 py-3"><EventFields draft={draft} setDraft={setDraft} busy={busy} onSave={save} onCancel={() => setEditing(null)} /></li>}
      </ul>
    </section>
  );
}

function EventFields({ draft, setDraft, busy, onSave, onCancel }: { draft: EventDraft; setDraft: (draft: EventDraft) => void; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => setDraft({ ...draft, [key]: value });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Event"><Select value={draft.type} onChange={(e) => set('type', e.target.value)}>{!EVENT_TYPES.some(([tag]) => tag === draft.type) && <option value={draft.type}>{draft.type}</option>}{EVENT_TYPES.map(([tag, label]) => <option key={tag} value={tag}>{label}</option>)}</Select></Field>
        <Field label="Subtype"><TextInput value={draft.subtype} onChange={(e) => set('subtype', e.target.value)} /></Field>
        <Field label="Date"><TextInput value={draft.date} onChange={(e) => set('date', e.target.value)} /></Field>
        <Field label="Place"><TextInput value={draft.place} onChange={(e) => set('place', e.target.value)} /></Field>
      </div>
      <Field label="Details"><TextInput value={draft.value} onChange={(e) => set('value', e.target.value)} /></Field>
      <Field label="Notes"><TextArea value={draft.note} onChange={(e) => set('note', e.target.value)} /></Field>
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onCancel}><X className="size-3.5" />Cancel</Button><Button type="button" variant="primary" busy={busy} onClick={onSave}>Save event</Button></div>
    </div>
  );
}
