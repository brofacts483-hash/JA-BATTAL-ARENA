import {
  Trophy,
  Crosshair,
  Shield,
  BadgeCheck,
  Crown,
  Flame,
  Star,
  Award,
  Users,
  Sparkles,
} from 'lucide-react';
import type { ComponentType } from 'react';

export const V_BADGE_IMAGE_URL = '/assets/aistudio/v_rank_badge.png';
export const PRO_BADGE_IMAGE_URL = '/assets/aistudio/pro_badge.png';

export interface BadgePreset {
  id: string;
  label: string;
  description: string;
  colorClass: string;
  icon: ComponentType<{ className?: string }>;
  imageUrl?: string;
}

export const MAX_PLAYER_BADGES = 12;
export const MAX_BADGE_LABEL_LENGTH = 30;

export const PRESET_BADGES: BadgePreset[] = [
  {
    id: 'v_badge',
    label: 'V Badge',
    description: 'Supreme Golden Crowned V Rank',
    colorClass: 'text-[#FDE047]',
    icon: Crown,
    imageUrl: V_BADGE_IMAGE_URL,
  },
  {
    id: 'pro_badge',
    label: 'Pro Badge',
    description: 'Official Golden Crowned Pro Rank',
    colorClass: 'text-[#FDE047]',
    icon: Crown,
    imageUrl: PRO_BADGE_IMAGE_URL,
  },
  {
    id: 'champion',
    label: 'Champion',
    description: 'Tournament winner honor',
    colorClass: 'text-[#EAB308]',
    icon: Trophy,
  },
  {
    id: 'top_fragger',
    label: 'Top Fragger',
    description: 'Highest kill leader',
    colorClass: 'text-rose-400',
    icon: Crosshair,
  },
  {
    id: 'mvp',
    label: 'MVP',
    description: 'Most valuable player',
    colorClass: 'text-[#A78BFA]',
    icon: Crown,
  },
  {
    id: 'survivor',
    label: 'Survivor',
    description: 'Survivor mode specialist',
    colorClass: 'text-emerald-400',
    icon: Shield,
  },
  {
    id: 'verified_pro',
    label: 'Verified Pro',
    description: 'Official verified competitor',
    colorClass: 'text-sky-400',
    icon: BadgeCheck,
  },
  {
    id: 'kill_rush',
    label: 'Kill Rush King',
    description: 'Aggressive rush standout',
    colorClass: 'text-orange-400',
    icon: Flame,
  },
  {
    id: 'rising_star',
    label: 'Rising Star',
    description: 'Breakout community talent',
    colorClass: 'text-amber-300',
    icon: Star,
  },
  {
    id: 'squad_captain',
    label: 'Squad Captain',
    description: 'Verified team leader',
    colorClass: 'text-indigo-400',
    icon: Users,
  },
  {
    id: 'vip',
    label: 'VIP',
    description: 'Distinguished JA BATTLE member',
    colorClass: 'text-[#FDE047]',
    icon: Sparkles,
  },
  {
    id: 'fair_play',
    label: 'Fair Play',
    description: 'Clean sportsmanship record',
    colorClass: 'text-teal-400',
    icon: Award,
  },
];

export function isVBadge(badgeValue: string): boolean {
  const n = badgeValue.trim().toLowerCase();
  return n === 'v badge' || n === 'v_badge' || n === 'v-badge' || n === 'v';
}

export function hasVBadge(badges?: string[]): boolean {
  return Array.isArray(badges) && badges.some(isVBadge);
}

export function isProBadge(badgeValue: string): boolean {
  const n = badgeValue.trim().toLowerCase();
  return n === 'pro badge' || n === 'pro_badge' || n === 'pro-badge' || n === 'pro';
}

export function hasProBadge(badges?: string[]): boolean {
  return Array.isArray(badges) && badges.some(isProBadge);
}

export function getBadgeMeta(badgeValue: string): {
  label: string;
  colorClass: string;
  icon: ComponentType<{ className?: string }>;
  imageUrl?: string;
} {
  if (isVBadge(badgeValue)) {
    const vPreset = PRESET_BADGES[0];
    return {
      label: vPreset.label,
      colorClass: vPreset.colorClass,
      icon: vPreset.icon,
      imageUrl: vPreset.imageUrl,
    };
  }
  if (isProBadge(badgeValue)) {
    const proPreset = PRESET_BADGES[1];
    return {
      label: proPreset.label,
      colorClass: proPreset.colorClass,
      icon: proPreset.icon,
      imageUrl: proPreset.imageUrl,
    };
  }
  const normalized = badgeValue.trim().toLowerCase();
  const preset = PRESET_BADGES.find(
    (b) => b.id === normalized || b.label.toLowerCase() === normalized
  );
  if (preset) {
    return {
      label: preset.label,
      colorClass: preset.colorClass,
      icon: preset.icon,
      imageUrl: preset.imageUrl,
    };
  }
  return {
    label: badgeValue.trim(),
    colorClass: 'text-zinc-200',
    icon: Award,
  };
}

export function normalizeBadges(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, MAX_BADGE_LABEL_LENGTH);
    if (!trimmed) continue;
    const canonical = isVBadge(trimmed)
      ? 'V Badge'
      : isProBadge(trimmed)
      ? 'Pro Badge'
      : trimmed;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(canonical);
    if (result.length >= MAX_PLAYER_BADGES) break;
  }
  return result;
}
