import React, { useState } from 'react';
import {
  Search,
  ImageOff,
  CheckCircle2,
  Clock,
  XCircle,
  Radio,
  Ban,
  AlertCircle,
  FileText,
  Trophy,
  Download,
} from 'lucide-react';
import { Modal } from './Modal';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-white/10 mb-5 sm:mb-6">
      <div className="min-w-0">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-wide leading-tight">
          {title}
        </h1>
        {description && (
          <p className="text-xs sm:text-sm text-zinc-400 mt-1 sm:mt-1.5 max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2 shrink-0 flex-wrap w-full sm:w-auto">{actions}</div>
      )}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  subtext,
  accent = 'neutral',
  onClick,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  accent?: 'neutral' | 'violet' | 'gold' | 'amber' | 'rose' | 'emerald';
  onClick?: () => void;
}) {
  const valueColor =
    accent === 'gold'
      ? 'text-[#EAB308]'
      : accent === 'violet'
      ? 'text-[#A78BFA]'
      : accent === 'amber'
      ? 'text-amber-400'
      : accent === 'rose'
      ? 'text-rose-400'
      : accent === 'emerald'
      ? 'text-emerald-400'
      : 'text-white';

  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full bg-[#111118] border border-white/10 rounded-xl p-3.5 sm:p-5 transition-colors ${
        onClick ? 'hover:border-[#7C3AED]/60 hover:bg-[#15151F] active:scale-[0.99] cursor-pointer' : ''
      }`}
    >
      <p className="text-[11px] sm:text-xs text-zinc-400 font-medium leading-snug">{label}</p>
      <p className={`mt-1.5 sm:mt-2 font-mono tabular-nums text-xl sm:text-3xl font-semibold break-words ${valueColor}`}>
        {value}
      </p>
      {subtext && (
        <p className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-zinc-500 truncate">{subtext}</p>
      )}
    </Tag>
  );
}

export function FilterTabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="tablist"
      className="flex sm:inline-flex items-center gap-1 p-1 rounded-lg bg-[#111118] border border-white/10 overflow-x-auto no-scrollbar w-full sm:w-auto max-w-full"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`px-3 py-2 sm:py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              active
                ? 'bg-[#7C3AED] text-white'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/5'
            }`}
          >
            {opt.label}
            {typeof opt.count === 'number' && (
              <span
                className={`ml-1.5 font-mono tabular-nums ${
                  active ? 'text-white/85' : 'text-zinc-500'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-10 sm:h-9 pl-9 pr-3 rounded-lg bg-[#111118] border border-white/10 text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#7C3AED] focus:outline-none"
      />
    </div>
  );
}

/** Zero-pill unboxed status label with icon + readable text for WCAG accessibility */
export function StatusText({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  let label = status.replace(/_/g, ' ');
  label = label.charAt(0).toUpperCase() + label.slice(1);

  let color = 'text-zinc-300';
  let Icon = Clock;

  if (['approved', 'completed', 'active', 'resolved', 'published', 'paid', 'confirmed', 'winner'].includes(s)) {
    color = 'text-emerald-400';
    Icon = s === 'winner' ? Trophy : CheckCircle2;
  } else if (['live'].includes(s)) {
    color = 'text-[#A78BFA]';
    Icon = Radio;
  } else if (['registration_open', 'open'].includes(s)) {
    color = 'text-[#EAB308]';
    Icon = AlertCircle;
  } else if (['pending', 'upcoming', 'in_progress', 'registration_closed', 'runner_up'].includes(s)) {
    color = 'text-amber-400';
    Icon = Clock;
  } else if (['rejected', 'cancelled', 'banned', 'disqualified', 'reversed'].includes(s)) {
    color = 'text-rose-400';
    Icon = s === 'banned' ? Ban : XCircle;
  } else if (['suspended', 'eliminated'].includes(s)) {
    color = 'text-orange-400';
    Icon = AlertCircle;
  } else if (['draft', 'closed', 'free'].includes(s)) {
    color = 'text-zinc-400';
    Icon = FileText;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      {label}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-[#111118] border border-white/10 rounded-xl px-6 py-14 text-center">
      <h3 className="font-display text-2xl font-bold text-white tracking-wide">{title}</h3>
      <p className="text-sm text-zinc-400 mt-1.5 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden divide-y divide-white/5">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-3.5 animate-pulse">
          <div className="h-4 bg-white/10 rounded w-1/4" />
          <div className="h-4 bg-white/5 rounded w-1/5" />
          <div className="h-4 bg-white/5 rounded w-1/6" />
          <div className="h-4 bg-white/10 rounded w-1/6 ml-auto" />
        </div>
      ))}
    </div>
  );
}

export function SafeImage({
  src,
  alt,
  className = '',
  onClick,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  onClick?: () => void;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#0D0D14] text-zinc-600 border border-white/10 ${className}`}
      >
        <ImageOff className="w-5 h-5" />
        <span className="text-[11px] mt-1">No image</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      onClick={onClick}
      className={`${className} ${onClick ? 'cursor-zoom-in' : ''}`}
    />
  );
}

export function ImagePreviewModal({
  url,
  title,
  onClose,
}: {
  url: string | null;
  title?: string;
  onClose: () => void;
}) {
  return (
    <Modal open={Boolean(url)} onClose={onClose} title={title || 'Screenshot Preview'} size="xl">
      {url && (
        <div className="space-y-4">
          <div className="bg-[#09090D] border border-white/10 rounded-lg overflow-hidden flex items-center justify-center min-h-[260px]">
            <SafeImage
              src={url}
              alt={title || 'Proof screenshot'}
              className="max-h-[68vh] w-auto object-contain"
            />
          </div>
          <div className="flex justify-end">
            <a
              href={url}
              download
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/10 text-xs font-medium text-zinc-200 hover:bg-white/5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Open Full Image
            </a>
          </div>
        </div>
      )}
    </Modal>
  );
}

export const INPUT_CLASS =
  'w-full min-h-[42px] sm:min-h-0 rounded-lg bg-[#09090D] border border-white/15 px-3 py-2 text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#7C3AED] focus:outline-none transition-colors';
export const LABEL_CLASS = 'block text-xs font-medium text-zinc-300 mb-1.5';
export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] active:scale-[0.98] text-white text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0';
export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-lg border border-white/10 hover:bg-white/5 active:scale-[0.98] text-zinc-200 text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0';
export const BTN_GOLD =
  'inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] active:scale-[0.98] text-[#09090D] text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0';
export const BTN_DANGER =
  'inline-flex items-center justify-center gap-2 px-3.5 py-2 sm:py-1.5 rounded-lg bg-rose-600/15 hover:bg-rose-600/25 active:scale-[0.98] border border-rose-500/30 text-rose-300 text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0';
