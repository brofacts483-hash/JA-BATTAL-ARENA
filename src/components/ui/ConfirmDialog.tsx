import React, { useState, useEffect } from 'react';
import { AlertTriangle, ShieldAlert, Loader2 } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (note: string) => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary' | 'gold';
  requireNote?: boolean;
  showNoteField?: boolean;
  noteLabel?: string;
  notePlaceholder?: string;
  initialNote?: string;
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  requireNote = false,
  showNoteField = false,
  noteLabel = 'Admin Note',
  notePlaceholder = 'Add a reason or internal note...',
  initialNote = '',
  loading = false,
}: ConfirmDialogProps) {
  const [note, setNote] = useState(initialNote);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNote(initialNote);
      setValidationError(null);
    }
  }, [open, initialNote]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requireNote && !note.trim()) {
      setValidationError('Please enter a reason before continuing.');
      return;
    }
    setValidationError(null);
    await onConfirm(note.trim());
  };

  const buttonClasses =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : variant === 'gold'
      ? 'bg-[#EAB308] hover:bg-[#CA8A04] text-[#09090D] font-semibold'
      : 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white';

  return (
    <Modal open={open} onClose={loading ? () => {} : onClose} title={title} size="sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3">
          {variant === 'danger' ? (
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-[#EAB308] shrink-0 mt-0.5" />
          )}
          <p className="text-sm text-zinc-300 leading-relaxed">{description}</p>
        </div>

        {(showNoteField || requireNote) && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">
              {noteLabel} {requireNote && <span className="text-rose-400">*</span>}
            </label>
            <textarea
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (validationError) setValidationError(null);
              }}
              rows={3}
              maxLength={400}
              placeholder={notePlaceholder}
              className="w-full rounded-lg bg-[#09090D] border border-white/15 px-3 py-2 text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#7C3AED] focus:outline-none"
            />
            {validationError && (
              <p className="text-xs text-rose-400">{validationError}</p>
            )}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-lg border border-white/10 text-sm text-zinc-300 hover:text-white hover:bg-white/5 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            disabled={loading}
            className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap ${buttonClasses}`}
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
