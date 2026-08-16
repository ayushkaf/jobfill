export function Alert({
  tone = 'error',
  children,
}: {
  tone?: 'error' | 'success' | 'info';
  children: React.ReactNode;
}) {
  const tones = {
    error: 'border-red-900/60 bg-red-950/40 text-red-200',
    success: 'border-accent-600/50 bg-accent-600/10 text-accent-400',
    info: 'border-ink-600 bg-ink-800/60 text-slate-300',
  } as const;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-md border px-3 py-2 text-sm ${tones[tone]}`}
    >
      {children}
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-xs text-red-300">{message}</p>;
}
