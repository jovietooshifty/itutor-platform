'use client';

import { type ReactNode, useEffect, useState } from 'react';

export function Modal({
  title,
  subtitle,
  onClose,
  busy,
  children,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  return (
    <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 bg-fin-navy px-5 py-4 text-white">
          <div>
            <h3 className="font-semibold">{title}</h3>
            {subtitle && <p className="mt-0.5 text-sm text-white/70">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1 hover:bg-white/10" aria-label="Close">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function ErrorBox({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{children}</div>;
}

export function NoticeBox({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  if (!children) return null;
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
      <span>{children}</span>
      {onClose && <button type="button" onClick={onClose} className="text-emerald-700" aria-label="Dismiss">×</button>}
    </div>
  );
}

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-fin-green px-4 py-2 text-sm font-semibold text-fin-navy hover:brightness-95 disabled:opacity-50';
export const btnSecondary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-medium text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50 disabled:opacity-50';
export const btnDanger =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50';
export const inputCls =
  'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-fin-green focus:outline-none focus:ring-2 focus:ring-fin-green/30';

/** "Are you sure?" with optional extra fields (e.g. date paid). */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <div className="space-y-4">
        <div className="text-sm text-gray-700">{message}</div>
        {children}
        <ErrorBox>{error}</ErrorBox>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={btnSecondary}>
            Back
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
            className={danger ? btnDanger : btnPrimary}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
