import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  query,
  orderBy,
  limit,
  getCountFromServer,
  where,
  onSnapshot,
} from 'firebase/firestore';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { ArrowRight, KeyRound, Trophy } from 'lucide-react';
import { db, formatCurrency, formatTimestamp, OperationType, handleFirestoreError } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  PageHeader,
  KpiTile,
  StatusText,
  TableSkeleton,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../ui/Primitives';
import type {
  AdminModuleId,
  AuditLog,
  DepositRequest,
  Tournament,
  WithdrawalRequest,
  MatchResult,
} from '../../types/firestore';

interface OverviewModuleProps {
  onNavigate: (module: AdminModuleId) => void;
  pendingCounts: { deposits: number; withdrawals: number; tickets: number };
}

export function OverviewModule({ onNavigate, pendingCounts }: OverviewModuleProps) {
  const { authReady, isAdmin } = useAuth();
  const [loading, setLoading] = useState(true);
  const [totalPlayers, setTotalPlayers] = useState(0);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [pendingDeposits, setPendingDeposits] = useState<DepositRequest[]>([]);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [recentAudits, setRecentAudits] = useState<AuditLog[]>([]);
  const [totalPrizeDistributed, setTotalPrizeDistributed] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    let active = true;

    const loadAggregates = async () => {
      try {
        const usersSnap = await getCountFromServer(collection(db, 'users'));
        if (active) setTotalPlayers(usersSnap.data().count);
      } catch (err) {
        console.error('Failed to count users:', err);
      }

      try {
        const resultsQ = query(
          collection(db, 'results'),
          where('published', '==', true),
          limit(300)
        );
        const unsubResults = onSnapshot(
          resultsQ,
          (snap) => {
            if (!active) return;
            const total = snap.docs.reduce((sum, d) => {
              const r = d.data() as MatchResult;
              return sum + (Number(r.winningAmount) || 0);
            }, 0);
            setTotalPrizeDistributed(total);
          },
          (err) => {
            try {
              handleFirestoreError(err, OperationType.LIST, 'results');
            } catch (wrapped) {
              console.error(wrapped);
            }
          }
        );
        return unsubResults;
      } catch {
        return undefined;
      }
    };

    const unsubPromise = loadAggregates();

    const unsubTournaments = onSnapshot(
      query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setTournaments(snap.docs.map((d) => ({ ...(d.data() as Tournament), id: d.id })));
        setLoading(false);
      },
      (err) => {
        setLoadError('Unable to load tournaments feed.');
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'tournaments');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const unsubDeposits = onSnapshot(
      query(
        collection(db, 'depositRequests'),
        where('status', '==', 'pending'),
        orderBy('createdAt', 'desc'),
        limit(6)
      ),
      (snap) => {
        setPendingDeposits(snap.docs.map((d) => ({ ...(d.data() as DepositRequest), id: d.id })));
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'depositRequests');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const unsubWithdrawals = onSnapshot(
      query(
        collection(db, 'withdrawalRequests'),
        where('status', '==', 'pending'),
        orderBy('createdAt', 'desc'),
        limit(6)
      ),
      (snap) => {
        setPendingWithdrawals(
          snap.docs.map((d) => ({ ...(d.data() as WithdrawalRequest), id: d.id }))
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'withdrawalRequests');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const unsubAudits = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(12)),
      (snap) => {
        setRecentAudits(snap.docs.map((d) => ({ ...(d.data() as AuditLog), id: d.id })));
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'auditLogs');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    return () => {
      active = false;
      unsubTournaments();
      unsubDeposits();
      unsubWithdrawals();
      unsubAudits();
      unsubPromise.then((fn) => fn?.());
    };
  }, [authReady, isAdmin]);

  const openOrLiveCount = useMemo(
    () =>
      tournaments.filter(
        (t) => t.status === 'registration_open' || t.status === 'live'
      ).length,
    [tournaments]
  );

  const chartData = useMemo(() => {
    const map = new Map<string, { label: string; prizePool: number; count: number }>();
    for (const t of tournaments) {
      const key = t.map || 'Other';
      const prev = map.get(key) || { label: key, prizePool: 0, count: 0 };
      prev.prizePool += Number(t.prizePool) || 0;
      prev.count += 1;
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.prizePool - a.prizePool);
  }, [tournaments]);

  const liveOrUpcoming = useMemo(
    () =>
      tournaments
        .filter((t) =>
          ['live', 'registration_open', 'registration_closed', 'upcoming'].includes(t.status)
        )
        .slice(0, 6),
    [tournaments]
  );

  return (
    <div>
      <PageHeader
        title="Overview Dashboard"
        description="Live operational metrics synced directly with the shared JA BATTLE player database."
        actions={
          <>
            <button
              type="button"
              onClick={() => onNavigate('rooms')}
              className={`${BTN_SECONDARY} flex-1 sm:flex-none`}
            >
              <KeyRound className="w-4 h-4" />
              Room IDs
            </button>
            <button
              type="button"
              onClick={() => onNavigate('tournaments')}
              className={`${BTN_PRIMARY} flex-1 sm:flex-none`}
            >
              <Trophy className="w-4 h-4" />
              Tournaments
            </button>
          </>
        }
      />

      {loadError && (
        <div className="mb-6 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {loadError}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4 mb-6 sm:mb-8">
        <KpiTile
          label="Total Players"
          value={totalPlayers.toLocaleString()}
          subtext="Registered profiles"
          onClick={() => onNavigate('players')}
        />
        <KpiTile
          label="Open / Live Matches"
          value={openOrLiveCount}
          subtext={`${tournaments.length} recent total`}
          accent="violet"
          onClick={() => onNavigate('tournaments')}
        />
        <KpiTile
          label="Pending Deposits"
          value={pendingCounts.deposits}
          subtext="Awaiting verification"
          accent={pendingCounts.deposits > 0 ? 'amber' : 'neutral'}
          onClick={() => onNavigate('deposits')}
        />
        <KpiTile
          label="Pending Withdrawals"
          value={pendingCounts.withdrawals}
          subtext="Awaiting payout"
          accent={pendingCounts.withdrawals > 0 ? 'rose' : 'neutral'}
          onClick={() => onNavigate('withdrawals')}
        />
        <KpiTile
          label="Prize Distributed"
          value={formatCurrency(totalPrizeDistributed)}
          subtext="Published results"
          accent="gold"
          onClick={() => onNavigate('results')}
        />
        <KpiTile
          label="Open Tickets"
          value={pendingCounts.tickets}
          subtext="Player support queue"
          accent={pendingCounts.tickets > 0 ? 'amber' : 'emerald'}
          onClick={() => onNavigate('support')}
        />
      </div>

      {/* Main Split: Chart + Active Tournaments */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6 mb-6 sm:mb-8 items-stretch">
        <section className="xl:col-span-7 bg-[#111118] border border-white/10 rounded-xl p-4 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4 sm:mb-5">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-wide">
                Prize Pool by Map
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Distribution across the latest {tournaments.length} tournaments (PKR)
              </p>
            </div>
          </div>
          <div className="flex-1 min-h-[220px] sm:min-h-[260px]">
            {chartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-zinc-500">
                Create tournaments to visualize prize pool distribution.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    stroke="#71717A"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#71717A"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(124, 58, 237, 0.08)' }}
                    contentStyle={{
                      backgroundColor: '#171722',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F4F4F5',
                    }}
                    formatter={(val: unknown) => [formatCurrency(Number(val)), 'Prize Pool']}
                  />
                  <Bar dataKey="prizePool" fill="#EAB308" radius={[6, 6, 0, 0]} maxBarSize={56} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        <section className="xl:col-span-5 bg-[#111118] border border-white/10 rounded-xl p-4 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-wide">
              Active Matches
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('tournaments')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#A78BFA] hover:text-white transition-colors"
            >
              View all <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : liveOrUpcoming.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-sm text-zinc-500 py-10">
              No live or upcoming matches scheduled.
            </div>
          ) : (
            <div className="divide-y divide-white/5 flex-1">
              {liveOrUpcoming.map((t) => (
                <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{t.title}</p>
                    <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                      {t.mode} · {t.map} · {t.matchDate} {t.matchTime}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <StatusText status={t.status} />
                    <p className="font-mono tabular-nums text-xs text-zinc-400 mt-0.5">
                      {t.totalSlots - t.availableSlots}/{t.totalSlots} slots
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Quick Queues & Audit Log */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6">
        <section className="bg-[#111118] border border-white/10 rounded-xl p-4 sm:p-6">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <h2 className="font-display text-xl font-bold text-white tracking-wide">
              Pending Deposits
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('deposits')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#A78BFA] hover:text-white transition-colors"
            >
              Open queue <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {pendingDeposits.length === 0 ? (
            <p className="text-sm text-zinc-500 py-6">All deposit requests are reviewed.</p>
          ) : (
            <div className="divide-y divide-white/5">
              {pendingDeposits.map((d) => (
                <div key={d.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-white font-medium truncate">{d.userName}</p>
                    <p className="text-xs text-zinc-400 truncate">
                      {d.methodName} · <span className="font-mono">{d.transactionId}</span>
                    </p>
                  </div>
                  <p className="font-mono tabular-nums text-sm font-semibold text-[#EAB308] shrink-0">
                    {formatCurrency(d.amount)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[#111118] border border-white/10 rounded-xl p-4 sm:p-6">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <h2 className="font-display text-xl font-bold text-white tracking-wide">
              Pending Withdrawals
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('withdrawals')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#A78BFA] hover:text-white transition-colors"
            >
              Open queue <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {pendingWithdrawals.length === 0 ? (
            <p className="text-sm text-zinc-500 py-6">All withdrawal requests are settled.</p>
          ) : (
            <div className="divide-y divide-white/5">
              {pendingWithdrawals.map((w) => (
                <div key={w.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-white font-medium truncate">{w.userName}</p>
                    <p className="text-xs text-zinc-400 truncate">
                      {w.methodName} · {w.accountTitle}
                    </p>
                  </div>
                  <p className="font-mono tabular-nums text-sm font-semibold text-rose-400 shrink-0">
                    {formatCurrency(w.amount)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-[#111118] border border-white/10 rounded-xl p-4 sm:p-6">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <h2 className="font-display text-xl font-bold text-white tracking-wide">
              Recent Audit Logs
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#A78BFA] hover:text-white transition-colors"
            >
              Full log <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {recentAudits.length === 0 ? (
            <p className="text-sm text-zinc-500 py-6">No admin actions recorded yet.</p>
          ) : (
            <div className="divide-y divide-white/5 max-h-[260px] overflow-y-auto pr-1">
              {recentAudits.map((log) => (
                <div key={log.id} className="py-2.5">
                  <p className="text-xs text-zinc-100 leading-snug">{log.action}</p>
                  <p className="text-[11px] text-zinc-500 mt-0.5 font-mono truncate">
                    {log.targetPath} · {formatTimestamp(log.createdAt)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
