import React from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { useModalMotion } from '../../hooks/useMotion.js';

export function LoadingState({ label = 'Loading data...' }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] py-12 text-[var(--text-secondary)]">
      <Loader2 className="mb-2.5 h-5 w-5 animate-spin text-[var(--accent)]" />
      <p className="text-xs font-medium">{label}</p>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[var(--border)] bg-[var(--surface)]/50 px-6 py-10 text-center">
      {Icon && (
        <div className="mb-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 text-[var(--text-muted)]">
          <Icon className="h-4 w-4" />
        </div>
      )}
      <h3 className="text-sm font-medium text-[var(--text-primary)]">{title}</h3>
      {description && (
        <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-md border border-[#d47e83]/40 bg-[#d47e83]/10 px-3.5 py-2.5 text-xs text-[#e4e7eb]"
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#d47e83]" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-white/10"
          aria-label="Dismiss error"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function ModalDialog({ open, title, description, onClose, children, maxWidth = 'max-w-xl' }) {
  const modalRef = useModalMotion(open);
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={modalRef}
        className={`w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-xl`}
      >
        <div className="flex items-start justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div>
            <h2 id={titleId} className="text-sm font-medium text-[var(--text-primary)]">
              {title}
            </h2>
            {description && (
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
