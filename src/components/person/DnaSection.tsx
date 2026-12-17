import { useEffect, useMemo, useRef, useState } from 'react';
import { Dna, ExternalLink, GitCompare, Lock, Trash2, Upload } from 'lucide-react';
import type { DnaProfileDTO, DnaVendor, PersonDetail, TreeGraph } from '@shared/types';
import { api } from '../../lib/api';
import { Button, Spinner } from '../ui';
import DnaReportModal, { type DnaTab } from '../DnaReportModal';

const VENDOR_LABELS: Record<DnaVendor, string> = {
  ancestry: 'AncestryDNA',
  '23andme': '23andMe',
  myheritage: 'MyHeritage',
  ftdna: 'FamilyTreeDNA',
  unknown: 'Raw DNA',
};

export function DnaSection({ person, graph }: { person: PersonDetail; graph: TreeGraph | null }) {
  const [profile, setProfile] = useState<DnaProfileDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [modalTab, setModalTab] = useState<DnaTab | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setProfile(null);
    setModalTab(null);
    api.personDna(person.id)
      .then((res) => { if (!cancelled) setProfile(res); })
      .catch((e: unknown) => { if (!cancelled) setError((e as Error).message || 'Could not load DNA profile.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [person.id]);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const saved = await api.uploadPersonDna(person.id, file);
      setProfile(saved);
    } catch (e) {
      setError((e as Error).message || 'Could not analyze this DNA file.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleDelete = async () => {
    if (!profile || deleting) return;
    if (!window.confirm('Permanently delete this raw DNA file and analysis results from the server?')) return;
    setDeleting(true);
    setError('');
    try {
      await api.deletePersonDna(person.id);
      setProfile(null);
    } catch (e) {
      setError((e as Error).message || 'Could not delete DNA profile.');
    } finally {
      setDeleting(false);
    }
  };

  const highlights = useMemo(() => {
    if (!profile) return [];
    const out: Array<{ tag: string; label: string; value: string; tone?: 'accent' | 'danger' }> = [];
    if (person.sex === 'U' && (profile.inferredSex === 'M' || profile.inferredSex === 'F')) {
      out.push({ tag: 'New', label: 'Genetic sex', value: profile.inferredSex === 'M' ? 'Male (XY)' : 'Female (XX)', tone: 'accent' });
    } else if ((person.sex === 'M' || person.sex === 'F') && (profile.inferredSex === 'M' || profile.inferredSex === 'F') && person.sex !== profile.inferredSex) {
      out.push({ tag: 'Mismatch', label: 'Genetic sex', value: profile.inferredSex === 'M' ? 'DNA: Male (XY)' : 'DNA: Female (XX)', tone: 'danger' });
    }
    const eye = profile.report.markers.find((m) => m.rsid === 'rs12913832' && m.status === 'called');
    if (eye) out.push({ tag: 'DNA', label: 'Eye color', value: `${eye.genotype} — ${eye.interpretation}` });
    for (const c of profile.report.combos) {
      if (c.category === 'trait') out.push({ tag: 'DNA', label: c.title, value: c.reading.replace(/\s*\([^)]*\)$/, '') });
    }
    return out.slice(0, 4);
  }, [profile, person.sex]);

  const notableHealthCount = useMemo(() => {
    if (!profile) return 0;
    return profile.report.markers.filter(
      (m) => (m.category === 'health' || m.category === 'carrier' || m.category === 'pgx') && m.status === 'called' && (m.effectCount ?? 0) > 0,
    ).length;
  }, [profile]);

  const personName = [person.given, person.surname].filter(Boolean).join(' ') || 'Unnamed person';

  return (
    <section aria-labelledby="person-dna-heading" className="border-b border-line py-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 id="person-dna-heading" className="flex items-center gap-2 font-serif text-lg font-semibold">
          <Dna className="size-4 text-accent" aria-hidden="true" />
          DNA
        </h3>
        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2/60 px-2 py-0.5 text-[11px] text-ink-3" title="Never exposed on public share links">
          <Lock className="size-2.5" aria-hidden="true" />
          Admin only
        </span>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".txt,.csv,.tsv,.gz"
        className="hidden"
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />

      {error && (
        <p role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-2 text-xs text-ink-3">
          <Spinner className="size-4" />
          Checking DNA kit…
        </div>
      ) : !profile ? (
        <div className="rounded-xl border border-dashed border-line bg-surface-2/35 p-3.5">
          <p className="text-xs leading-5 text-ink-2">
            Analyze raw DNA locally on your server (AncestryDNA, 23andMe, MyHeritage, or FTDNA). Raw files stay private
            and are never included in shared links.
          </p>
          <Button
            type="button"
            variant="secondary"
            className="mt-3 px-3 py-1.5 text-xs"
            busy={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="size-3.5" aria-hidden="true" />
            {uploading ? 'Analyzing DNA…' : 'Upload raw DNA file'}
          </Button>
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-line bg-surface-2/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-ink">{VENDOR_LABELS[profile.vendor]}</div>
              <div className="text-xs text-ink-3 tabular-nums">
                {profile.calledSnps.toLocaleString()} SNPs ({(profile.report.qc.callRate * 100).toFixed(1)}%) ·{' '}
                {profile.inferredSex === 'M' ? 'XY' : profile.inferredSex === 'F' ? 'XX' : 'Sex ambiguous'} ·{' '}
                ROH {profile.report.roh.totalMb.toFixed(1)} Mb
              </div>
            </div>
            {profile.report.qc.flags.length > 0 && (
              <span className="rounded-md bg-danger/15 px-2 py-0.5 text-[11px] font-medium text-danger">
                {profile.report.qc.flags.length} QC flag{profile.report.qc.flags.length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {highlights.length > 0 && (
            <div className="space-y-1.5 border-t border-line/70 pt-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                  New from DNA
                </span>
                {notableHealthCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setModalTab('health')}
                    className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-accent border border-accent/30 hover:bg-accent/10 cursor-pointer"
                  >
                    {notableHealthCount} health/PGx variant{notableHealthCount === 1 ? '' : 's'}
                  </button>
                )}
              </div>
              <dl className="space-y-1">
                {highlights.map((h) => (
                  <div key={h.label} className="flex items-baseline justify-between gap-2">
                    <dt className="flex shrink-0 items-center gap-1.5 text-ink-3">
                      {h.tone && (
                        <span className={`rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${h.tone === 'danger' ? 'bg-danger/15 text-danger' : 'bg-accent/15 text-accent'}`}>
                          {h.tag}
                        </span>
                      )}
                      {h.label}
                    </dt>
                    <dd className="truncate text-right text-ink">{h.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" variant="primary" className="px-2.5 py-1.5 text-xs" onClick={() => setModalTab('overview')}>
              <ExternalLink className="size-3.5" aria-hidden="true" />
              Open DNA report
            </Button>
            <Button type="button" variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => setModalTab('compare')}>
              <GitCompare className="size-3.5" aria-hidden="true" />
              Compare
            </Button>
            <Button type="button" variant="ghost" className="px-2 py-1.5 text-xs" busy={uploading} onClick={() => fileRef.current?.click()}>
              Replace
            </Button>
            <Button type="button" variant="ghost" className="px-2 py-1.5 text-xs text-danger hover:bg-danger/10" busy={deleting} onClick={() => void handleDelete()}>
              <Trash2 className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}

      {profile && modalTab && (
        <DnaReportModal
          profile={profile}
          personName={personName}
          recordedSex={person.sex}
          graph={graph}
          initialTab={modalTab}
          onClose={() => setModalTab(null)}
        />
      )}
    </section>
  );
}
