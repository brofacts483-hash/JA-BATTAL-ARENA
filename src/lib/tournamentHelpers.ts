import type {
  PositionRewardEntry,
  PositionRewardsField,
  TournamentType,
} from '../types/firestore';

export const TOURNAMENT_TYPES: { value: TournamentType; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'survivor', label: 'Survivor' },
  { value: 'kill_rush', label: 'Kill Rush' },
];

export function formatTournamentType(type?: TournamentType): string {
  if (type === 'survivor') return 'Survivor';
  if (type === 'kill_rush') return 'Kill Rush';
  if (type === 'standard') return 'Standard';
  return '';
}

export const LONE_WOLF_RULE_MARKER = 'Format: Lone Wolf 1v1 Gameplay (2 Players).';

export function isLoneWolfTournament(t: {
  mode?: string;
  map?: string;
  rules?: string;
}): boolean {
  if (t.map === 'Lone Wolf' || t.mode === '1v1') return true;
  return Boolean(t.rules && t.rules.toLowerCase().includes('lone wolf 1v1'));
}

export function appendLoneWolfRule(rules?: string): string {
  const base = (rules || '').trim();
  if (base.toLowerCase().includes('lone wolf 1v1')) return base;
  return base ? `${LONE_WOLF_RULE_MARKER} ${base}` : LONE_WOLF_RULE_MARKER;
}

export function getDisplayMode(t: { mode: string; map?: string; rules?: string }): string {
  return isLoneWolfTournament(t) ? '1v1' : t.mode;
}

export function getDisplayMap(t: { mode?: string; map: string; rules?: string }): string {
  return isLoneWolfTournament(t) ? 'Lone Wolf' : t.map;
}

/** Normalize either array ([{ position, reward }]) or map ({ "1": 1500 }) shape into a sorted array */
export function normalizePositionRewards(raw?: PositionRewardsField): PositionRewardEntry[] {
  if (!raw) return [];

  const entries: PositionRewardEntry[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const position = Math.floor(Number(item.position));
      const reward = Number(item.reward);
      if (Number.isFinite(position) && position >= 1 && Number.isFinite(reward) && reward >= 0) {
        entries.push({ position, reward });
      }
    }
  } else if (typeof raw === 'object') {
    for (const [key, val] of Object.entries(raw)) {
      const position = Math.floor(Number(key));
      const reward = Number(val);
      if (Number.isFinite(position) && position >= 1 && Number.isFinite(reward) && reward >= 0) {
        entries.push({ position, reward });
      }
    }
  }

  return entries.sort((a, b) => a.position - b.position);
}

/** Serialize normalized entries into either array or map Firestore payload shape */
export function serializePositionRewards(
  entries: PositionRewardEntry[],
  format: 'array' | 'map'
): PositionRewardsField | undefined {
  const cleaned = entries
    .map((e) => ({
      position: Math.floor(Number(e.position)),
      reward: Math.max(0, Number(e.reward) || 0),
    }))
    .filter((e) => Number.isFinite(e.position) && e.position >= 1 && e.reward >= 0)
    .sort((a, b) => a.position - b.position);

  // Deduplicate by position (last entry wins)
  const dedupedMap = new Map<number, number>();
  for (const entry of cleaned) {
    dedupedMap.set(entry.position, entry.reward);
  }
  const finalEntries = Array.from(dedupedMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([position, reward]) => ({ position, reward }));

  if (finalEntries.length === 0) return undefined;

  if (format === 'map') {
    const mapObj: Record<string, number> = {};
    for (const entry of finalEntries) {
      mapObj[String(entry.position)] = entry.reward;
    }
    return mapObj;
  }

  return finalEntries;
}

/** Lookup placement reward for a given rank regardless of array or map storage format */
export function getPlacementRewardForPosition(
  raw: PositionRewardsField | undefined,
  position: number
): number | undefined {
  const normalized = normalizePositionRewards(raw);
  const found = normalized.find((item) => item.position === Math.floor(position));
  return found ? found.reward : undefined;
}
