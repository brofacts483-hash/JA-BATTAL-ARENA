import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  where,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import {
  Plus,
  Pencil,
  Trash2,
  Users,
  Upload,
  Download,
  KeyRound,
  Trophy,
  CheckCircle2,
  Sparkles,
  Loader2,
} from 'lucide-react';
import {
  db,
  makeSafeId,
  stripUndefined,
  uploadAsset,
  writeAuditLog,
  formatCurrency,
  exportCsv,
  toDatetimeLocalValue,
  handleFirestoreError,
  OperationType,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  FilterTabs,
  SearchInput,
  StatusText,
  EmptyState,
  TableSkeleton,
  SafeImage,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ResultEditorModal, type ResultPlayerSeed } from './ResultEditorModal';
import { ScanResultModal } from './ScanResultModal';
import { publishMatchResult } from '../../lib/resultsActions';
import {
  TOURNAMENT_TYPES,
  formatTournamentType,
  normalizePositionRewards,
  serializePositionRewards,
  isLoneWolfTournament,
  appendLoneWolfRule,
  getDisplayMode,
  getDisplayMap,
} from '../../lib/tournamentHelpers';
import type {
  Tournament,
  TournamentMode,
  TournamentType,
  TournamentMap,
  TournamentStatus,
  PositionRewardEntry,
  Registration,
  MatchResult,
  UserProfile,
  AdminModuleId,
} from '../../types/firestore';

const MODES: TournamentMode[] = ['1v1', 'Solo', 'Duo', 'Squad'];
const MAPS: TournamentMap[] = [
  'Bermuda',
  'Purgatory',
  'Kalahari',
  'Alpine',
  'NeXTerra',
  'Lone Wolf',
];
const STATUSES: TournamentStatus[] = [
  'draft',
  'upcoming',
  'registration_open',
  'registration_closed',
  'live',
  'completed',
  'cancelled',
];

interface TournamentFormState {
  title: string;
  mode: TournamentMode;
  tournamentType: '' | TournamentType;
  map: TournamentMap;
  matchDate: string;
  matchTime: string;
  entryFee: number;
  prizePool: number;
  totalSlots: number;
  availableSlots: number;
  perKillReward: number;
  positionRewards: PositionRewardEntry[];
  positionRewardsFormat: 'array' | 'map';
  status: TournamentStatus;
  organizerName: string;
  imageUrl: string;
  rules: string;
  roomReleaseLocal: string;
  cancelDeadlineMinutes: number;
}

const DEFAULT_FORM: TournamentFormState = {
  title: '',
  mode: 'Squad',
  tournamentType: '',
  map: 'Bermuda',
  matchDate: new Date().toISOString().slice(0, 10),
  matchTime: '20:00',
  entryFee: 100,
  prizePool: 3000,
  totalSlots: 48,
  availableSlots: 48,
  perKillReward: 30,
  positionRewards: [],
  positionRewardsFormat: 'array',
  status: 'registration_open',
  organizerName: 'JA BATTLE Official',
  imageUrl: '',
  rules: 'No emulators, no teaming, no hacks. Room ID and password released 15 minutes before start.',
  roomReleaseLocal: '',
  cancelDeadlineMinutes: 30,
};

const TOP_9_PRESET: PositionRewardEntry[] = [
  { position: 1, reward: 1500 },
  { position: 2, reward: 1000 },
  { position: 3, reward: 700 },
  { position: 4, reward: 500 },
  { position: 5, reward: 400 },
  { position: 6, reward: 350 },
  { position: 7, reward: 300 },
  { position: 8, reward: 250 },
  { position: 9, reward: 200 },
];

export function TournamentsModule({
  onNavigate,
  onSelectRoomTournament,
}: {
  onNavigate: (module: AdminModuleId) => void;
  onSelectRoomTournament: (tournamentId: string) => void;
}) {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | TournamentStatus>('all');
  const [search, setSearch] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Tournament | null>(null);
  const [form, setForm] = useState<TournamentFormState>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const [deleteTarget, setDeleteTarget] = useState<Tournament | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [rosterTournament, setRosterTournament] = useState<Tournament | null>(null);
  const [roster, setRoster] = useState<Registration[]>([]);
  const [rosterResults, setRosterResults] = useState<MatchResult[]>([]);
  const [rosterUsers, setRosterUsers] = useState<Record<string, UserProfile>>({});
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterLoading, setRosterLoading] = useState(false);

  const [resultModalOpen, setResultModalOpen] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [resultSeedPlayer, setResultSeedPlayer] = useState<ResultPlayerSeed | null>(null);
  const [editingResult, setEditingResult] = useState<MatchResult | null>(null);
  const [publishTarget, setPublishTarget] = useState<MatchResult | null>(null);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setTournaments(snap.docs.map((d) => ({ ...(d.data() as Tournament), id: d.id })));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast('Failed to load tournaments.', 'error');
        try {
          handleFirestoreError(err, OperationType.LIST, 'tournaments');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );
    return unsub;
  }, [authReady, isAdmin, showToast]);

  // Live subscription to joined players and match results for the selected tournament
  useEffect(() => {
    if (!authReady || !isAdmin || !rosterTournament) return;
    setRosterLoading(true);
    let cancelled = false;

    const unsubRegs = onSnapshot(
      query(
        collection(db, 'registrations'),
        where('tournamentId', '==', rosterTournament.id),
        limit(200)
      ),
      async (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as Registration), id: d.id }));
        setRoster(list);
        setRosterLoading(false);

        const missingUids = Array.from(
          new Set(
            list
              .filter((r) => !r.playerIgn && r.userId)
              .map((r) => r.userId)
          )
        ).slice(0, 30);

        if (missingUids.length > 0) {
          try {
            const fetched = await Promise.all(
              missingUids.map(async (uid) => {
                const uSnap = await getDocs(
                  query(collection(db, 'users'), where('uid', '==', uid), limit(1))
                );
                if (!uSnap.empty) {
                  const u = uSnap.docs[0].data() as UserProfile;
                  return [uid, { ...u, uid: uSnap.docs[0].id }] as const;
                }
                return null;
              })
            );
            if (!cancelled) {
              setRosterUsers((prev) => {
                const next = { ...prev };
                for (const item of fetched) {
                  if (item) next[item[0]] = item[1];
                }
                return next;
              });
            }
          } catch {
            // Non-fatal enrichment
          }
        }
      },
      (err) => {
        setRosterLoading(false);
        showToast(`Unable to load joined players: ${parseFirestoreErrorMessage(err)}`, 'error');
      }
    );

    const unsubRes = onSnapshot(
      query(
        collection(db, 'results'),
        where('tournamentId', '==', rosterTournament.id),
        limit(200)
      ),
      (snap) => {
        setRosterResults(snap.docs.map((d) => ({ ...(d.data() as MatchResult), id: d.id })));
      }
    );

    return () => {
      cancelled = true;
      unsubRegs();
      unsubRes();
    };
  }, [authReady, isAdmin, rosterTournament, showToast]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tournaments.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.map.toLowerCase().includes(q) ||
        t.mode.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      );
    });
  }, [tournaments, statusFilter, search]);

  const counts = useMemo(() => {
    return {
      all: tournaments.length,
      registration_open: tournaments.filter((t) => t.status === 'registration_open').length,
      live: tournaments.filter((t) => t.status === 'live').length,
      upcoming: tournaments.filter((t) => t.status === 'upcoming').length,
      completed: tournaments.filter((t) => t.status === 'completed').length,
    };
  }, [tournaments]);

  const openCreate = () => {
    setEditing(null);
    setForm(DEFAULT_FORM);
    setFormOpen(true);
  };

  const openEdit = (t: Tournament) => {
    setEditing(t);
    const detectedFormat: 'array' | 'map' =
      t.positionRewards && !Array.isArray(t.positionRewards) ? 'map' : 'array';
    const loneWolf = isLoneWolfTournament(t);
    setForm({
      title: t.title,
      mode: loneWolf ? '1v1' : t.mode,
      tournamentType: t.tournamentType || '',
      map: loneWolf ? 'Lone Wolf' : t.map,
      matchDate: t.matchDate,
      matchTime: t.matchTime,
      entryFee: t.entryFee,
      prizePool: t.prizePool,
      totalSlots: t.totalSlots,
      availableSlots: t.availableSlots,
      perKillReward: t.perKillReward,
      positionRewards: normalizePositionRewards(t.positionRewards),
      positionRewardsFormat: detectedFormat,
      status: t.status,
      organizerName: t.organizerName,
      imageUrl: t.imageUrl || '',
      rules: t.rules || '',
      roomReleaseLocal: toDatetimeLocalValue(t.roomReleaseAt),
      cancelDeadlineMinutes: t.cancelDeadlineMinutes ?? 30,
    });
    setFormOpen(true);
  };

  const addPositionRewardRow = () => {
    setForm((prev) => {
      const nextPos =
        prev.positionRewards.length > 0
          ? Math.max(...prev.positionRewards.map((r) => r.position)) + 1
          : 1;
      return {
        ...prev,
        positionRewards: [...prev.positionRewards, { position: nextPos, reward: 0 }],
      };
    });
  };

  const updatePositionRewardRow = (
    idx: number,
    field: keyof PositionRewardEntry,
    value: number
  ) => {
    setForm((prev) => ({
      ...prev,
      positionRewards: prev.positionRewards.map((row, i) =>
        i === idx ? { ...row, [field]: value } : row
      ),
    }));
  };

  const removePositionRewardRow = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      positionRewards: prev.positionRewards.filter((_, i) => i !== idx),
    }));
  };

  const positionRewardTotal = useMemo(
    () => form.positionRewards.reduce((sum, r) => sum + (Math.max(0, Number(r.reward) || 0)), 0),
    [form.positionRewards]
  );

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select an image file.', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast('Image must be under 5 MB.', 'error');
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    try {
      const url = await uploadAsset('tournaments', file, setUploadProgress);
      setForm((prev) => ({ ...prev, imageUrl: url }));
      showToast('Banner uploaded to Storage.', 'success');
    } catch (err) {
      showToast(`Upload failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (title.length < 3 || title.length > 120) {
      showToast('Title must be between 3 and 120 characters.', 'error');
      return;
    }
    const totalSlots = Math.min(200, Math.max(2, Math.floor(Number(form.totalSlots) || 2)));
    const availableSlots = Math.min(
      totalSlots,
      Math.max(0, Math.floor(Number(form.availableSlots) || 0))
    );

    setSaving(true);
    const id = editing ? editing.id : makeSafeId('trn');
    const docRef = doc(db, 'tournaments', id);

    let matchTimestamp: Timestamp | undefined;
    if (form.matchDate) {
      const parsed = new Date(`${form.matchDate}T${form.matchTime || '00:00'}`);
      if (!Number.isNaN(parsed.getTime())) {
        matchTimestamp = Timestamp.fromDate(parsed);
      }
    }

    let roomReleaseAt: Timestamp | undefined;
    if (form.roomReleaseLocal) {
      const parsed = new Date(form.roomReleaseLocal);
      if (!Number.isNaN(parsed.getTime())) {
        roomReleaseAt = Timestamp.fromDate(parsed);
      }
    }

    const serializedPositionRewards = serializePositionRewards(
      form.positionRewards,
      form.positionRewardsFormat
    );

    // Strict schema whitelist — NEVER include roomId or roomPassword here
    const basePayload = stripUndefined({
      id,
      title,
      mode: form.mode,
      tournamentType: form.tournamentType || undefined,
      map: form.map,
      matchDate: form.matchDate.trim(),
      matchTime: form.matchTime.trim(),
      entryFee: Math.max(0, Number(form.entryFee) || 0),
      prizePool: Math.max(0, Number(form.prizePool) || 0),
      totalSlots,
      availableSlots,
      perKillReward: Math.max(0, Number(form.perKillReward) || 0),
      positionRewards: serializedPositionRewards,
      status: form.status,
      organizerName: form.organizerName.trim() || 'JA BATTLE Official',
      imageUrl: form.imageUrl.trim() || undefined,
      matchTimestamp,
      rules: form.rules.trim() || undefined,
      roomReleaseAt,
      roomReleased: editing?.roomReleased ?? false,
      cancelDeadlineMinutes: Math.max(0, Math.floor(Number(form.cancelDeadlineMinutes) || 0)),
      updatedAt: serverTimestamp(),
    });

    const writePayload = async (payload: Record<string, unknown>) => {
      if (editing) {
        await updateDoc(docRef, payload);
      } else {
        await setDoc(docRef, {
          ...payload,
          createdAt: serverTimestamp(),
        });
      }
    };

    try {
      let usedCompatFallback = false;
      try {
        await writePayload(basePayload);
      } catch (firstErr) {
        const errCode = (firstErr as { code?: string })?.code || '';
        const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const isPermDenied =
          errCode === 'permission-denied' ||
          errMsg.toLowerCase().includes('missing or insufficient permissions');
        const usesNewEnum = form.mode === '1v1' || form.map === 'Lone Wolf';

        if (!isPermDenied || !usesNewEnum) {
          throw firstErr;
        }

        // Shared Player App firestore.rules currently allow Solo/Duo/Squad & the 5 classic maps.
        // Fall back to Solo + Bermuda with 2 slots and tag rules so Lone Wolf 1v1 saves right away.
        const compatPayload = stripUndefined({
          ...basePayload,
          mode: form.mode === '1v1' ? 'Solo' : form.mode,
          map: form.map === 'Lone Wolf' ? 'Bermuda' : form.map,
          rules: appendLoneWolfRule(form.rules),
        });
        await writePayload(compatPayload);
        usedCompatFallback = true;
      }

      if (editing) {
        await writeAuditLog(
          `Updated tournament "${title}" (${form.status}${usedCompatFallback ? ', Lone Wolf compat' : ''})`,
          `tournaments/${id}`
        );
        showToast(
          usedCompatFallback
            ? 'Updated as Lone Wolf 1v1 (Solo · 2 slots). Update Player App firestore.rules for native 1v1/Lone Wolf enums.'
            : 'Tournament updated.',
          'success'
        );
      } else {
        await writeAuditLog(
          `Created tournament "${title}"${usedCompatFallback ? ' (Lone Wolf compat)' : ''}`,
          `tournaments/${id}`
        );
        showToast(
          usedCompatFallback
            ? 'Published Lone Wolf 1v1 in compatible mode (Solo · 2 slots). Update Player App firestore.rules to allow native "1v1" & "Lone Wolf".'
            : 'Tournament published to shared database.',
          'success'
        );
      }
      setFormOpen(false);
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
      console.error('Tournament save error:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (t: Tournament, status: TournamentStatus) => {
    try {
      await updateDoc(doc(db, 'tournaments', t.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(`Changed status of "${t.title}" to ${status}`, `tournaments/${t.id}`);
      showToast(`Status updated to ${status.replace(/_/g, ' ')}.`, 'success');
    } catch (err) {
      showToast(`Status update failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDoc(doc(db, 'tournaments', deleteTarget.id));
      await writeAuditLog(
        `Deleted tournament "${deleteTarget.title}"`,
        `tournaments/${deleteTarget.id}`
      );
      showToast('Tournament deleted.', 'success');
      setDeleteTarget(null);
    } catch (err) {
      showToast(`Delete failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openRoster = (t: Tournament) => {
    setRoster([]);
    setRosterResults([]);
    setRosterSearch('');
    setRosterTournament(t);
  };

  const resultsByUserId = useMemo(() => {
    const map = new Map<string, MatchResult>();
    for (const r of rosterResults) {
      map.set(r.userId, r);
    }
    return map;
  }, [rosterResults]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return roster.filter((r) => {
      if (!q) return true;
      const u = rosterUsers[r.userId];
      return (
        (r.playerIgn || '').toLowerCase().includes(q) ||
        (r.playerFfUid || '').toLowerCase().includes(q) ||
        (r.teamName || '').toLowerCase().includes(q) ||
        (u?.fullName || '').toLowerCase().includes(q) ||
        (u?.freeFireIgn || '').toLowerCase().includes(q) ||
        r.userId.toLowerCase().includes(q)
      );
    });
  }, [roster, rosterUsers, rosterSearch]);

  const openSetPlayerResult = (reg: Registration) => {
    const existing = resultsByUserId.get(reg.userId) || null;
    if (existing) {
      setEditingResult(existing);
      setResultSeedPlayer(null);
    } else {
      const u = rosterUsers[reg.userId];
      setEditingResult(null);
      setResultSeedPlayer({
        userId: reg.userId,
        playerName: reg.playerIgn || u?.fullName || reg.teamName || reg.userId,
        freeFireIgn: reg.playerIgn || u?.freeFireIgn || '',
      });
    }
    setResultModalOpen(true);
  };

  const handlePublishRosterResult = async () => {
    if (!publishTarget) return;
    setPublishing(true);
    try {
      await publishMatchResult(publishTarget);
      showToast(
        `Result published${
          publishTarget.winningAmount > 0
            ? ` & ${formatCurrency(publishTarget.winningAmount)} credited`
            : ''
        }. Leaderboards updated.`,
        'success'
      );
      setPublishTarget(null);
    } catch (err) {
      showToast(`Publish failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleExportRoster = () => {
    if (!rosterTournament) return;
    exportCsv(
      `ja-battle-roster-${rosterTournament.id}.csv`,
      ['Registration ID', 'User ID', 'Player IGN', 'Free Fire UID', 'Mode', 'Team Name', 'Teammates', 'Entry Fee', 'Payment Status', 'Status'],
      roster.map((r) => [
        r.id,
        r.userId,
        r.playerIgn || '',
        r.playerFfUid || '',
        r.mode,
        r.teamName || '',
        (r.teammates || [])
          .map((m) => (typeof m === 'string' ? m : `${m.name}${m.ign ? ` (${m.ign})` : ''}`))
          .join(' | '),
        r.entryFee,
        r.paymentStatus,
        r.status,
      ])
    );
    showToast('Roster CSV downloaded.', 'success');
  };

  return (
    <div>
      <PageHeader
        title="Tournament Manager"
        description="Create, edit, publish, and manage Free Fire tournaments and participant rosters."
        actions={
          <button type="button" onClick={openCreate} className={`${BTN_PRIMARY} w-full sm:w-auto`}>
            <Plus className="w-4 h-4" />
            Create Tournament
          </button>
        }
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
        <FilterTabs
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All', count: counts.all },
            { value: 'registration_open', label: 'Open', count: counts.registration_open },
            { value: 'live', label: 'Live', count: counts.live },
            { value: 'upcoming', label: 'Upcoming', count: counts.upcoming },
            { value: 'completed', label: 'Completed', count: counts.completed },
          ]}
        />
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search title, map, or ID..."
          className="w-full md:w-72"
        />
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No tournaments found"
          description="Adjust your search filter or publish a new tournament to sync with the player app."
          action={
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              Create Tournament
            </button>
          }
        />
      ) : (
        <div className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-white/5">
            {filtered.map((t) => {
              const filled = Math.max(0, t.totalSlots - t.availableSlots);
              return (
                <div key={t.id} className="p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <SafeImage
                      src={t.imageUrl}
                      alt={t.title}
                      className="w-16 h-11 rounded-md object-cover shrink-0 border border-white/10"
                    />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openRoster(t)}
                        className="text-left font-medium text-white hover:text-[#A78BFA] leading-snug line-clamp-2"
                      >
                        {t.title}
                      </button>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {getDisplayMode(t)} · {getDisplayMap(t)} · {t.matchDate} {t.matchTime}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs bg-[#09090D] border border-white/5 rounded-lg p-2.5">
                    <div>
                      <p className="text-[10px] text-zinc-500">Prize Pool</p>
                      <p className="font-mono tabular-nums font-semibold text-[#EAB308] mt-0.5">
                        {formatCurrency(t.prizePool)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-zinc-500">Entry</p>
                      <p className="font-mono tabular-nums text-zinc-200 mt-0.5">
                        {t.entryFee === 0 ? 'Free' : formatCurrency(t.entryFee)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-zinc-500">Slots</p>
                      <p className="font-mono tabular-nums text-white mt-0.5">
                        {filled}/{t.totalSlots}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <StatusText status={t.status} />
                    <select
                      value={t.status}
                      aria-label={`Change status for ${t.title}`}
                      onChange={(e) => handleQuickStatus(t, e.target.value as TournamentStatus)}
                      className="bg-[#09090D] border border-white/10 rounded-md px-2.5 py-1.5 text-xs text-zinc-200 focus:border-[#7C3AED] focus:outline-none"
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => openRoster(t)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#EAB308]/35 bg-[#EAB308]/10 text-[#FDE047] hover:bg-[#EAB308]/20 text-xs font-medium transition-colors"
                    >
                      <Users className="w-3.5 h-3.5" />
                      Players & Results
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectRoomTournament(t.id);
                        onNavigate('rooms');
                      }}
                      title="Manage Room Credentials"
                      className="p-2 rounded-lg border border-white/10 text-[#EAB308] hover:bg-[#EAB308]/10 transition-colors min-w-[38px] min-h-[38px] flex items-center justify-center"
                    >
                      <KeyRound className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(t)}
                      title="Edit Tournament"
                      className="p-2 rounded-lg border border-white/10 text-zinc-300 hover:text-white hover:bg-white/5 transition-colors min-w-[38px] min-h-[38px] flex items-center justify-center"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(t)}
                      title="Delete Tournament"
                      className="p-2 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10 transition-colors min-w-[38px] min-h-[38px] flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-medium text-zinc-400">
                  <th className="py-3 px-4">Tournament</th>
                  <th className="py-3 px-4">Schedule</th>
                  <th className="py-3 px-4 text-right">Entry / Prize</th>
                  <th className="py-3 px-4 text-right">Slots</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-sm">
                {filtered.map((t) => {
                  const filled = Math.max(0, t.totalSlots - t.availableSlots);
                  return (
                    <tr key={t.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          <SafeImage
                            src={t.imageUrl}
                            alt={t.title}
                            className="w-14 h-9 rounded-md object-cover shrink-0 border border-white/10"
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openRoster(t)}
                              className="text-left font-medium text-white hover:text-[#A78BFA] truncate max-w-[260px] transition-colors"
                              title="Select tournament to view joined players & set results"
                            >
                              {t.title}
                            </button>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              {getDisplayMode(t)} · {getDisplayMap(t)}
                              {t.tournamentType ? ` · ${formatTournamentType(t.tournamentType)}` : ''} · Per kill{' '}
                              <span className="font-mono tabular-nums text-zinc-300">
                                {formatCurrency(t.perKillReward)}
                              </span>
                              {normalizePositionRewards(t.positionRewards).length > 0 && (
                                <> · {normalizePositionRewards(t.positionRewards).length} rank prizes</>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-zinc-300 tabular-nums">
                        <div>{t.matchDate}</div>
                        <div className="text-zinc-500 mt-0.5">{t.matchTime}</div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="text-xs text-zinc-400">
                          {t.entryFee === 0 ? 'Free' : formatCurrency(t.entryFee)}
                        </div>
                        <div className="text-sm font-semibold text-[#EAB308]">
                          {formatCurrency(t.prizePool)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums text-xs">
                        <span className="text-white">{filled}</span>
                        <span className="text-zinc-500">/{t.totalSlots}</span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <select
                          value={t.status}
                          aria-label={`Change status for ${t.title}`}
                          onChange={(e) => handleQuickStatus(t, e.target.value as TournamentStatus)}
                          className="bg-[#09090D] border border-white/10 rounded-md px-2 py-1 text-xs text-zinc-200 focus:border-[#7C3AED] focus:outline-none"
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s.replace(/_/g, ' ')}
                            </option>
                          ))}
                        </select>
                        <div className="mt-1">
                          <StatusText status={t.status} />
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openRoster(t)}
                            title="Joined Players & Set Results"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#EAB308]/35 bg-[#EAB308]/10 text-[#FDE047] hover:bg-[#EAB308]/20 text-xs font-medium transition-colors"
                          >
                            <Users className="w-3.5 h-3.5" />
                            Players & Results
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectRoomTournament(t.id);
                              onNavigate('rooms');
                            }}
                            title="Manage Room Credentials"
                            className="p-1.5 rounded-lg border border-white/10 text-[#EAB308] hover:bg-[#EAB308]/10 transition-colors"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(t)}
                            title="Edit Tournament"
                            className="p-1.5 rounded-lg border border-white/10 text-zinc-300 hover:text-white hover:bg-white/5 transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            title="Delete Tournament"
                            className="p-1.5 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? 'Edit Tournament' : 'Create Tournament'}
        subtitle="Room ID and password are stored separately in the Room Credentials module."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Tournament Title *</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={120}
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="Night Bermuda Squad Clash"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Mode</label>
              <select
                value={form.mode}
                onChange={(e) => {
                  const nextMode = e.target.value as TournamentMode;
                  setForm((p) => {
                    if (!editing && nextMode === '1v1') {
                      return { ...p, mode: nextMode, totalSlots: 2, availableSlots: 2 };
                    }
                    return { ...p, mode: nextMode };
                  });
                }}
                className={INPUT_CLASS}
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {m === '1v1' ? '1v1 (One vs One)' : m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={LABEL_CLASS}>Map</label>
              <select
                value={form.map}
                onChange={(e) => {
                  const nextMap = e.target.value as TournamentMap;
                  setForm((p) => {
                    if (!editing && nextMap === 'Lone Wolf') {
                      return {
                        ...p,
                        map: nextMap,
                        mode: '1v1',
                        totalSlots: 2,
                        availableSlots: 2,
                      };
                    }
                    return { ...p, map: nextMap };
                  });
                }}
                className={INPUT_CLASS}
              >
                {MAPS.map((m) => (
                  <option key={m} value={m}>
                    {m === 'Lone Wolf' ? 'Lone Wolf (1v1)' : m}
                  </option>
                ))}
              </select>
              {form.map === 'Lone Wolf' && (
                <p className="text-[11px] text-[#A78BFA] mt-1">
                  Lone Wolf uses 1v1 gameplay (default 2 player slots).
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Tournament Type (optional)</label>
              <select
                value={form.tournamentType}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    tournamentType: e.target.value as '' | TournamentType,
                  }))
                }
                className={INPUT_CLASS}
              >
                <option value="">Not specified (omit field)</option>
                {TOURNAMENT_TYPES.map((tt) => (
                  <option key={tt.value} value={tt.value}>
                    {tt.label} ({tt.value})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={LABEL_CLASS}>Match Date *</label>
              <input
                type="date"
                required
                value={form.matchDate}
                onChange={(e) => setForm((p) => ({ ...p, matchDate: e.target.value }))}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Match Time *</label>
              <input
                type="time"
                required
                value={form.matchTime}
                onChange={(e) => setForm((p) => ({ ...p, matchTime: e.target.value }))}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Entry Fee (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.entryFee}
                onChange={(e) => setForm((p) => ({ ...p, entryFee: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Prize Pool (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.prizePool}
                onChange={(e) => setForm((p) => ({ ...p, prizePool: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Per Kill Reward (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.perKillReward}
                onChange={(e) => setForm((p) => ({ ...p, perKillReward: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Status</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((p) => ({ ...p, status: e.target.value as TournamentStatus }))
                }
                className={INPUT_CLASS}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={LABEL_CLASS}>Total Slots (2–200)</label>
              <input
                type="number"
                min={2}
                max={200}
                value={form.totalSlots}
                onChange={(e) => {
                  const total = Number(e.target.value);
                  setForm((p) => ({
                    ...p,
                    totalSlots: total,
                    availableSlots: editing ? Math.min(p.availableSlots, total) : total,
                  }));
                }}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Available Slots</label>
              <input
                type="number"
                min={0}
                max={form.totalSlots}
                value={form.availableSlots}
                onChange={(e) => setForm((p) => ({ ...p, availableSlots: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Organizer Name</label>
              <input
                type="text"
                value={form.organizerName}
                onChange={(e) => setForm((p) => ({ ...p, organizerName: e.target.value }))}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label className={LABEL_CLASS}>Cancel Deadline (min)</label>
              <input
                type="number"
                min={0}
                value={form.cancelDeadlineMinutes}
                onChange={(e) =>
                  setForm((p) => ({ ...p, cancelDeadlineMinutes: Number(e.target.value) }))
                }
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Scheduled Room Release Time (optional)</label>
              <input
                type="datetime-local"
                value={form.roomReleaseLocal}
                onChange={(e) => setForm((p) => ({ ...p, roomReleaseLocal: e.target.value }))}
                className={INPUT_CLASS}
              />
            </div>

            <div className="sm:col-span-2 bg-[#09090D] border border-white/10 rounded-lg p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <label className="block text-xs font-medium text-white">
                    Position Rewards (optional)
                  </label>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    Sum:{' '}
                    <span className="font-mono tabular-nums text-[#EAB308]">
                      {formatCurrency(positionRewardTotal)}
                    </span>{' '}
                    / Prize pool{' '}
                    <span className="font-mono tabular-nums text-zinc-400">
                      {formatCurrency(form.prizePool)}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    aria-label="Position rewards storage format"
                    value={form.positionRewardsFormat}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        positionRewardsFormat: e.target.value as 'array' | 'map',
                      }))
                    }
                    className="h-8 rounded-md bg-[#111118] border border-white/15 px-2 text-xs text-zinc-200 focus:border-[#7C3AED] focus:outline-none"
                  >
                    <option value="array">Save as Array</option>
                    <option value="map">Save as Map</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        positionRewards: TOP_9_PRESET.map((item) => ({ ...item })),
                      }))
                    }
                    className="h-8 px-2.5 rounded-md border border-white/10 hover:bg-white/5 text-xs text-zinc-200 whitespace-nowrap"
                  >
                    Preset Top 9
                  </button>
                  <button
                    type="button"
                    onClick={addPositionRewardRow}
                    className="h-8 px-2.5 rounded-md bg-[#7C3AED]/20 hover:bg-[#7C3AED]/30 border border-[#7C3AED]/40 text-xs text-[#C4B5FD] whitespace-nowrap"
                  >
                    + Add Rank
                  </button>
                  {form.positionRewards.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, positionRewards: [] }))}
                      className="h-8 px-2 text-xs text-zinc-500 hover:text-rose-400 whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {form.positionRewards.length === 0 ? (
                <p className="text-xs text-zinc-500 py-1">
                  No rank rewards set — field will be omitted on save. Click &ldquo;Preset Top 9&rdquo; or &ldquo;+ Add Rank&rdquo;.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {form.positionRewards.map((row, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-1.5 bg-[#111118] border border-white/10 rounded-md p-2"
                    >
                      <span className="text-[11px] text-zinc-500 shrink-0">#</span>
                      <input
                        type="number"
                        min={1}
                        aria-label={`Rank position ${idx + 1}`}
                        value={row.position}
                        onChange={(e) =>
                          updatePositionRewardRow(idx, 'position', Number(e.target.value))
                        }
                        className="w-12 bg-[#09090D] border border-white/10 rounded px-1.5 py-1 text-xs font-mono tabular-nums text-white focus:border-[#7C3AED] focus:outline-none"
                      />
                      <input
                        type="number"
                        min={0}
                        aria-label={`Reward for position ${row.position}`}
                        value={row.reward}
                        onChange={(e) =>
                          updatePositionRewardRow(idx, 'reward', Number(e.target.value))
                        }
                        placeholder="PKR"
                        className="flex-1 min-w-0 bg-[#09090D] border border-white/10 rounded px-2 py-1 text-xs font-mono tabular-nums text-[#EAB308] focus:border-[#7C3AED] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => removePositionRewardRow(idx)}
                        aria-label={`Remove rank ${row.position}`}
                        className="p-1 text-zinc-500 hover:text-rose-400 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {form.positionRewards.length > 0 && (
                <p className="text-[11px] font-mono text-zinc-500 truncate">
                  {form.positionRewardsFormat === 'map'
                    ? `Format: { "${form.positionRewards[0]?.position ?? 1}": ${form.positionRewards[0]?.reward ?? 0}, ... }`
                    : `Format: [{ "position": ${form.positionRewards[0]?.position ?? 1}, "reward": ${form.positionRewards[0]?.reward ?? 0} }, ...]`}
                </p>
              )}
            </div>

            <div className="sm:col-span-2 space-y-2">
              <label className={LABEL_CLASS}>Cover Image (Storage upload or URL)</label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="url"
                  value={form.imageUrl}
                  onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))}
                  placeholder="https://firebasestorage.googleapis.com/..."
                  className={`${INPUT_CLASS} flex-1`}
                />
                <label className={`${BTN_SECONDARY} cursor-pointer`}>
                  {uploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {uploadProgress}%
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      Upload Image
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploading}
                    onChange={handleImageUpload}
                  />
                </label>
              </div>
              {form.imageUrl && (
                <SafeImage
                  src={form.imageUrl}
                  alt="Preview"
                  className="h-32 w-full object-cover rounded-lg border border-white/10"
                />
              )}
            </div>

            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Match Rules</label>
              <textarea
                rows={3}
                value={form.rules}
                onChange={(e) => setForm((p) => ({ ...p, rules: e.target.value }))}
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={saving}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button type="submit" disabled={saving || uploading} className={BTN_PRIMARY}>
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {editing ? 'Save Changes' : 'Publish Tournament'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Joined Players & Set Results Modal */}
      <Modal
        open={Boolean(rosterTournament)}
        onClose={() => setRosterTournament(null)}
        title={rosterTournament ? `Joined Players · ${rosterTournament.title}` : 'Joined Players'}
        subtitle={
          rosterTournament
            ? `${roster.length} joined · ${rosterResults.filter((r) => r.published).length} results published · ${rosterTournament.mode} · ${rosterTournament.map}`
            : ''
        }
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={handleExportRoster}
              disabled={roster.length === 0}
              className={BTN_SECONDARY}
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => setRosterTournament(null)}
              className={BTN_PRIMARY}
            >
              Close
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {roster.length > 0 ? (
              <SearchInput
                value={rosterSearch}
                onChange={setRosterSearch}
                placeholder="Search joined player IGN, FF UID, team, or UID..."
                className="w-full sm:w-80"
              />
            ) : (
              <span className="text-xs text-zinc-400">
                Upload a match screenshot to auto-detect placement &amp; kills.
              </span>
            )}
            <button
              type="button"
              onClick={() => setScanModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-medium transition-colors shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Upload &amp; Auto-Detect Result
            </button>
          </div>

          {rosterLoading ? (
            <TableSkeleton rows={5} />
          ) : roster.length === 0 ? (
            <p className="text-sm text-zinc-400 py-8 text-center">
              No players have joined this tournament yet.
            </p>
          ) : filteredRoster.length === 0 ? (
            <p className="text-sm text-zinc-400 py-8 text-center">
              No joined players match &ldquo;{rosterSearch}&rdquo;.
            </p>
          ) : (
            <>
              {/* Mobile joined player cards */}
              <div className="md:hidden divide-y divide-white/5 border border-white/10 rounded-xl bg-[#09090D]">
                {filteredRoster.map((r) => {
                  const u = rosterUsers[r.userId];
                  const displayIgn = r.playerIgn || u?.freeFireIgn || u?.fullName || '—';
                  const existingResult = resultsByUserId.get(r.userId);
                  return (
                    <div key={r.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{displayIgn}</p>
                          {u?.email && (
                            <p className="text-[11px] font-mono text-[#C4B5FD] truncate">
                              {u.email}
                            </p>
                          )}
                          <p className="text-[11px] font-mono text-zinc-500 truncate">
                            FF: {r.playerFfUid || u?.freeFireUid || '—'} · {r.teamName || 'Solo'}
                          </p>
                        </div>
                        <StatusText status={r.status} />
                      </div>

                      {existingResult && (
                        <div className="flex items-center justify-between text-xs bg-[#111118] border border-white/5 rounded-lg px-2.5 py-1.5 font-mono tabular-nums">
                          <span className="text-white">
                            #{existingResult.position} · {existingResult.kills} K
                          </span>
                          <span className="text-[#EAB308] font-semibold">
                            {formatCurrency(existingResult.winningAmount)}
                          </span>
                          <span className={existingResult.published ? 'text-emerald-400' : 'text-amber-300'}>
                            {existingResult.published ? 'Paid' : 'Draft'}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2">
                        {!existingResult ? (
                          <button
                            type="button"
                            onClick={() => openSetPlayerResult(r)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-medium"
                          >
                            <Trophy className="w-3.5 h-3.5" />
                            Set Result
                          </button>
                        ) : !existingResult.published ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openSetPlayerResult(r)}
                              className="flex-1 py-2 rounded-lg border border-white/10 text-xs text-zinc-200"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setPublishTarget(existingResult)}
                              className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-[#EAB308] text-[#09090D] text-xs font-semibold"
                            >
                              <Trophy className="w-3.5 h-3.5" />
                              Publish
                            </button>
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Published
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop joined players table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] font-medium text-zinc-400">
                    <th className="py-2.5 px-3">Player</th>
                    <th className="py-2.5 px-3">FF UID</th>
                    <th className="py-2.5 px-3">Team / Teammates</th>
                    <th className="py-2.5 px-3">Registration</th>
                    <th className="py-2.5 px-3">Match Result</th>
                    <th className="py-2.5 px-3 text-right">Set Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredRoster.map((r) => {
                    const u = rosterUsers[r.userId];
                    const displayIgn = r.playerIgn || u?.freeFireIgn || u?.fullName || '—';
                    const existingResult = resultsByUserId.get(r.userId);
                    return (
                      <tr key={r.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-2.5 px-3 text-white font-medium">
                          <div>{displayIgn}</div>
                          {u?.email && (
                            <div className="text-[11px] font-mono text-[#C4B5FD] select-all">
                              {u.email}
                            </div>
                          )}
                          <div className="text-[11px] font-mono text-zinc-500">{r.userId}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-zinc-300 text-xs">
                          {r.playerFfUid || u?.freeFireUid || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-zinc-300">
                          {r.teamName ? (
                            <div>
                              <span className="font-medium text-white">{r.teamName}</span>
                              {r.teammates && r.teammates.length > 0 && (
                                <p className="text-zinc-400 mt-0.5">
                                  {r.teammates
                                    .map((m) => (typeof m === 'string' ? m : m.ign || m.name))
                                    .join(', ')}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-zinc-500">Solo</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          <StatusText status={r.status} />
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            {r.entryFee === 0 ? 'Free' : `${formatCurrency(r.entryFee)} · ${r.paymentStatus}`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          {!existingResult ? (
                            <span className="text-zinc-500">Not set</span>
                          ) : (
                            <div>
                              <span className="font-mono tabular-nums text-white font-medium">
                                #{existingResult.position} · {existingResult.kills} K
                              </span>
                              <span className="text-zinc-500"> · </span>
                              <span className="font-mono tabular-nums text-[#EAB308] font-semibold">
                                {formatCurrency(existingResult.winningAmount)}
                              </span>
                              <div className="text-[11px] mt-0.5">
                                <span
                                  className={
                                    existingResult.published
                                      ? 'text-emerald-400'
                                      : 'text-amber-300'
                                  }
                                >
                                  {existingResult.published ? 'Published & Paid' : 'Draft saved'}
                                </span>
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {!existingResult ? (
                            <button
                              type="button"
                              onClick={() => openSetPlayerResult(r)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-medium transition-colors"
                            >
                              <Trophy className="w-3.5 h-3.5" />
                              Set Result
                            </button>
                          ) : !existingResult.published ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openSetPlayerResult(r)}
                                className="px-2.5 py-1.5 rounded-lg border border-white/10 text-xs text-zinc-200 hover:bg-white/5"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setPublishTarget(existingResult)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#09090D] text-xs font-semibold transition-colors"
                              >
                                <Trophy className="w-3.5 h-3.5" />
                                Publish
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Published
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </>
          )}
        </div>
      </Modal>

      <ResultEditorModal
        open={resultModalOpen}
        onClose={() => {
          setResultModalOpen(false);
          setEditingResult(null);
          setResultSeedPlayer(null);
        }}
        tournaments={tournaments}
        initialTournamentId={rosterTournament?.id}
        initialPlayer={resultSeedPlayer}
        editing={editingResult}
        onRequestPublish={(saved) => setPublishTarget(saved)}
      />

      <ScanResultModal
        open={scanModalOpen}
        onClose={() => setScanModalOpen(false)}
        tournaments={tournaments}
        initialTournamentId={rosterTournament?.id}
      />

      <ConfirmDialog
        open={Boolean(publishTarget)}
        onClose={() => !publishing && setPublishTarget(null)}
        onConfirm={handlePublishRosterResult}
        loading={publishing}
        variant="gold"
        confirmLabel="Publish & Credit Winner"
        title={`Publish Result · ${publishTarget?.playerName || ''}`}
        description={`This atomically publishes Position #${publishTarget?.position || 0} (${
          publishTarget?.kills || 0
        } kills), credits ${formatCurrency(
          publishTarget?.winningAmount
        )} to the player wallet with an immutable transaction record, updates daily/weekly/monthly/overall leaderboards, and notifies the player.`}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        variant="danger"
        confirmLabel="Delete Tournament"
        title="Delete Tournament?"
        description={`This will permanently remove "${deleteTarget?.title || ''}" from the shared database. Existing registrations and results are not deleted automatically.`}
      />
    </div>
  );
}
