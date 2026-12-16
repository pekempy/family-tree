import { useCallback, useState } from 'react';
import { UserPlus } from 'lucide-react';
import type { PersonInput, Sex } from '@shared/types';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { Button, Field, Modal, Segmented, TextArea, TextInput } from './ui';

export default function NewPersonModal() {
  const { modal, openModal, treeId, refreshGraph, selectPerson } = useApp();
  const [given, setGiven] = useState('');
  const [surname, setSurname] = useState('');
  const [sex, setSex] = useState<Sex>('U');
  const [birthDate, setBirthDate] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathPlace, setDeathPlace] = useState('');
  const [deceased, setDeceased] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reset = () => { setGiven(''); setSurname(''); setSex('U'); setBirthDate(''); setBirthPlace(''); setDeathDate(''); setDeathPlace(''); setDeceased(false); setNotes(''); setError(''); };
  const close = useCallback(() => { if (busy) return; reset(); openModal(null); }, [busy, openModal]);
  if (modal !== 'newPerson') return null;
  const save = async () => {
    if (!treeId || !given.trim()) { setError(treeId ? 'Enter a given name.' : 'No family tree is selected.'); return; }
    setBusy(true); setError('');
    const input: PersonInput = {
      given: given.trim(), surname: surname.trim(), sex,
      birthDate: birthDate.trim() || null, birthPlace: birthPlace.trim() || null,
      deathDate: deathDate.trim() || null, deathPlace: deathPlace.trim() || null,
      deceased, notes: notes.trim() || null,
    };
    try {
      const created = await api.createPerson(treeId, input);
      await refreshGraph();
      selectPerson(created.id, { focus: true, fly: true });
      reset(); openModal(null);
    } catch (e) { setError((e as Error).message || 'Could not create this person.'); }
    finally { setBusy(false); }
  };

  return <Modal title="Add a person" onClose={close} footer={<><Button type="button" onClick={close} disabled={busy}>Cancel</Button><Button type="button" variant="primary" busy={busy} disabled={!given.trim() || !treeId} onClick={() => void save()}><UserPlus className="size-4" />Create person</Button></>}>
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <div className="grid grid-cols-2 gap-3"><Field label="Given name"><TextInput autoFocus required value={given} onChange={(e) => setGiven(e.target.value)} autoComplete="given-name" /></Field><Field label="Surname"><TextInput value={surname} onChange={(e) => setSurname(e.target.value)} autoComplete="family-name" /></Field></div>
      <Field label="Sex"><Segmented value={sex} onChange={setSex} options={[{ value: 'U', label: 'Unknown' }, { value: 'F', label: 'Female' }, { value: 'M', label: 'Male' }]} /></Field>
      <div className="grid grid-cols-2 gap-3"><Field label="Birth date"><TextInput value={birthDate} onChange={(e) => setBirthDate(e.target.value)} placeholder="e.g. 25 Aug 1992" /></Field><Field label="Birth place"><TextInput value={birthPlace} onChange={(e) => setBirthPlace(e.target.value)} /></Field><Field label="Death date"><TextInput value={deathDate} onChange={(e) => setDeathDate(e.target.value)} placeholder="e.g. 1920" /></Field><Field label="Death place"><TextInput value={deathPlace} onChange={(e) => setDeathPlace(e.target.value)} /></Field></div>
      <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={deceased} onChange={(e) => setDeceased(e.target.checked)} />Mark as deceased</label>
      <Field label="Notes / biography"><TextArea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </div>
  </Modal>;
}
