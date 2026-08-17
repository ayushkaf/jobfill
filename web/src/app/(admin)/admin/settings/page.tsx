import { requireAdminPage } from '@/lib/admin/guard';
import { getFlags } from '@/lib/admin/flags';
import { FlagsForm } from './flags-form';

export const dynamic = 'force-dynamic';

export default async function AdminSettingsPage() {
  await requireAdminPage();
  const flags = await getFlags();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-white">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Every change here is recorded in the audit log.
        </p>
      </div>

      <FlagsForm
        initial={{
          aiEnabled: flags.aiEnabled,
          registrationOpen: flags.registrationOpen,
          maintenanceBanner: flags.maintenanceBanner ?? '',
          announcementBody: flags.announcementBody ?? '',
        }}
      />
    </div>
  );
}
