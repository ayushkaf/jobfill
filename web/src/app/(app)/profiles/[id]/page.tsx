import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/session';
import { getProfile } from '@/lib/profiles';
import { ProfileDetailsForm } from './profile-details-form';
import { DocumentsPanel } from './documents-panel';
import { ProfileActions } from './profile-actions';

type Props = { params: Promise<{ id: string }> };

export default async function ProfilePage({ params }: Props) {
  const user = await requireUser();
  const { id } = await params;

  const profile = await getProfile(user.id, id);
  if (!profile) notFound();

  const resumes = profile.documents.filter((d) => d.kind === 'resume');
  const coverLetters = profile.documents.filter((d) => d.kind === 'coverLetter');

  return (
    <div className="space-y-8">
      <div>
        <Link href="/dashboard" className="text-sm text-slate-500 hover:text-slate-300">
          ← Profiles
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold text-white">{profile.name}</h1>
            {profile.isActive && (
              <span className="rounded-full bg-accent-600/20 px-2 py-0.5 text-xs font-medium text-accent-400">
                Active
              </span>
            )}
          </div>
          <ProfileActions profileId={profile.id} isActive={profile.isActive} name={profile.name} />
        </div>
      </div>

      <ProfileDetailsForm
        profile={{
          id: profile.id,
          name: profile.name,
          title: profile.title,
          firstName: profile.firstName,
          lastName: profile.lastName,
          phone: profile.phone,
          suburb: profile.suburb,
          postcode: profile.postcode,
          workRights: profile.workRights,
          noticePeriod: profile.noticePeriod,
          expectedSalary: profile.expectedSalary,
          currentRole: profile.currentRole,
          skills: profile.skills,
          aiNotes: profile.aiNotes,
          writingSample: profile.writingSample,
        }}
      />

      <DocumentsPanel
        profileId={profile.id}
        kind="resume"
        heading="Resumes"
        blurb="The default is the one the extension will tell you to pick on the job site. Files are never uploaded for you — browsers forbid it, and that is a good thing."
        documents={resumes}
      />

      <DocumentsPanel
        profileId={profile.id}
        kind="coverLetter"
        heading="Cover letters"
        blurb="Used as the template for cover-letter fields."
        documents={coverLetters}
      />

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Saved answers
        </h2>
        <p className="mt-3 text-sm text-slate-400">
          The screening-answer library arrives in Phase 3, together with the extension API.
        </p>
      </section>
    </div>
  );
}
