import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  query,
  where,
  orderBy,
  limit,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { Check, X, Copy } from 'lucide-react';
import {
  db,
  makeSafeId,
  buildAuditLogPayload,
  stripUndefined,
  formatCurrency,
  formatTimestamp,
  parseFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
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
  BTN_DANGER,
} from '../ui/Primitives';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type {
  WithdrawalRequest,
  RequestStatus,
  Wallet,
  WalletTransaction,
} from '../../types/firestore';

export function WithdrawalsModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [requests, setRequests] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('pending');
  const [search, setSearch] = useState('');

  const [actionTarget, setActionTarget] = useState<{
    req: WithdrawalRequest;
    type: 'approve' | 'reject';
    walletBalance: number | null;
  } | null>(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'withdrawalRequests'), orderBy('createdAt', 'desc'), limit(150));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRequests(snap.docs.map((d) => ({ ...(d.data() as WithdrawalRequest), id: d.id })));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast('Failed to load withdrawal requests.', 'error');
        try {
          handleFirestoreError(err, OperationType.LIST, 'withdrawalRequests');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );
    return unsub;
  }, [authReady, isAdmin, showToast]);

  const counts = useMemo(
    () => ({
      all: requests.length,
      pending: requests.filter((r) => r.status === 'pending').length,
      approved: requests.filter((r) => r.status === 'approved').length,
      rejected: requests.filter((r) => r.status === 'rejected').length,
    }),
    [requests]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.userName.toLowerCase().includes(q) ||
        r.accountNumber.toLowerCase().includes(q) ||
        r.accountTitle.toLowerCase().includes(q) ||
        r.methodName.toLowerCase().includes(q) ||
        r.userId.toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, search]);

  const openAction = async (req: WithdrawalRequest, type: 'approve' | 'reject') => {
    let balance: number | null = null;
    if (type === 'approve') {
      try {
        const wSnap = await getDoc(doc(db, 'wallets', req.userId));
        if (wSnap.exists()) {
          balance = Number((wSnap.data() as Wallet).availableBalance) || 0;
        } else {
          const uSnap = await getDoc(doc(db, 'users', req.userId));
          if (uSnap.exists()) balance = Number(uSnap.data().walletBalance) || 0;
        }
      } catch (err) {
        console.error('Could not check balance:', err);
      }
    }
    setActionTarget({ req, type, walletBalance: balance });
  };

  const handleConfirmAction = async (note: string) => {
    if (!actionTarget) return;
    const { req, type } = actionTarget;
    setProcessing(true);

    try {
      const reqRef = doc(db, 'withdrawalRequests', req.id);
      const walletRef = doc(db, 'wallets', req.userId);
      const userRef = doc(db, 'users', req.userId);

      // Check whether the Player App already wrote a withdrawal transaction for this request
      let existingWithdrawalTx: WalletTransaction | null = null;
      try {
        const txSnap = await getDocs(
          query(
            collection(db, 'transactions'),
            where('userId', '==', req.userId),
            orderBy('createdAt', 'desc'),
            limit(40)
          )
        );
        const matched = txSnap.docs.find((d) => {
          const data = d.data() as WalletTransaction;
          return data.referenceId === req.id && data.type === 'withdrawal';
        });
        if (matched) {
          existingWithdrawalTx = { ...(matched.data() as WalletTransaction), id: matched.id };
        }
      } catch {
        // Non-fatal fallback
      }

      await runTransaction(db, async (tx) => {
        const reqSnap = await tx.get(reqRef);
        if (!reqSnap.exists()) throw new Error('Withdrawal request no longer exists.');
        const current = reqSnap.data() as WithdrawalRequest;
        if (current.status !== 'pending') {
          throw new Error(`Request already ${current.status}.`);
        }

        const amount = Math.max(0, Number(current.amount) || 0);
        const now = serverTimestamp();

        const [walletSnap, userSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);
        const walletData = walletSnap.exists() ? (walletSnap.data() as Wallet) : null;
        const userData = userSnap.exists() ? userSnap.data() : null;

        const currentBalance = walletData
          ? Number(walletData.availableBalance) || 0
          : Number(userData?.walletBalance) || 0;

        if (type === 'approve') {
          // Funds were already deducted from the player's wallet when they submitted the request.
          // Do NOT deduct availableBalance or users/{uid}.walletBalance a second time.
          tx.update(
            reqRef,
            stripUndefined({
              status: 'approved',
              adminNote: note || 'Payout sent (balance pre-deducted on request)',
              updatedAt: now,
            })
          );

          if (existingWithdrawalTx?.status !== 'completed') {
            tx.set(walletRef, {
              userId: req.userId,
              availableBalance: currentBalance,
              totalDeposited: Number(walletData?.totalDeposited) || 0,
              totalWithdrawn: (Number(walletData?.totalWithdrawn) || 0) + amount,
              totalWinnings: Number(walletData?.totalWinnings) || 0,
              totalSpent: Number(walletData?.totalSpent) || 0,
              currency: 'PKR',
              updatedAt: now,
            });
          }

          if (!existingWithdrawalTx) {
            const txId = makeSafeId('tx');
            tx.set(doc(db, 'transactions', txId), {
              id: txId,
              userId: req.userId,
              type: 'withdrawal',
              amount,
              balanceBefore: currentBalance + amount,
              balanceAfter: currentBalance,
              status: 'completed',
              referenceId: req.id,
              description: `Withdrawal paid to ${req.methodName} (${req.accountNumber})`,
              createdAt: now,
            });
          }

          const notifId = makeSafeId('notif');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: req.userId,
            title: 'Withdrawal Approved',
            message: `${formatCurrency(amount)} has been sent to your ${req.methodName} account (${req.accountNumber}).`,
            type: 'wallet',
            isRead: false,
            createdAt: now,
          });

          const audit = buildAuditLogPayload(
            `Approved withdrawal ${formatCurrency(amount)} for ${req.userName}`,
            `withdrawalRequests/${req.id}`
          );
          tx.set(doc(db, 'auditLogs', audit.id), audit.data);
        } else {
          // Refund the pre-deducted withdrawal amount back to the player's wallet on rejection.
          const balanceAfter = currentBalance + amount;

          tx.update(
            reqRef,
            stripUndefined({
              status: 'rejected',
              adminNote: note || 'Rejected by admin (refunded to wallet)',
              updatedAt: now,
            })
          );

          tx.set(walletRef, {
            userId: req.userId,
            availableBalance: balanceAfter,
            totalDeposited: Number(walletData?.totalDeposited) || 0,
            totalWithdrawn:
              existingWithdrawalTx?.status === 'completed'
                ? Math.max(0, (Number(walletData?.totalWithdrawn) || 0) - amount)
                : Number(walletData?.totalWithdrawn) || 0,
            totalWinnings: Number(walletData?.totalWinnings) || 0,
            totalSpent: Number(walletData?.totalSpent) || 0,
            currency: 'PKR',
            updatedAt: now,
          });

          if (userSnap.exists()) {
            tx.update(userRef, {
              walletBalance: balanceAfter,
              updatedAt: now,
            });
          }

          const txId = makeSafeId('tx');
          tx.set(doc(db, 'transactions', txId), {
            id: txId,
            userId: req.userId,
            type: 'refund',
            amount,
            balanceBefore: currentBalance,
            balanceAfter,
            status: 'completed',
            referenceId: req.id,
            description: `Refund for rejected withdrawal (${req.methodName})`,
            createdAt: now,
          });

          const notifId = makeSafeId('notif');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: req.userId,
            title: 'Withdrawal Rejected & Refunded',
            message: `Your withdrawal request of ${formatCurrency(amount)} was rejected (${note || 'Details could not be verified'}). ${formatCurrency(amount)} has been refunded to your wallet.`,
            type: 'wallet',
            isRead: false,
            createdAt: now,
          });

          const audit = buildAuditLogPayload(
            `Rejected & refunded withdrawal ${formatCurrency(amount)} for ${req.userName}: ${note}`,
            `withdrawalRequests/${req.id}`
          );
          tx.set(doc(db, 'auditLogs', audit.id), audit.data);
        }
      });

      showToast(
        type === 'approve'
          ? `Withdrawal of ${formatCurrency(req.amount)} approved.`
          : `Withdrawal rejected and ${formatCurrency(req.amount)} refunded to wallet.`,
        'success'
      );
      setActionTarget(null);
    } catch (err) {
      showToast(`Transaction failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setProcessing(false);
    }
  };

  const copyAccount = (val: string) => {
    navigator.clipboard?.writeText(val).then(
      () => showToast('Account number copied.', 'success'),
      () => showToast('Copy failed.', 'error')
    );
  };

  return (
    <div>
      <PageHeader
        title="Withdrawals Queue"
        description="Review payout requests (balances are pre-deducted when requested), approve after sending funds, or reject to refund the player's wallet."
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
        <FilterTabs
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'pending', label: 'Pending', count: counts.pending },
            { value: 'approved', label: 'Approved', count: counts.approved },
            { value: 'rejected', label: 'Rejected', count: counts.rejected },
            { value: 'all', label: 'All', count: counts.all },
          ]}
        />
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search player, account, or method..."
          className="w-full md:w-72"
        />
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No withdrawal requests"
          description="Player payout requests appear here in real time."
        />
      ) : (
        <div className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
          {/* Mobile card list */}
          <div className="md:hidden divide-y divide-white/5">
            {filtered.map((req) => (
              <div key={req.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-white truncate">{req.userName}</p>
                    <p className="text-[11px] font-mono text-zinc-500 truncate">{req.userId}</p>
                  </div>
                  <p className="font-mono tabular-nums text-base font-semibold text-rose-400 shrink-0">
                    {formatCurrency(req.amount)}
                  </p>
                </div>

                <div className="space-y-1 text-xs">
                  <p className="text-zinc-200">
                    {req.methodName} · {req.accountTitle}
                  </p>
                  <button
                    type="button"
                    onClick={() => copyAccount(req.accountNumber)}
                    className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#A78BFA] hover:text-white active:opacity-75"
                  >
                    {req.accountNumber}
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <StatusText status={req.status} />
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {formatTimestamp(req.createdAt)}
                  </span>
                </div>

                {req.adminNote && (
                  <p className="text-[11px] text-zinc-500 leading-snug">{req.adminNote}</p>
                )}

                {req.status === 'pending' && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openAction(req, 'approve')}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => openAction(req, 'reject')}
                      className={`${BTN_DANGER} justify-center py-2.5`}
                    >
                      <X className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] font-medium text-zinc-400">
                  <th className="py-3 px-4">Player</th>
                  <th className="py-3 px-4">Payout Account</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Requested</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((req) => (
                  <tr key={req.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{req.userName}</p>
                      <p className="text-[11px] font-mono text-zinc-500">{req.userId}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-xs text-zinc-200">
                        {req.methodName} · {req.accountTitle}
                      </p>
                      <button
                        type="button"
                        onClick={() => copyAccount(req.accountNumber)}
                        className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-[#A78BFA] hover:text-white transition-colors"
                      >
                        {req.accountNumber}
                        <Copy className="w-3 h-3" />
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-rose-400 whitespace-nowrap">
                      {formatCurrency(req.amount)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={req.status} />
                      {req.adminNote && (
                        <p className="text-[11px] text-zinc-500 mt-0.5 max-w-[180px] truncate" title={req.adminNote}>
                          {req.adminNote}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatTimestamp(req.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {req.status === 'pending' ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openAction(req, 'approve')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => openAction(req, 'reject')}
                            className={BTN_DANGER}
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-zinc-500">Processed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(actionTarget)}
        onClose={() => !processing && setActionTarget(null)}
        onConfirm={handleConfirmAction}
        loading={processing}
        variant={actionTarget?.type === 'approve' ? 'gold' : 'danger'}
        requireNote={actionTarget?.type === 'reject'}
        showNoteField
        noteLabel={actionTarget?.type === 'approve' ? 'Payout Reference / Note' : 'Rejection Reason'}
        notePlaceholder={
          actionTarget?.type === 'approve'
            ? 'Sent via EasyPaisa Ref #...'
            : 'Account mismatch or insufficient verified funds'
        }
        confirmLabel={
          actionTarget?.type === 'approve' ? 'Confirm & Approve Payout' : 'Reject & Refund Wallet'
        }
        title={
          actionTarget?.type === 'approve'
            ? `Approve Withdrawal · ${formatCurrency(actionTarget?.req.amount)}`
            : 'Reject & Refund Withdrawal'
        }
        description={
          actionTarget?.type === 'approve'
            ? `Amount (${formatCurrency(actionTarget.req.amount)}) was already deducted when the player submitted this request (current remaining balance: ${
                actionTarget.walletBalance === null
                  ? '—'
                  : formatCurrency(actionTarget.walletBalance)
              }). Confirm only after sending payout to ${actionTarget.req.methodName} (${actionTarget.req.accountNumber}).`
            : `Reject ${actionTarget?.req.userName}'s withdrawal of ${formatCurrency(actionTarget?.req.amount)} and refund ${formatCurrency(actionTarget?.req.amount)} back to their wallet.`
        }
      />
    </div>
  );
}
