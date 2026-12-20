import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  query,
  orderBy,
  limit,
  where,
  onSnapshot,
} from 'firebase/firestore';
import { Plus, Eye, CheckCircle2, Trophy, Pencil, Users, Sparkles } from 'lucide-react';
import {
  db,
  formatCurrency,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { publishMatchResult } from '../../lib/resultsActions';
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
  ImagePreviewModal,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../ui/Primitives';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ResultEditorModal, type ResultPlayerSeed } from './ResultEditorModal';
import { ScanResultModal } from './ScanResultModal';
import type {
  MatchResult,
  Tournament,
  Registration,
} from '../../types/firestore';

export function ResultsModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [results, setResults] = useState<MatchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>('all');
  const [pubFilter, setPubFilter] = useState<'all' | 'unpublished' | 'published'>('all');
  const [search, setSearch] = useState('');

  const [joinedPlayers, setJoinedPlayers] = useState<Registration[]>([]);
  const [loadingJoined, setLoadingJoined] = useState(false);

  const [previewUrl, setPreviewUrl] = useState<{ url: string; title: string } | null>(null);
  const [publishTarget, setPublishTarget] = useState<MatchResult | null>(null);
  const [publishing, setPublishing] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [editing, setEditing] = useState<MatchResult | null>(null);
  const [seedPlayer, setSeedPlayer] = useState<ResultPlayerSeed | null>(null);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const unsubT = onSnapshot(
      query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(80)),
      (snap) => {
        setTournaments(snap.docs.map((d) => ({ ...(d.data() as Tournament), id: d.id })));
      }
    );
    const unsubR = onSnapshot(
      query(collection(db, 'results'), orderBy('updatedAt', 'desc'), limit(200)),
      (snap) => {
        setResults(snap.docs.map((d) => ({ ...(d.data() as MatchResult), id: d.id })));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast(`Failed to load results: ${parseFirestoreErrorMessage(err)}`, 'error');
      }
    );
    return () => {
      unsubT();
      unsubR();
    };
  }, [authReady, isAdmin, showToast]);

  // Whenever a specific tournament is selected, live-load all joined players for quick result entry
  useEffect(() => {
    if (!authReady || !isAdmin || selectedTournamentId === 'all') {
      setJoinedPlayers([]);
      setLoadingJoined(false);
      return;
    }
    setLoadingJoined(true);
    const unsub = onSnapshot(
      query(
        collection(db, 'registrations'),
        where('tournamentId', '==', selectedTournamentId),
        limit(200)
      ),
      (snap) => {
        setJoinedPlayers(snap.docs.map((d) => ({ ...(d.data() as Registration), id: d.id })));
        setLoadingJoined(false);
      },
      (err) => {
        setLoadingJoined(false);
        showToast(`Failed to load joined players: ${parseFirestoreErrorMessage(err)}`, 'error');
      }
    );
    return unsub;
  }, [authReady, isAdmin, selectedTournamentId, showToast]);

  const openCreate = () => {
    setEditing(null);
    setSeedPlayer(null);
    setFormOpen(true);
  };

  const openEdit = (r: MatchResult) => {
    setEditing(r);
    setSeedPlayer(null);
    setFormOpen(true);
  };

  const openForJoinedPlayer = (reg: Registration) => {
    const existing = results.find(
      (r) => r.tournamentId === reg.tournamentId && r.userId === reg.userId
    );
    if (existing) {
      openEdit(existing);
      return;
    }
    setEditing(null);
    setSeedPlayer({
      userId: reg.userId,
      playerName: reg.playerIgn || reg.teamName || reg.userId,
      freeFireIgn: reg.playerIgn || '',
    });
    setFormOpen(true);
  };

  const handlePublishAndCredit = async () => {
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

  const filteredJoinedPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return joinedPlayers.filter((r) => {
      if (!q) return true;
      return (
        (r.playerIgn || '').toLowerCase().includes(q) ||
        (r.playerFfUid || '').toLowerCase().includes(q) ||
        (r.teamName || '').toLowerCase().includes(q) ||
        r.userId.toLowerCase().includes(q)
      );
    });
  }, [joinedPlayers, search]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return results.filter((r) => {
      if (selectedTournamentId !== 'all' && r.tournamentId !== selectedTournamentId) return false;
      if (pubFilter === 'published' && !r.published) return false;
      if (pubFilter === 'unpublished' && r.published) return false;
      if (!q) return true;
      return (
        r.playerName.toLowerCase().includes(q) ||
        (r.freeFireIgn || '').toLowerCase().includes(q) ||
        (r.tournamentTitle || '').toLowerCase().includes(q) ||
        r.userId.toLowerCase().includes(q)
      );
    });
  }, [results, selectedTournamentId, pubFilter, search]);

  const counts = useMemo(
    () => ({
      all: results.length,
      unpublished: results.filter((r) => !r.published).length,
      published: results.filter((r) => r.published).length,
    }),
    [results]
  );

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId]
  );

  return (
    <div>
      <PageHeader
        title="Results & Winnings"
        description="Upload a tournament result screenshot to auto-detect UID, placement, and kills, or select joined players manually."
        actions={
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button type="button" onClick={() => setScanOpen(true)} className={`${BTN_SECONDARY} flex-1 sm:flex-none`}>
              <Sparkles className="w-4 h-4 text-[#A78BFA]" />
              Auto-Detect
            </button>
            <button type="button" onClick={openCreate} className={`${BTN_PRIMARY} flex-1 sm:flex-none`}>
              <Plus className="w-4 h-4" />
              Add Result
            </button>
          </div>
        }
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 mb-5">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3">
          <FilterTabs
            value={pubFilter}
            onChange={setPubFilter}
            options={[
              { value: 'all', label: 'All', count: counts.all },
              { value: 'unpublished', label: 'Draft / Review', count: counts.unpublished },
              { value: 'published', label: 'Published', count: counts.published },
            ]}
          />
          <select
            value={selectedTournamentId}
            onChange={(e) => setSelectedTournamentId(e.target.value)}
            aria-label="Select tournament"
            className="w-full sm:w-auto h-10 sm:h-9 rounded-lg bg-[#111118] border border-white/10 px-3 text-base sm:text-xs text-zinc-200 focus:border-[#7C3AED] focus:outline-none sm:max-w-[280px]"
          >
            <option value="all">All Tournaments</option>
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search player, IGN, or match..."
          className="w-full lg:w-72"
        />
      </div>

      {/* Joined Players Roster for Selected Tournament */}
      {selectedTournamentId !== 'all' && (
        <div className="mb-6 bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#A78BFA]" />
              <h2 className="font-display text-lg font-bold text-white">
                Joined Players{selectedTournament ? ` · ${selectedTournament.title}` : ''}
              </h2>
              <span className="font-mono tabular-nums text-xs text-zinc-400">
                ({joinedPlayers.length})
              </span>
            </div>
            <span className="text-xs text-zinc-400">
              Select any player to set or publish their match result
            </span>
          </div>

          {loadingJoined ? (
            <div className="p-4">
              <TableSkeleton rows={3} />
            </div>
          ) : filteredJoinedPlayers.length === 0 ? (
            <p className="text-xs text-zinc-500 px-4 py-6 text-center">
              {joinedPlayers.length === 0
                ? 'No players have joined this tournament yet.'
                : 'No joined players match your search.'}
            </p>
          ) : (
            <>
              {/* Mobile joined player cards */}
              <div className="md:hidden divide-y divide-white/5">
                {filteredJoinedPlayers.map((reg) => {
                  const existing = results.find(
                    (r) => r.tournamentId === reg.tournamentId && r.userId === reg.userId
                  );
                  return (
                    <div key={reg.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">
                            {reg.playerIgn || reg.teamName || reg.userId}
                          </p>
                          <p className="text-[11px] font-mono text-zinc-500 truncate">
                            FF: {reg.playerFfUid || '—'} · {reg.teamName || 'Solo'}
                          </p>
                        </div>
                        {existing ? (
                          <span className="font-mono tabular-nums text-xs font-semibold text-[#EAB308] shrink-0">
                            {formatCurrency(existing.winningAmount)}
                          </span>
                        ) : (
                          <span className="text-xs text-zinc-500 shrink-0">Not set</span>
                        )}
                      </div>

                      {existing && (
                        <p className="text-xs font-mono tabular-nums text-zinc-300">
                          #{existing.position} · {existing.kills} K{' '}
                          <span className={existing.published ? 'text-emerald-400' : 'text-amber-300'}>
                            ({existing.published ? 'Published' : 'Draft'})
                          </span>
                        </p>
                      )}

                      <div className="flex items-center gap-2">
                        {!existing ? (
                          <button
                            type="button"
                            onClick={() => openForJoinedPlayer(reg)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#7C3AED] text-white text-xs font-medium"
                          >
                            <Trophy className="w-3.5 h-3.5" />
                            Set Result
                          </button>
                        ) : !existing.published ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(existing)}
                              className="flex-1 py-2 rounded-lg border border-white/10 text-xs text-zinc-200"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setPublishTarget(existing)}
                              className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-[#EAB308] text-[#09090D] text-xs font-semibold"
                            >
                              <Trophy className="w-3.5 h-3.5" />
                              Publish
                            </button>
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Done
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
                    <th className="py-2.5 px-4">Player</th>
                    <th className="py-2.5 px-4">FF UID</th>
                    <th className="py-2.5 px-4">Team</th>
                    <th className="py-2.5 px-4">Result Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredJoinedPlayers.map((reg) => {
                    const existing = results.find(
                      (r) => r.tournamentId === reg.tournamentId && r.userId === reg.userId
                    );
                    return (
                      <tr key={reg.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-2.5 px-4">
                          <p className="font-medium text-white">
                            {reg.playerIgn || reg.teamName || reg.userId}
                          </p>
                          <p className="text-[11px] font-mono text-zinc-500">{reg.userId}</p>
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-zinc-300">
                          {reg.playerFfUid || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-zinc-300">
                          {reg.teamName || <span className="text-zinc-500">Solo</span>}
                        </td>
                        <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                          {!existing ? (
                            <span className="text-zinc-500">Not set</span>
                          ) : (
                            <span className="font-mono tabular-nums">
                              <span className="text-white">
                                #{existing.position} · {existing.kills} K
                              </span>
                              <span className="text-zinc-500"> · </span>
                              <span className="text-[#EAB308] font-semibold">
                                {formatCurrency(existing.winningAmount)}
                              </span>
                              <span
                                className={`ml-2 ${
                                  existing.published ? 'text-emerald-400' : 'text-amber-300'
                                }`}
                              >
                                ({existing.published ? 'Published' : 'Draft'})
                              </span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {!existing ? (
                            <button
                              type="button"
                              onClick={() => openForJoinedPlayer(reg)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-medium transition-colors"
                            >
                              <Trophy className="w-3.5 h-3.5" />
                              Set Result
                            </button>
                          ) : !existing.published ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEdit(existing)}
                                className="px-2.5 py-1.5 rounded-lg border border-white/10 text-xs text-zinc-200 hover:bg-white/5"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setPublishTarget(existing)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#09090D] text-xs font-semibold transition-colors"
                              >
                                <Trophy className="w-3.5 h-3.5" />
                                Publish
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Done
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
      )}

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No match results found"
          description="Select a tournament above to set results for joined players, or click Add Result."
          action={
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              Record First Result
            </button>
          }
        />
      ) : (
        <div className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
          {/* Mobile match results cards */}
          <div className="md:hidden divide-y divide-white/5">
            {filtered.map((r) => (
              <div key={r.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-white truncate">{r.playerName}</p>
                    <p className="text-xs text-zinc-400 truncate">
                      {r.tournamentTitle || r.tournamentId}
                    </p>
                  </div>
                  <p className="font-mono tabular-nums text-base font-semibold text-[#EAB308] shrink-0">
                    {formatCurrency(r.winningAmount)}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono tabular-nums text-zinc-200">
                    #{r.position} · <span className="text-[#A78BFA]">{r.kills} K</span>
                  </span>
                  <StatusText status={r.outcome} />
                  {r.screenshotUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewUrl({
                          url: r.screenshotUrl!,
                          title: `Result Proof · ${r.playerName}`,
                        })
                      }
                      className="inline-flex items-center gap-1 text-[#A78BFA]"
                    >
                      <Eye className="w-3.5 h-3.5" /> Proof
                    </button>
                  )}
                </div>

                {!r.published ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(r)}
                      className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-white/10 text-xs text-zinc-200"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setPublishTarget(r)}
                      className="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#EAB308] text-[#09090D] text-xs font-semibold"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      Publish
                    </button>
                  </div>
                ) : (
                  <p className="inline-flex items-center gap-1 text-xs text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Published &amp; Paid
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Desktop match results table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-medium text-zinc-400">
                  <th className="py-3 px-4">Player</th>
                  <th className="py-3 px-4">Tournament</th>
                  <th className="py-3 px-4 text-right">Pos / Kills</th>
                  <th className="py-3 px-4">Proof</th>
                  <th className="py-3 px-4 text-right">Winning</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{r.playerName}</p>
                      <p className="text-xs text-zinc-400">
                        {r.freeFireIgn ? `IGN: ${r.freeFireIgn}` : r.userId}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-zinc-300 max-w-[220px] truncate">
                      {r.tournamentTitle || r.tournamentId}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-white">#{r.position}</span>
                      <span className="text-zinc-500"> · </span>
                      <span className="text-[#A78BFA]">{r.kills} K</span>
                    </td>
                    <td className="py-3 px-4">
                      {r.screenshotUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewUrl({
                              url: r.screenshotUrl!,
                              title: `Result Proof · ${r.playerName}`,
                            })
                          }
                          className="inline-flex items-center gap-1.5 text-xs text-[#A78BFA] hover:text-white"
                        >
                          <SafeImage
                            src={r.screenshotUrl}
                            alt="Match result proof"
                            className="w-10 h-8 rounded border border-white/10 object-cover"
                          />
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-xs text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#EAB308] whitespace-nowrap">
                      {formatCurrency(r.winningAmount)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusText status={r.outcome} />
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        {r.published ? 'Published & Paid' : 'Pending Review'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {!r.published && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(r)}
                              title="Edit Result"
                              className="p-1.5 rounded-lg border border-white/10 text-zinc-300 hover:text-white hover:bg-white/5"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPublishTarget(r)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#09090D] text-xs font-semibold transition-colors"
                            >
                              <Trophy className="w-3.5 h-3.5" />
                              Publish
                            </button>
                          </>
                        )}
                        {r.published && (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Done
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ResultEditorModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
          setSeedPlayer(null);
        }}
        tournaments={tournaments}
        initialTournamentId={
          selectedTournamentId !== 'all' ? selectedTournamentId : undefined
        }
        initialPlayer={seedPlayer}
        editing={editing}
        onRequestPublish={(saved) => setPublishTarget(saved)}
      />

      <ScanResultModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        tournaments={tournaments}
        initialTournamentId={
          selectedTournamentId !== 'all' ? selectedTournamentId : undefined
        }
      />

      <ImagePreviewModal
        url={previewUrl?.url || null}
        title={previewUrl?.title}
        onClose={() => setPreviewUrl(null)}
      />

      <ConfirmDialog
        open={Boolean(publishTarget)}
        onClose={() => !publishing && setPublishTarget(null)}
        onConfirm={handlePublishAndCredit}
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
    </div>
  );
}
