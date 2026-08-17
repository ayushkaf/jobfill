import { requireAdminPage } from '@/lib/admin/guard';
import { auditList } from '@/lib/admin/audit';

export const dynamic = 'force-dynamic';

export default async function AdminAuditPage() {
  await requireAdminPage();
  const rows = await auditList({ limit: 200 });
  const tampered = rows.filter((r) => !r.sealValid).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Audit log</h1>
        <p className="mt-1 text-sm text-slate-400">
          Append-only. There is no code path anywhere in this application that edits or deletes a
          row here — the client refuses it, the database refuses it, and a test fails the build if
          anyone adds one. Each row is sealed with a key held outside the database, so a row
          changed by direct SQL access still shows as invalid.
        </p>
      </div>

      {tampered > 0 && (
        <div className="rounded-md border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-200">
          {tampered} row{tampered === 1 ? '' : 's'} failed seal verification. Someone has modified
          the audit table outside the application.
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-ink-700">
        <table className="w-full text-sm">
          <thead className="bg-ink-900/60 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2">When</th>
              <th className="px-4 py-2">Actor</th>
              <th className="px-4 py-2">Action</th>
              <th className="px-4 py-2">Target</th>
              <th className="px-4 py-2">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-2 text-slate-500">
                  {r.createdAt.toLocaleString('en-AU')}
                </td>
                <td className="px-4 py-2 text-slate-300">{r.actorEmail}</td>
                <td className="px-4 py-2">
                  <span className="rounded bg-ink-700 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                    {r.action}
                  </span>
                </td>
                <td className="px-4 py-2 text-slate-400">{r.targetLabel ?? r.targetType}</td>
                <td className="px-4 py-2 text-xs text-slate-500">
                  {r.metadata}
                  {!r.sealValid && <span className="ml-2 text-red-400">seal invalid</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length === 0 && <p className="text-sm text-slate-500">Nothing recorded yet.</p>}
    </div>
  );
}
