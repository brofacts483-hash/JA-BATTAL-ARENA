import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  where,
  getDocs,
  onSnapshot,
  updateDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Eye,
  ShieldBan,
  ShieldCheck,
  Award,
  Plus,
  X,
  Check,
  Loader2,
  Mail,
  Copy,
} from 'lucide-react';
import {
  db,
  makeSafeId,
  buildAuditLogPayload,
  writeAuditLog,
  formatCurrency,
  formatTimestamp,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import {
  PRESET_BADGES,
  MAX_PLAYER_BADGES,
  MAX_BADGE_LABEL_LENGTH,
  V_BADGE_IMAGE_URL,
  PRO_BADGE_IMAGE_URL,
  hasVBadge,
  isVBadge,
  hasProBadge,
  isProBadge,
  getBadgeMeta,
  normalizeBadges,
} from '../../lib/badges';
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
  BTN_GOLD,
  BTN_DANGER,
} from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type {
  UserProfile,
  AccountStatus,
  WalletTransaction,
  Registration,
} from '../../types/firestore';

export function PlayersModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [players, setPlayers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');
  const [search, setSearch] = useState('');

  const [detailPlayer, setDetailPlayer] = useState<UserProfile | null>(null);
  const [playerTxs, setPlayerTxs] = useState<WalletTransaction[]>([]);
  const [playerRegs, setPlayerRegs] = useState<Registration[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const [statusTarget, setStatusTarget] = useState<{
    player: UserProfile;
    nextStatus: AccountStatus;
  } | null>(null);
  const [updating, setUpdating] = useState(false);
  const [copiedEmailUid, setCopiedEmailUid] = useState<string | null>(null);

  const handleCopyEmail = (uid: string, email?: string) => {
    if (!email) return;
    navigator.clipboard?.writeText(email).then(
      () => {
        setCopiedEmailUid(uid);
        showToast(`Copied email: ${email}`, 'success');
        window.setTimeout(() => {
          setCopiedEmailUid((prev) => (prev === uid ? null : prev));
        }, 1800);
      },
      () => {
        showToast('Could not copy email to clipboard.', 'error');
      }
    );
  };

  // Badge management state
  const [badgePlayer, setBadgePlayer] = useState<UserProfile | null>(null);
  const [selectedBadges, setSelectedBadges] = useState<string[]>([]);
  const [customBadge, setCustomBadge] = useState('');
  const [notifyPlayerOnBadge, setNotifyPlayerOnBadge] = useState(true);
  const [savingBadges, setSavingBadges] = useState(false);
  const [togglingBadgeKey, setTogglingBadgeKey] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setPlayers(
          snap.docs.map((d) => {
            const data = d.data() as UserProfile;
            return {
              ...data,
              uid: d.id,
              badges: normalizeBadges(data.badges),
            };
          })
        );
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast(`Failed to load players: ${parseFirestoreErrorMessage(err)}`, 'error');
      }
    );
    return unsub;
  }, [authReady, isAdmin, showToast]);

  const counts = useMemo(
    () => ({
      all: players.length,
      active: players.filter((p) => p.accountStatus === 'active').length,
      suspended: players.filter((p) => p.accountStatus === 'suspended').length,
      banned: players.filter((p) => p.accountStatus === 'banned').length,
    }),
    [players]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players.filter((p) => {
      if (statusFilter !== 'all' && p.accountStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        (p.fullName || '').toLowerCase().includes(q) ||
        (p.username || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        (p.freeFireIgn || '').toLowerCase().includes(q) ||
        (p.freeFireUid || '').toLowerCase().includes(q) ||
        (p.badges || []).some((b) => b.toLowerCase().includes(q)) ||
        p.uid.toLowerCase().includes(q)
      );
    });
  }, [players, statusFilter, search]);

  const openDetail = async (player: UserProfile) => {
    setDetailPlayer(player);
    setPlayerTxs([]);
    setPlayerRegs([]);
    setDetailLoading(true);
    try {
      const [txSnap, regSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'transactions'),
            where('userId', '==', player.uid),
            orderBy('createdAt', 'desc'),
            limit(30)
          )
        ),
        getDocs(
          query(collection(db, 'registrations'), where('userId', '==', player.uid), limit(30))
        ),
      ]);
      setPlayerTxs(txSnap.docs.map((d) => ({ ...(d.data() as WalletTransaction), id: d.id })));
      setPlayerRegs(regSnap.docs.map((d) => ({ ...(d.data() as Registration), id: d.id })));
    } catch (err) {
      showToast(`Could not load player history: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const openBadgesModal = (player: UserProfile) => {
    setBadgePlayer(player);
    setSelectedBadges(normalizeBadges(player.badges));
    setCustomBadge('');
    setNotifyPlayerOnBadge(true);
  };

  const togglePresetBadge = (label: string) => {
    setSelectedBadges((prev) => {
      const exists = prev.some((b) => b.toLowerCase() === label.toLowerCase());
      if (exists) {
        return prev.filter((b) => b.toLowerCase() !== label.toLowerCase());
      }
      if (prev.length >= MAX_PLAYER_BADGES) {
        showToast(`Maximum ${MAX_PLAYER_BADGES} badges per player.`, 'error');
        return prev;
      }
      return [...prev, label];
    });
  };

  const handleAddCustomBadge = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = customBadge.trim().slice(0, MAX_BADGE_LABEL_LENGTH);
    if (!trimmed) return;
    if (selectedBadges.some((b) => b.toLowerCase() === trimmed.toLowerCase())) {
      showToast('Player already has this badge.', 'info');
      setCustomBadge('');
      return;
    }
    if (selectedBadges.length >= MAX_PLAYER_BADGES) {
      showToast(`Maximum ${MAX_PLAYER_BADGES} badges per player.`, 'error');
      return;
    }
    setSelectedBadges((prev) => [...prev, trimmed]);
    setCustomBadge('');
  };

  const handleRemoveBadge = (badge: string) => {
    setSelectedBadges((prev) => prev.filter((b) => b !== badge));
  };

  const persistBadgesForPlayer = async (
    player: UserProfile,
    nextRawBadges: string[],
    notifyOnNew: boolean
  ) => {
    const prevBadges = normalizeBadges(player.badges);
    const nextBadges = normalizeBadges(nextRawBadges);
    const prevLower = new Set(prevBadges.map((b) => b.toLowerCase()));
    const newlyAdded = nextBadges.filter((b) => !prevLower.has(b.toLowerCase()));

    const batch = writeBatch(db);
    batch.update(doc(db, 'users', player.uid), {
      badges: nextBadges,
      updatedAt: serverTimestamp(),
    });

    if (notifyOnNew && newlyAdded.length > 0) {
      const notifId = makeSafeId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: player.uid,
        title: newlyAdded.length === 1 ? 'New Badge Awarded!' : 'New Badges Awarded!',
        message: `Congratulations! An admin awarded you: ${newlyAdded.join(', ')}.`,
        type: 'general',
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }

    const audit = buildAuditLogPayload(
      `Updated badges for ${player.fullName || player.email}: [${nextBadges.join(', ') || 'none'}]`,
      `users/${player.uid}`
    );
    batch.set(doc(db, 'auditLogs', audit.id), audit.data);

    await batch.commit();

    if (detailPlayer?.uid === player.uid) {
      setDetailPlayer({ ...detailPlayer, badges: nextBadges });
    }
    return { nextBadges, newlyAdded };
  };

  const handleSaveBadges = async () => {
    if (!badgePlayer) return;
    setSavingBadges(true);
    try {
      const { newlyAdded } = await persistBadgesForPlayer(
        badgePlayer,
        selectedBadges,
        notifyPlayerOnBadge
      );
      showToast(
        newlyAdded.length > 0
          ? `Awarded ${newlyAdded.join(', ')} to ${badgePlayer.fullName || badgePlayer.username}.`
          : 'Player badges updated.',
        'success'
      );
      setBadgePlayer(null);
    } catch (err) {
      showToast(
        `Failed to save badges: ${parseFirestoreErrorMessage(err)}. Check that firestore.rules allows updating "badges" on users/{uid}.`,
        'error'
      );
    } finally {
      setSavingBadges(false);
    }
  };

  const handleToggleSpecialBadge = async (
    player: UserProfile,
    kind: 'v' | 'pro'
  ) => {
    const label = kind === 'v' ? 'V Badge' : 'Pro Badge';
    const checkFn = kind === 'v' ? isVBadge : isProBadge;
    const hasFn = kind === 'v' ? hasVBadge : hasProBadge;
    const key = `${player.uid}:${kind}`;

    setTogglingBadgeKey(key);
    try {
      const current = normalizeBadges(player.badges);
      const alreadyHas = hasFn(current);
      if (!alreadyHas && current.length >= MAX_PLAYER_BADGES) {
        showToast(`Maximum ${MAX_PLAYER_BADGES} badges per player.`, 'error');
        return;
      }
      const next = alreadyHas
        ? current.filter((b) => !checkFn(b))
        : [label, ...current];
      await persistBadgesForPlayer(player, next, !alreadyHas);
      showToast(
        alreadyHas
          ? `Removed ${label} from ${player.fullName || player.username}.`
          : `${label} applied to ${player.fullName || player.username}'s profile.`,
        'success'
      );
    } catch (err) {
      showToast(
        `Failed to update ${label}: ${parseFirestoreErrorMessage(err)}`,
        'error'
      );
    } finally {
      setTogglingBadgeKey(null);
    }
  };

  const handleChangeStatus = async (note: string) => {
    if (!statusTarget) return;
    const { player, nextStatus } = statusTarget;
    setUpdating(true);
    try {
      await updateDoc(doc(db, 'users', player.uid), {
        accountStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog(
        `Set accountStatus of ${player.fullName || player.email} to ${nextStatus}${
          note ? ` (${note})` : ''
        }`,
        `users/${player.uid}`
      );
      if (detailPlayer?.uid === player.uid) {
        setDetailPlayer({ ...detailPlayer, accountStatus: nextStatus });
      }
      showToast(`Player account set to ${nextStatus}.`, 'success');
      setStatusTarget(null);
    } catch (err) {
      showToast(`Update failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Players Directory"
        description="Search registered players, award profile badges, inspect wallet and match history, and manage account status."
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
        <FilterTabs
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: 'All', count: counts.all },
            { value: 'active', label: 'Active', count: counts.active },
            { value: 'suspended', label: 'Suspended', count: counts.suspended },
            { value: 'banned', label: 'Banned', count: counts.banned },
          ]}
        />
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search name, Gmail, IGN, FF UID, badge..."
          className="w-full md:w-80"
        />
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No players found"
          description="No registered player profiles match your current search or status filter."
        />
      ) : (
        <div className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-white/5">
            {filtered.map((p) => {
              const pBadges = normalizeBadges(p.badges);
              return (
                <div key={p.uid} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        {p.photoUrl ? (
                          <SafeImage
                            src={p.photoUrl}
                            alt={p.fullName}
                            className="w-11 h-11 rounded-full object-cover border border-white/10"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-[#7C3AED]/15 border border-[#7C3AED]/30 flex items-center justify-center text-sm font-semibold text-[#A78BFA]">
                            {(p.fullName || p.email || 'P').charAt(0).toUpperCase()}
                          </div>
                        )}
                        {hasVBadge(pBadges) && (
                          <img
                            src={V_BADGE_IMAGE_URL}
                            alt="V Badge"
                            className="w-5 h-5 object-contain absolute -bottom-1 -right-1 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none"
                          />
                        )}
                        {hasProBadge(pBadges) && (
                          <img
                            src={PRO_BADGE_IMAGE_URL}
                            alt="Pro Badge"
                            className={`w-5 h-5 object-contain absolute right-[-4px] drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none ${
                              hasVBadge(pBadges) ? '-top-1' : '-bottom-1'
                            }`}
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="font-medium text-white truncate">
                            {p.fullName || p.username || 'Unnamed'}
                          </p>
                          {hasVBadge(pBadges) && (
                            <img src={V_BADGE_IMAGE_URL} alt="V Badge" className="w-4 h-4 object-contain shrink-0" />
                          )}
                          {hasProBadge(pBadges) && (
                            <img src={PRO_BADGE_IMAGE_URL} alt="Pro Badge" className="w-4 h-4 object-contain shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {p.freeFireIgn || 'No IGN'}
                          {p.freeFireUid ? ` · FF ${p.freeFireUid}` : ''}
                        </p>
                      </div>
                    </div>
                    <StatusText status={p.accountStatus} />
                  </div>

                  {/* Player Gmail row */}
                  <div className="flex items-center justify-between gap-2 bg-[#09090D] border border-white/5 rounded-lg px-2.5 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                      <span className="font-mono text-zinc-200 truncate">
                        {p.email || '—'}
                      </span>
                    </div>
                    {p.email && (
                      <button
                        type="button"
                        onClick={() => handleCopyEmail(p.uid, p.email)}
                        aria-label={`Copy email for ${p.fullName || p.email}`}
                        className="inline-flex items-center gap-1 text-[11px] text-[#EAB308] hover:text-white shrink-0 px-1.5 py-0.5 rounded"
                      >
                        {copiedEmailUid === p.uid ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedEmailUid === p.uid ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs bg-[#09090D] border border-white/5 rounded-lg p-2.5">
                    <div>
                      <p className="text-[10px] text-zinc-500">Wallet</p>
                      <p className="font-mono tabular-nums font-medium text-white mt-0.5">
                        {formatCurrency(p.walletBalance)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-zinc-500">Earnings</p>
                      <p className="font-mono tabular-nums font-semibold text-[#EAB308] mt-0.5">
                        {formatCurrency(p.totalEarnings)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-zinc-500">Matches / Wins</p>
                      <p className="font-mono tabular-nums text-zinc-200 mt-0.5">
                        {p.totalMatches || 0} / <span className="text-emerald-400">{p.totalWins || 0}</span>
                      </p>
                    </div>
                  </div>

                  {pBadges.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      {pBadges.slice(0, 4).map((b) => {
                        const meta = getBadgeMeta(b);
                        const Icon = meta.icon;
                        return (
                          <span key={b} className={`inline-flex items-center gap-1 font-medium ${meta.colorClass}`}>
                            {meta.imageUrl ? (
                              <img src={meta.imageUrl} alt={meta.label} className="w-4 h-4 object-contain shrink-0" />
                            ) : (
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                            )}
                            {meta.label}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => openBadgesModal(p)}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-[#EAB308]/35 bg-[#EAB308]/10 text-xs font-medium text-[#FDE047]"
                    >
                      <Award className="w-3.5 h-3.5" />
                      Badges
                    </button>
                    <button
                      type="button"
                      onClick={() => openDetail(p)}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-white/10 text-xs text-zinc-200"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      History
                    </button>
                    {p.accountStatus === 'active' ? (
                      <button
                        type="button"
                        onClick={() => setStatusTarget({ player: p, nextStatus: 'banned' })}
                        className={`${BTN_DANGER} justify-center px-2.5`}
                      >
                        <ShieldBan className="w-3.5 h-3.5" />
                        Ban
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setStatusTarget({ player: p, nextStatus: 'active' })}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-medium"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Unblock
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-medium text-zinc-400">
                  <th className="py-3 px-4">Player</th>
                  <th className="py-3 px-4">Gmail / Email</th>
                  <th className="py-3 px-4">Free Fire</th>
                  <th className="py-3 px-4">Badges</th>
                  <th className="py-3 px-4 text-right">Wallet</th>
                  <th className="py-3 px-4 text-right">Matches / Wins</th>
                  <th className="py-3 px-4 text-right">Earnings</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((p) => {
                  const pBadges = normalizeBadges(p.badges);
                  return (
                    <tr key={p.uid} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3 min-w-[180px]">
                          <div className="relative shrink-0">
                            {p.photoUrl ? (
                              <SafeImage
                                src={p.photoUrl}
                                alt={p.fullName}
                                className="w-9 h-9 rounded-full object-cover border border-white/10"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-[#7C3AED]/15 border border-[#7C3AED]/30 flex items-center justify-center text-xs font-semibold text-[#A78BFA]">
                                {(p.fullName || p.email || 'P').charAt(0).toUpperCase()}
                              </div>
                            )}
                            {hasVBadge(pBadges) && (
                              <img
                                src={V_BADGE_IMAGE_URL}
                                alt="V Badge"
                                title="V Badge"
                                className="w-5 h-5 object-contain absolute -bottom-1 -right-1 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none"
                              />
                            )}
                            {hasProBadge(pBadges) && (
                              <img
                                src={PRO_BADGE_IMAGE_URL}
                                alt="Pro Badge"
                                title="Pro Badge"
                                className={`w-5 h-5 object-contain absolute right-[-4px] drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none ${
                                  hasVBadge(pBadges) ? '-top-1' : '-bottom-1'
                                }`}
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="font-medium text-white truncate max-w-[165px]">
                                {p.fullName || p.username || 'Unnamed'}
                              </p>
                              {hasVBadge(pBadges) && (
                                <img
                                  src={V_BADGE_IMAGE_URL}
                                  alt="V Badge"
                                  className="w-4 h-4 object-contain shrink-0"
                                />
                              )}
                              {hasProBadge(pBadges) && (
                                <img
                                  src={PRO_BADGE_IMAGE_URL}
                                  alt="Pro Badge"
                                  className="w-4 h-4 object-contain shrink-0"
                                />
                              )}
                            </div>
                            {p.username && (
                              <p className="text-[11px] text-zinc-500 truncate max-w-[165px]">
                                @{p.username}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs">
                        {p.email ? (
                          <div className="flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                            <span className="font-mono text-zinc-200 select-all">{p.email}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyEmail(p.uid, p.email)}
                              aria-label={`Copy email for ${p.fullName || p.email}`}
                              title="Copy Gmail"
                              className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                            >
                              {copiedEmailUid === p.uid ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-zinc-500">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs">
                        <div className="text-zinc-200">{p.freeFireIgn || '—'}</div>
                        <div className="font-mono tabular-nums text-zinc-500 mt-0.5">
                          {p.freeFireUid || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 min-w-[150px]">
                        {pBadges.length === 0 ? (
                          <span className="text-xs text-zinc-600">—</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                            {pBadges.slice(0, 3).map((b) => {
                              const meta = getBadgeMeta(b);
                              const Icon = meta.icon;
                              return (
                                <span
                                  key={b}
                                  className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${meta.colorClass}`}
                                >
                                  {meta.imageUrl ? (
                                    <img
                                      src={meta.imageUrl}
                                      alt={meta.label}
                                      className="w-4 h-4 object-contain shrink-0"
                                    />
                                  ) : (
                                    <Icon className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  {meta.label}
                                </span>
                              );
                            })}
                            {pBadges.length > 3 && (
                              <span className="font-mono text-[11px] text-zinc-500">
                                +{pBadges.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-sm font-medium text-white whitespace-nowrap">
                        {formatCurrency(p.walletBalance)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-zinc-300 whitespace-nowrap">
                        {p.totalMatches || 0} /{' '}
                        <span className="text-emerald-400">{p.totalWins || 0}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-[#EAB308] whitespace-nowrap">
                        {formatCurrency(p.totalEarnings)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusText status={p.accountStatus} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openBadgesModal(p)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#EAB308]/35 bg-[#EAB308]/10 text-xs font-medium text-[#FDE047] hover:bg-[#EAB308]/20 transition-colors"
                          >
                            <Award className="w-3.5 h-3.5" />
                            Badges
                          </button>
                          <button
                            type="button"
                            onClick={() => openDetail(p)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/10 text-xs text-zinc-200 hover:bg-white/5"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            History
                          </button>
                          {p.accountStatus === 'active' ? (
                            <button
                              type="button"
                              onClick={() => setStatusTarget({ player: p, nextStatus: 'banned' })}
                              className={BTN_DANGER}
                            >
                              <ShieldBan className="w-3.5 h-3.5" />
                              Ban
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setStatusTarget({ player: p, nextStatus: 'active' })}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Unblock
                            </button>
                          )}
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

      {/* Award / Manage Player Badges Modal */}
      <Modal
        open={Boolean(badgePlayer)}
        onClose={() => !savingBadges && setBadgePlayer(null)}
        title={`Manage Badges · ${badgePlayer?.fullName || badgePlayer?.username || 'Player'}`}
        subtitle={`Select preset honors or add a custom badge (${selectedBadges.length}/${MAX_PLAYER_BADGES}). Stored at users/{uid}.badges.`}
        size="lg"
        footer={
          <>
            <button
              type="button"
              disabled={savingBadges}
              onClick={() => setBadgePlayer(null)}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingBadges}
              onClick={handleSaveBadges}
              className={BTN_GOLD}
            >
              {savingBadges ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Award className="w-4 h-4" />
              )}
              Save Badges
            </button>
          </>
        }
      >
        {badgePlayer && (
          <div className="space-y-6">
            {/* Currently assigned badges */}
            <div>
              <p className={LABEL_CLASS}>Assigned to Player</p>
              {selectedBadges.length === 0 ? (
                <p className="text-xs text-zinc-500 py-2">
                  No badges assigned yet. Choose presets below or type a custom badge.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {selectedBadges.map((b) => {
                    const meta = getBadgeMeta(b);
                    const Icon = meta.icon;
                    return (
                      <button
                        key={b}
                        type="button"
                        onClick={() => handleRemoveBadge(b)}
                        title="Click to remove badge"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090D] border border-white/15 hover:border-rose-500/40 text-xs transition-colors group"
                      >
                        {meta.imageUrl ? (
                          <img
                            src={meta.imageUrl}
                            alt={meta.label}
                            className="w-5 h-5 object-contain shrink-0"
                          />
                        ) : (
                          <Icon className={`w-3.5 h-3.5 ${meta.colorClass}`} />
                        )}
                        <span className="text-white font-medium">{meta.label}</span>
                        <X className="w-3.5 h-3.5 text-zinc-500 group-hover:text-rose-400" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Preset catalog */}
            <div>
              <p className={LABEL_CLASS}>Preset Esports Badges</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PRESET_BADGES.map((preset) => {
                  const Icon = preset.icon;
                  const active = selectedBadges.some(
                    (b) => b.toLowerCase() === preset.label.toLowerCase()
                  );
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => togglePresetBadge(preset.label)}
                      className={`text-left flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border transition-colors ${
                        active
                          ? 'bg-[#7C3AED]/15 border-[#7C3AED]/60 text-white'
                          : preset.imageUrl
                          ? 'bg-[#09090D] border-[#EAB308]/35 hover:border-[#EAB308]/70 text-zinc-200'
                          : 'bg-[#09090D] border-white/10 hover:border-white/25 text-zinc-300'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {preset.imageUrl ? (
                          <img
                            src={preset.imageUrl}
                            alt={preset.label}
                            className="w-8 h-8 object-contain shrink-0"
                          />
                        ) : (
                          <Icon className={`w-4 h-4 shrink-0 ${preset.colorClass}`} />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {preset.label}
                          </p>
                          <p className="text-[11px] text-zinc-500 truncate">{preset.description}</p>
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 text-[#A78BFA] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom badge input */}
            <form onSubmit={handleAddCustomBadge} className="space-y-1.5">
              <label className={LABEL_CLASS}>Add Custom Badge (max {MAX_BADGE_LABEL_LENGTH} chars)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={MAX_BADGE_LABEL_LENGTH}
                  value={customBadge}
                  onChange={(e) => setCustomBadge(e.target.value)}
                  placeholder="e.g. Season 1 Legend"
                  className={`${INPUT_CLASS} flex-1`}
                />
                <button
                  type="submit"
                  disabled={!customBadge.trim()}
                  className={BTN_SECONDARY}
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </div>
            </form>

            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyPlayerOnBadge}
                onChange={(e) => setNotifyPlayerOnBadge(e.target.checked)}
                className="accent-[#7C3AED] w-4 h-4"
              />
              Send in-app notification to player when new badges are awarded
            </label>
          </div>
        )}
      </Modal>

      {/* Player Detail Modal */}
      <Modal
        open={Boolean(detailPlayer)}
        onClose={() => setDetailPlayer(null)}
        title={detailPlayer?.fullName || detailPlayer?.username || 'Player Details'}
        subtitle={detailPlayer ? `${detailPlayer.email} · UID: ${detailPlayer.uid}` : ''}
        size="xl"
        footer={
          detailPlayer && (
            <>
              <button
                type="button"
                onClick={() => openBadgesModal(detailPlayer)}
                className={BTN_GOLD}
              >
                <Award className="w-4 h-4" />
                Manage Badges
              </button>
              {detailPlayer.accountStatus === 'active' ? (
                <button
                  type="button"
                  onClick={() => setStatusTarget({ player: detailPlayer, nextStatus: 'suspended' })}
                  className={BTN_DANGER}
                >
                  Suspend Account
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setStatusTarget({ player: detailPlayer, nextStatus: 'active' })}
                  className={BTN_PRIMARY}
                >
                  Restore Active
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailPlayer(null)}
                className="px-4 py-2 rounded-lg border border-white/10 text-sm text-zinc-200 hover:bg-white/5"
              >
                Close
              </button>
            </>
          )
        }
      >
        {detailPlayer && (
          <div className="space-y-6">
            {/* Player Profile Banner with V Badge */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#09090D] border border-white/10 rounded-xl p-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="relative shrink-0">
                  {detailPlayer.photoUrl ? (
                    <SafeImage
                      src={detailPlayer.photoUrl}
                      alt={detailPlayer.fullName}
                      className="w-14 h-14 rounded-full object-cover border border-white/15"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-full bg-[#7C3AED]/20 border border-[#7C3AED]/40 flex items-center justify-center text-lg font-bold text-[#A78BFA]">
                      {(detailPlayer.fullName || detailPlayer.email || 'P').charAt(0).toUpperCase()}
                    </div>
                  )}
                  {hasVBadge(detailPlayer.badges) && (
                    <img
                      src={V_BADGE_IMAGE_URL}
                      alt="V Badge"
                      className="w-7 h-7 object-contain absolute -bottom-1 -right-1 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]"
                    />
                  )}
                  {hasProBadge(detailPlayer.badges) && (
                    <img
                      src={PRO_BADGE_IMAGE_URL}
                      alt="Pro Badge"
                      className={`w-7 h-7 object-contain absolute -right-1 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                        hasVBadge(detailPlayer.badges) ? '-top-1.5' : '-bottom-1'
                      }`}
                    />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-display text-2xl font-bold text-white tracking-wide truncate">
                      {detailPlayer.fullName || detailPlayer.username || 'Unnamed'}
                    </p>
                    {hasVBadge(detailPlayer.badges) && (
                      <img
                        src={V_BADGE_IMAGE_URL}
                        alt="V Badge"
                        className="w-6 h-6 object-contain shrink-0"
                      />
                    )}
                    {hasProBadge(detailPlayer.badges) && (
                      <img
                        src={PRO_BADGE_IMAGE_URL}
                        alt="Pro Badge"
                        className="w-6 h-6 object-contain shrink-0"
                      />
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 truncate">
                    IGN: <span className="text-zinc-200">{detailPlayer.freeFireIgn || '—'}</span>
                    {' · '}
                    FF UID:{' '}
                    <span className="font-mono tabular-nums text-zinc-200">
                      {detailPlayer.freeFireUid || '—'}
                    </span>
                  </p>
                  {detailPlayer.email && (
                    <div className="flex items-center gap-1.5 mt-1 text-xs">
                      <Mail className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                      <span className="font-mono text-zinc-200 select-all truncate">
                        {detailPlayer.email}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyEmail(detailPlayer.uid, detailPlayer.email)}
                        aria-label="Copy player email"
                        className="inline-flex items-center gap-1 text-[11px] text-[#EAB308] hover:text-white shrink-0 ml-1"
                      >
                        {copiedEmailUid === detailPlayer.uid ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedEmailUid === detailPlayer.uid ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={togglingBadgeKey !== null}
                  onClick={() => handleToggleSpecialBadge(detailPlayer, 'v')}
                  className={hasVBadge(detailPlayer.badges) ? BTN_DANGER : BTN_GOLD}
                >
                  {togglingBadgeKey === `${detailPlayer.uid}:v` ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <img
                      src={V_BADGE_IMAGE_URL}
                      alt=""
                      aria-hidden="true"
                      className="w-4 h-4 object-contain shrink-0"
                    />
                  )}
                  {hasVBadge(detailPlayer.badges) ? 'Remove V Badge' : 'Apply V Badge'}
                </button>
                <button
                  type="button"
                  disabled={togglingBadgeKey !== null}
                  onClick={() => handleToggleSpecialBadge(detailPlayer, 'pro')}
                  className={hasProBadge(detailPlayer.badges) ? BTN_DANGER : BTN_GOLD}
                >
                  {togglingBadgeKey === `${detailPlayer.uid}:pro` ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <img
                      src={PRO_BADGE_IMAGE_URL}
                      alt=""
                      aria-hidden="true"
                      className="w-4 h-4 object-contain shrink-0"
                    />
                  )}
                  {hasProBadge(detailPlayer.badges) ? 'Remove Pro Badge' : 'Apply Pro Badge'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#09090D] border border-white/10 rounded-lg p-3.5">
                <p className="text-[11px] text-zinc-500">Wallet Balance</p>
                <p className="font-mono tabular-nums text-lg font-semibold text-white mt-1">
                  {formatCurrency(detailPlayer.walletBalance)}
                </p>
              </div>
              <div className="bg-[#09090D] border border-white/10 rounded-lg p-3.5">
                <p className="text-[11px] text-zinc-500">Total Earnings</p>
                <p className="font-mono tabular-nums text-lg font-semibold text-[#EAB308] mt-1">
                  {formatCurrency(detailPlayer.totalEarnings)}
                </p>
              </div>
              <div className="bg-[#09090D] border border-white/10 rounded-lg p-3.5">
                <p className="text-[11px] text-zinc-500">Matches / Wins</p>
                <p className="font-mono tabular-nums text-lg font-semibold text-white mt-1">
                  {detailPlayer.totalMatches || 0} / {detailPlayer.totalWins || 0}
                </p>
              </div>
              <div className="bg-[#09090D] border border-white/10 rounded-lg p-3.5">
                <p className="text-[11px] text-zinc-500">Account Status</p>
                <div className="mt-2">
                  <StatusText status={detailPlayer.accountStatus} />
                </div>
              </div>
            </div>

            <div>
              <h3 className="font-display text-xl font-bold text-white mb-2">Awarded Badges</h3>
              {normalizeBadges(detailPlayer.badges).length === 0 ? (
                <p className="text-xs text-zinc-500">No badges awarded yet.</p>
              ) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  {normalizeBadges(detailPlayer.badges).map((b) => {
                    const meta = getBadgeMeta(b);
                    const Icon = meta.icon;
                    return (
                      <span
                        key={b}
                        className={`inline-flex items-center gap-1.5 font-medium ${meta.colorClass}`}
                      >
                        {meta.imageUrl ? (
                          <img
                            src={meta.imageUrl}
                            alt={meta.label}
                            className="w-6 h-6 object-contain shrink-0"
                          />
                        ) : (
                          <Icon className="w-4 h-4 shrink-0" />
                        )}
                        {meta.label}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {detailLoading ? (
              <TableSkeleton rows={4} />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div>
                  <h3 className="font-display text-xl font-bold text-white mb-3">
                    Wallet Ledger ({playerTxs.length})
                  </h3>
                  {playerTxs.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">No transactions recorded.</p>
                  ) : (
                    <div className="divide-y divide-white/5 border border-white/10 rounded-lg bg-[#09090D] max-h-72 overflow-y-auto">
                      {playerTxs.map((tx) => (
                        <div
                          key={tx.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-white truncate">{tx.description}</p>
                            <p className="text-[11px] text-zinc-500 capitalize">
                              {tx.type.replace(/_/g, ' ')} · {formatTimestamp(tx.createdAt)}
                            </p>
                          </div>
                          <span
                            className={`font-mono tabular-nums text-xs font-semibold shrink-0 ${
                              tx.type === 'withdrawal' || tx.type === 'entry_fee'
                                ? 'text-rose-400'
                                : 'text-emerald-400'
                            }`}
                          >
                            {tx.type === 'withdrawal' || tx.type === 'entry_fee' ? '-' : '+'}
                            {formatCurrency(tx.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="font-display text-xl font-bold text-white mb-3">
                    Tournament Registrations ({playerRegs.length})
                  </h3>
                  {playerRegs.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">No registrations found.</p>
                  ) : (
                    <div className="divide-y divide-white/5 border border-white/10 rounded-lg bg-[#09090D] max-h-72 overflow-y-auto">
                      {playerRegs.map((reg) => (
                        <div
                          key={reg.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-white truncate">{reg.tournamentTitle}</p>
                            <p className="text-[11px] text-zinc-500">
                              {reg.mode} · {formatCurrency(reg.entryFee)}
                            </p>
                          </div>
                          <StatusText status={reg.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onClose={() => !updating && setStatusTarget(null)}
        onConfirm={handleChangeStatus}
        loading={updating}
        variant={statusTarget?.nextStatus === 'active' ? 'primary' : 'danger'}
        showNoteField
        noteLabel="Reason (recorded in audit log)"
        confirmLabel={
          statusTarget?.nextStatus === 'active'
            ? 'Unblock Player'
            : statusTarget?.nextStatus === 'suspended'
            ? 'Suspend Player'
            : 'Ban Player'
        }
        title={`${
          statusTarget?.nextStatus === 'active'
            ? 'Restore'
            : statusTarget?.nextStatus === 'suspended'
            ? 'Suspend'
            : 'Ban'
        } Account`}
        description={`Change accountStatus of "${
          statusTarget?.player.fullName || statusTarget?.player.email || ''
        }" to ${statusTarget?.nextStatus}.`}
      />
    </div>
  );
}
