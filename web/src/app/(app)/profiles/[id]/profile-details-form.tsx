'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, FieldError } from '@/components/alert';
import { patchJson } from '@/lib/client/api';

type ProfileFields = {
  id: string;
  name: string;
  title: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  suburb: string | null;
  postcode: string | null;
  workRights: string | null;
  noticePeriod: string | null;
  expectedSalary: string | null;
  currentRole: string | null;
  skills: string | null;
  aiNotes: string | null;
  writingSample: string | null;
};

const TEXT_FIELDS = [
  'name',
  'title',
  'firstName',
  'lastName',
  'phone',
  'suburb',
  'postcode',
  'workRights',
  'noticePeriod',
  'expectedSalary',
  'currentRole',
  'skills',
  'aiNotes',
  'writingSample',
] as const;

export function ProfileDetailsForm({ profile }: { profile: ProfileFields }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    setFields({});

    const form = new FormData(e.currentTarget);
    const body: Record<string, string> = {};
    for (const key of TEXT_FIELDS) body[key] = String(form.get(key) ?? '');

    const res = await patchJson(`/api/profiles/${profile.id}`, body);

    if (!res.ok) {
      setError(res.error);
      setFields(res.fields ?? {});
      setBusy(false);
      return;
    }

    setSaved(true);
    setBusy(false);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="card space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Profile details
        </h2>
        {saved && <span className="text-xs text-accent-400">Saved</span>}
      </div>

      {error && <Alert>{error}</Alert>}

      <div className="grid gap-4 sm:grid-cols-2">
        <Text name="name" label="Profile name" defaultValue={profile.name} required error={fields.name} />
        <Text name="title" label="Role title" defaultValue={profile.title} placeholder="Disability Support Worker" error={fields.title} />
        <Text name="firstName" label="First name" defaultValue={profile.firstName} error={fields.firstName} />
        <Text name="lastName" label="Last name" defaultValue={profile.lastName} error={fields.lastName} />
        <Text name="phone" label="Phone" defaultValue={profile.phone} placeholder="04xx xxx xxx" error={fields.phone} />
        <Text name="suburb" label="Suburb" defaultValue={profile.suburb} error={fields.suburb} />
        <Text name="postcode" label="Postcode" defaultValue={profile.postcode} error={fields.postcode} />
        <Text name="currentRole" label="Current role" defaultValue={profile.currentRole} placeholder="Support Worker at ..." error={fields.currentRole} />
      </div>

      <div>
        <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-slate-500">
          Screening defaults
        </h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <Text name="workRights" label="Work rights" defaultValue={profile.workRights} placeholder="Australian citizen" error={fields.workRights} />
          <Text name="noticePeriod" label="Notice period" defaultValue={profile.noticePeriod} placeholder="2 weeks" error={fields.noticePeriod} />
          <Text name="expectedSalary" label="Expected salary" defaultValue={profile.expectedSalary} placeholder="$75,000" error={fields.expectedSalary} />
        </div>
      </div>

      <Area
        name="skills"
        label="Skills"
        defaultValue={profile.skills}
        placeholder="Manual handling, medication assistance, NDIS documentation…"
        hint="Comma-separated or free text. Used as context when answering questions."
        error={fields.skills}
      />

      <Area
        name="aiNotes"
        label="Notes for answering"
        defaultValue={profile.aiNotes}
        placeholder="Available weekends. Own car and full licence. Prefer night shifts."
        hint="Anything that helps answer screening questions correctly. Facts only — never anything you cannot back up."
        error={fields.aiNotes}
      />

      <Area
        name="writingSample"
        label="Writing sample"
        defaultValue={profile.writingSample}
        placeholder="Paste a paragraph you actually wrote…"
        hint="Used so drafted prose sounds like you rather than like a chatbot."
        error={fields.writingSample}
      />

      <button type="submit" disabled={busy} className="btn-primary">
        {busy ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  );
}

function Text({
  name,
  label,
  defaultValue,
  placeholder,
  required,
  error,
}: {
  name: string;
  label: string;
  defaultValue: string | null;
  placeholder?: string;
  required?: boolean;
  error?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>
        {label}
      </label>
      <input
        id={name}
        name={name}
        defaultValue={defaultValue ?? ''}
        placeholder={placeholder}
        required={required}
        className="field"
      />
      <FieldError message={error} />
    </div>
  );
}

function Area({
  name,
  label,
  defaultValue,
  placeholder,
  hint,
  error,
}: {
  name: string;
  label: string;
  defaultValue: string | null;
  placeholder?: string;
  hint?: string;
  error?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>
        {label}
      </label>
      <textarea
        id={name}
        name={name}
        rows={4}
        defaultValue={defaultValue ?? ''}
        placeholder={placeholder}
        className="field resize-y"
      />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <FieldError message={error} />
    </div>
  );
}
