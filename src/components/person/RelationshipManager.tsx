import { useMemo, useState } from 'react';
import { Heart, Plus, Trash2, UserRound, Users, X } from 'lucide-react';
import type { AddRelativeInput, PersonDetail, PersonInput, PersonRef, TreeGraph } from '@shared/types';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { relationTo, relationshipIndexOf } from '../../tree/relationship';
import { Button, Field, Select, TextInput } from '../ui';

export function RelationshipManager({ person, graph, homeId, readOnly, onChange, selectPerson }: {
  person: PersonDetail;
  graph: TreeGraph;
  homeId: string | null;
  readOnly: boolean;
  onChange: () => Promise<void> | void;
  selectPerson: (id: string, opts?: { fly?: boolean }) => void;
}) {
  const [adding, setAdding] = useState<AddRelativeInput['kind'] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const relIndex = useMemo(() => (homeId ? relationshipIndexOf(graph, homeId) : null), [graph, homeId]);
  const relationLabel = (id: string) => (relIndex ? relationTo(relIndex, id)?.label : undefined);
  const parentFamily = person.parents[0];
  const add = (kind: AddRelativeInput['kind']) => { setError(''); setAdding(kind); };
  const changed = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await action(); await onChange(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const unlinkParent = (familyId: string, slot: 'father' | 'mother') => {
    if (!window.confirm(`Unlink this ${slot} from the family?`)) return;
    void changed(() => api.updateFamily(familyId, slot === 'father' ? { husbandId: null } : { wifeId: null }));
  };
  const unlinkSpouse = (familyId: string, spouse: PersonRef) => {
    const family = graph.families.find((f) => f.id === familyId);
    const field = family?.h === spouse.id ? 'husbandId' : family?.w === spouse.id ? 'wifeId' : null;
    if (!field) { setError('Could not identify this spouse slot. Refresh the tree and try again.'); return; }
    if (!window.confirm(`Unlink ${spouse.name} from this family?`)) return;
    void changed(() => api.updateFamily(familyId, { [field]: null }));
  };
  const unlinkChild = (familyId: string, child: PersonRef) => {
    if (!window.confirm(`Remove ${child.name} from this family?`)) return;
    void changed(() => api.removeFamilyChild(familyId, child.id));
  };

  return (
    <section aria-labelledby="person-family-heading" className="border-b border-line py-5">
      <div className="mb-3 flex items-center gap-2"><Users className="size-4 text-ink-3" /><h3 id="person-family-heading" className="font-serif text-lg font-semibold">Family</h3></div>
      {error && <p role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <div className="space-y-4">
        <section>
          <h4 className="mb-2 text-xs font-medium text-ink-3">Parents</h4>
          {person.parents.length === 0 ? <p className="mb-2 text-sm text-ink-3">No parent family recorded.</p> : person.parents.map((family, index) => (
            <div key={family.familyId} className="mb-2 rounded-xl bg-surface-2/55 p-3">
              {person.parents.length > 1 && <p className="mb-2 text-[11px] text-ink-3">Parent family {index + 1}</p>}
              <div className="grid gap-3">
                <PersonSlot title="Father" person={family.father} relation={family.father ? relationLabel(family.father.id) : undefined} onSelect={selectPerson} onUnlink={!readOnly && family.father ? () => unlinkParent(family.familyId, 'father') : undefined} />
                <PersonSlot title="Mother" person={family.mother} relation={family.mother ? relationLabel(family.mother.id) : undefined} onSelect={selectPerson} onUnlink={!readOnly && family.mother ? () => unlinkParent(family.familyId, 'mother') : undefined} />
              </div>
            </div>
          ))}
          {!readOnly && <div className="mt-2 flex flex-wrap gap-2">{(!parentFamily?.father) && <Button type="button" className="px-2.5 py-1.5" variant="secondary" disabled={busy || adding !== null} onClick={() => add('father')}><Plus className="size-3.5" />Add father</Button>}{(!parentFamily?.mother) && <Button type="button" className="px-2.5 py-1.5" variant="secondary" disabled={busy || adding !== null} onClick={() => add('mother')}><Plus className="size-3.5" />Add mother</Button>}</div>}
        </section>

        {person.families.map((family, index) => (
          <section key={family.familyId} className="rounded-xl border border-line/70 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-xs font-medium text-ink-3">{person.families.length > 1 ? `Family ${index + 1}` : 'Partner & children'}</h4>
              {family.spouse && !readOnly && <Button type="button" variant="ghost" className="h-8 px-2 text-xs text-danger hover:text-danger" disabled={busy} onClick={() => unlinkSpouse(family.familyId, family.spouse!)}><Trash2 className="size-3.5" />Unlink partner</Button>}
            </div>
            {family.spouse ? <PersonRow person={family.spouse} relation={relationLabel(family.spouse.id)} onSelect={selectPerson} /> : <p className="text-sm text-ink-3">No partner linked.</p>}
            {(family.marriageDate || family.marriagePlace) && <p className="mt-2 text-xs text-ink-3">{family.marriageDate && `Married ${fmtDate(family.marriageDate)}`}{family.marriageDate && family.marriagePlace && ' · '}{family.marriagePlace}</p>}
            {(family.divorceDate || family.divorcePlace) && <p className="mt-1 text-xs text-ink-3">{family.divorceDate && `Divorced ${fmtDate(family.divorceDate)}`}{family.divorceDate && family.divorcePlace && ' · '}{family.divorcePlace}</p>}
            {family.notes && <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-ink-2">{family.notes}</p>}
            {family.children.length > 0 && <div className="mt-3 border-t border-line/70 pt-2"><h5 className="mb-1.5 text-[11px] font-medium text-ink-3">Children</h5><ul className="space-y-1">{family.children.map((child) => <li key={child.id} className="flex items-center gap-2"><div className="min-w-0 flex-1"><PersonRow person={child} relation={relationLabel(child.id)} onSelect={selectPerson} /></div>{!readOnly && <Button type="button" variant="ghost" className="size-8 p-0! text-ink-3 hover:text-danger" aria-label={`Unlink ${child.name}`} disabled={busy} onClick={() => unlinkChild(family.familyId, child)}><X className="size-3.5" /></Button>}</li>)}</ul></div>}
            {!readOnly && <Button type="button" variant="ghost" className="mt-2 px-2 py-1 text-xs" disabled={busy || adding !== null} onClick={() => add('child')}><Plus className="size-3.5" />Add child</Button>}
          </section>
        ))}

        {!readOnly && <Button type="button" variant="secondary" className="self-start" disabled={busy || adding !== null} onClick={() => add('spouse')}><Heart className="size-4" />Add spouse</Button>}
        {person.siblings.length > 0 && <section><h4 className="mb-2 text-xs font-medium text-ink-3">Siblings</h4><ul className="space-y-1.5">{person.siblings.map((sibling) => <li key={sibling.id}><PersonRow person={sibling} relation={relationLabel(sibling.id)} onSelect={selectPerson} /></li>)}</ul></section>}
        {adding && <RelativeComposer kind={adding} person={person} graph={graph} busy={busy} onError={setError} onCancel={() => setAdding(null)} onSubmit={(input) => { setAdding(null); void changed(() => api.addRelative(person.id, input)); }} />}
      </div>
    </section>
  );
}

function PersonSlot({ title, person, relation, onSelect, onUnlink }: { title: string; person?: PersonRef; relation?: string; onSelect: (id: string, opts?: { fly?: boolean }) => void; onUnlink?: () => void }) {
  return <div><p className="mb-1 text-[11px] uppercase tracking-wide text-ink-3">{title}</p>{person ? <div className="flex items-center gap-1"><div className="min-w-0 flex-1"><PersonRow person={person} relation={relation} onSelect={onSelect} /></div>{onUnlink && <Button type="button" variant="ghost" className="size-7 p-0 text-ink-3 hover:text-danger" aria-label={`Unlink ${title.toLowerCase()}`} onClick={onUnlink}><X className="size-3.5" /></Button>}</div> : <span className="text-sm text-ink-3">Not recorded</span>}</div>;
}

function PersonRow({ person, relation, onSelect }: { person: PersonRef; relation?: string; onSelect: (id: string, opts?: { fly?: boolean }) => void }) {
  return <button type="button" onClick={() => onSelect(person.id, { fly: true })} className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-surface-2 focus-visible:outline-offset-1 cursor-pointer">
    <span className={`grid size-7 shrink-0 place-items-center rounded-full ${person.sex === 'M' ? 'bg-male/15 text-male' : person.sex === 'F' ? 'bg-female/15 text-female' : 'bg-surface-2 text-ink-2'}`}><UserRound className="size-3.5" aria-hidden="true" /></span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm text-ink">{person.name}</span>
      {relation && <span className="block truncate text-[11px] text-ink-3">{relation}</span>}
    </span>
    {(person.birthYear || person.deathYear) && <span className="shrink-0 text-xs tabular-nums text-ink-3">{person.birthYear ?? '?'}–{person.deathYear ?? ''}</span>}
  </button>;
}

function RelativeComposer({ kind, person, graph, busy, onCancel, onSubmit, onError }: {
  kind: AddRelativeInput['kind']; person: PersonDetail; graph: TreeGraph; busy: boolean;
  onCancel: () => void; onSubmit: (input: AddRelativeInput) => void; onError: (message: string) => void;
}) {
  const [mode, setMode] = useState<'search' | 'create'>('search');
  const [query, setQuery] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [given, setGiven] = useState('');
  const [surname, setSurname] = useState('');
  const [sex, setSex] = useState<PersonDetail['sex']>(kind === 'father' ? 'M' : kind === 'mother' ? 'F' : 'U');
  const [birthDate, setBirthDate] = useState('');
  const words = query.trim().toLocaleLowerCase();
  const results = useMemo(() => words ? graph.people.filter((p) => p.id !== person.id && `${p.n} ${p.b ?? ''}`.toLocaleLowerCase().includes(words)).slice(0, 8) : [], [graph.people, person.id, words]);
  const title = kind === 'father' ? 'Add father' : kind === 'mother' ? 'Add mother' : kind === 'spouse' ? 'Add spouse' : 'Add child';
  const submitExisting = (personId: string) => {
    if (kind === 'child' && person.families.length > 1 && !familyId) { onError('Choose which family this child belongs to.'); return; }
    onSubmit({ kind, personId, ...(kind === 'child' && familyId ? { familyId } : {}) });
  };
  const submitNew = () => {
    if (!given.trim()) { onError('Enter a given name.'); return; }
    if (kind === 'child' && person.families.length > 1 && !familyId) { onError('Choose which family this child belongs to.'); return; }
    const input: PersonInput = { given: given.trim(), surname: surname.trim(), sex, birthDate: birthDate.trim() || null };
    onSubmit({ kind, person: input, ...(kind === 'child' && familyId ? { familyId } : {}) });
  };
  return (
    <div className="rounded-xl border border-line bg-surface-2/55 p-3.5">
      <div className="mb-3 flex items-center justify-between"><h4 className="font-serif font-semibold">{title}</h4><Button type="button" variant="ghost" className="size-8 p-0!" aria-label="Cancel adding relative" onClick={onCancel}><X className="size-4" /></Button></div>
      {kind === 'child' && person.families.length > 1 && <Field label="Family"><Select value={familyId} onChange={(e) => setFamilyId(e.target.value)}><option value="">Choose a family</option>{person.families.map((f, index) => <option key={f.familyId} value={f.familyId}>Family {index + 1}{f.spouse ? ` · ${f.spouse.name}` : ''}</option>)}</Select></Field>}
      {kind === 'child' && person.families.length === 0 && <p className="mb-3 text-xs leading-5 text-ink-3">A new family will be created for this child.</p>}
      <div className="mb-3 flex gap-2" role="group" aria-label="Choose existing or new person"><Button type="button" className="px-2.5 py-1.5" variant={mode === 'search' ? 'primary' : 'ghost'} onClick={() => setMode('search')}>Find existing</Button><Button type="button" className="px-2.5 py-1.5" variant={mode === 'create' ? 'primary' : 'ghost'} onClick={() => setMode('create')}>Create new</Button></div>
      {mode === 'search' ? <div><Field label="Search name or birth year"><TextInput autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or year" /></Field>{words && <ul className="mt-2 max-h-48 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface">{results.map((p) => <li key={p.id}><button type="button" disabled={busy} onClick={() => submitExisting(p.id)} className="flex min-h-10 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-surface-2 disabled:opacity-50"><span className="truncate">{p.n}</span><span className="shrink-0 text-xs text-ink-3">{p.b ?? 'Birth year unknown'}</span></button></li>)}{results.length === 0 && <li className="px-3 py-2 text-sm text-ink-3">No matches found.</li>}</ul>}</div> : <div className="space-y-3"><div className="grid grid-cols-2 gap-3"><Field label="Given name"><TextInput autoFocus value={given} onChange={(e) => setGiven(e.target.value)} /></Field><Field label="Surname"><TextInput value={surname} onChange={(e) => setSurname(e.target.value)} /></Field></div><div className="grid grid-cols-2 gap-3"><Field label="Sex"><Select value={sex} onChange={(e) => setSex(e.target.value as PersonDetail['sex'])}><option value="M">Male</option><option value="F">Female</option><option value="U">Unknown</option></Select></Field><Field label="Birth date"><TextInput value={birthDate} onChange={(e) => setBirthDate(e.target.value)} /></Field></div><Button type="button" variant="primary" busy={busy} onClick={submitNew}>Create and link</Button></div>}
    </div>
  );
}
