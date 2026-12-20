import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { Check, X, Eye } from 'lucide-react';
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
  SafeImage,
  ImagePreviewModal,
  BTN_DANGER,
} from '../ui/Primitives';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { DepositRequest, RequestStatus, Wallet } from '../../types/firestore';

export function DepositsModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [requests, setRequests] = useState<DepositRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('pending');
  const [search, setSearch] = useState('');
  const [previewUrl, setPreviewUrl] = useState<{ url: string; title: string } | null>(null);

  const [actionTarget, setActionTarget] = useState<{
    req: DepositRequest;
    type: 'approve' | 'reject';
  } | null>(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'depositRequests'), orderBy('createdAt', 'desc'), limit(150));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRequests(snap.docs.map((d) => ({ ...(d.data() as DepositRequest), id: d.id })));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast('Failed to load deposit requests.', 'error');
        try {
          handleFirestoreError(err, OperationType.LIST, 'depositRequests');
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
        r.transactionId.toLowerCase().includes(q) ||
        r.methodName.toLowerCase().includes(q) ||
        r.userId.toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, search]);

  const handleConfirmAction = async (note: string) => {
    if (!actionTarget) return;
    const { req, type } = actionTarget;
    setProcessing(true);

    try {
      const reqRef = doc(db, 'depositRequests', req.id);
      const walletRef = doc(db, 'wallets', req.userId);
      const userRef = doc(db, 'users', req.userId);

      await runTransaction(db, async (tx) => {
        const reqSnap = await tx.get(reqRef);
        if (!reqSnap.exists()) throw new Error('Deposit request no longer exists.');
        const current = reqSnap.data() as DepositRequest;
        if (current.status !== 'pending') {
          throw new Error(`Request already ${current.status}.`);
        }

        const amount = Math.max(0, Number(current.amount) || 0);
        const now = serverTimestamp();

        if (type === 'approve') {
          const [walletSnap, userSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);
          const walletData = walletSnap.exists() ? (walletSnap.data() as Wallet) : null;
          const userData = userSnap.exists() ? userSnap.data() : null;

          const balanceBefore = walletData
            ? Number(walletData.availableBalance) || 0
            : Number(userData?.walletBalance) || 0;
          const balanceAfter = balanceBefore + amount;

          tx.update(
            reqRef,
            stripUndefined({
              status: 'approved',
              adminNote: note || 'Verified & credited',
              updatedAt: now,
            })
          );

          tx.set(walletRef, {
            userId: req.userId,
            availableBalance: balanceAfter,
            totalDeposited: (Number(walletData?.totalDeposited) || 0) + amount,
            totalWithdrawn: Number(walletData?.totalWithdrawn) || 0,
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
            type: 'deposit',
            amount,
            balanceBefore,
            balanceAfter,
            status: 'completed',
            referenceId: req.id,
            description: `Deposit approved via ${req.methodName} (TID: ${req.transactionId})`,
            createdAt: now,
          });

          const notifId = makeSafeId('notif');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: req.userId,
            title: 'Deposit Approved',
            message: `${formatCurrency(amount)} has been credited to your JA BATTLE wallet.`,
            type: 'wallet',
            isRead: false,
            createdAt: now,
          });

          const audit = buildAuditLogPayload(
            `Approved deposit ${formatCurrency(amount)} for ${req.userName}`,
            `depositRequests/${req.id}`
          );
          tx.set(doc(db, 'auditLogs', audit.id), audit.data);
        } else {
          tx.update(
            reqRef,
            stripUndefined({
              status: 'rejected',
              adminNote: note || 'Rejected by admin',
              updatedAt: now,
            })
          );

          const notifId = makeSafeId('notif');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: req.userId,
            title: 'Deposit Rejected',
            message: `Your deposit request of ${formatCurrency(amount)} was rejected. Reason: ${note || 'Verification failed'}`,
            type: 'wallet',
            isRead: false,
            createdAt: now,
          });

          const audit = buildAuditLogPayload(
            `Rejected deposit ${formatCurrency(amount)} for ${req.userName}: ${note}`,
            `depositRequests/${req.id}`
          );
          tx.set(doc(db, 'auditLogs', audit.id), audit.data);
        }
      });

      showToast(
        type === 'approve'
          ? `Approved & credited ${formatCurrency(req.amount)}.`
          : 'Deposit request rejected.',
        'success'
      );
      setActionTarget(null);
    } catch (err) {
      showToast(`Transaction failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Deposits Queue"
        description="Verify player payment proofs and atomically credit wallets, ledger transactions, and notifications."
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
          placeholder="Search player, TID, or method..."
          className="w-full md:w-72"
        />
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No deposit requests"
          description="Requests submitted by players appear here in real time."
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
                  <p className="font-mono tabular-nums text-base font-semibold text-[#EAB308] shrink-0">
                    {formatCurrency(req.amount)}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5 text-xs">
                    <p className="text-zinc-200">{req.methodName}</p>
                    <p className="font-mono tabular-nums text-zinc-400 truncate">
                      TID: {req.transactionId}
                    </p>
                    {req.senderAccount && (
                      <p className="text-[11px] text-zinc-500 truncate">From: {req.senderAccount}</p>
                    )}
                  </div>
                  {req.screenshotUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewUrl({
                          url: req.screenshotUrl!,
                          title: `Deposit Proof · ${req.userName} (${req.transactionId})`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs text-[#A78BFA] shrink-0"
                    >
                      <SafeImage
                        src={req.screenshotUrl}
                        alt="Proof thumbnail"
                        className="w-12 h-12 rounded-lg border border-white/10 object-cover"
                      />
                    </button>
                  )}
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
                      onClick={() => setActionTarget({ req, type: 'approve' })}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => setActionTarget({ req, type: 'reject' })}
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
                  <th className="py-3 px-4">Method &amp; TID</th>
                  <th className="py-3 px-4">Proof</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Submitted</th>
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
                      <p className="text-xs text-zinc-200">{req.methodName}</p>
                      <p className="text-xs font-mono tabular-nums text-zinc-400 mt-0.5">
                        TID: {req.transactionId}
                      </p>
                      {req.senderAccount && (
                        <p className="text-[11px] text-zinc-500">From: {req.senderAccount}</p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {req.screenshotUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewUrl({
                              url: req.screenshotUrl!,
                              title: `Deposit Proof · ${req.userName} (${req.transactionId})`,
                            })
                          }
                          className="inline-flex items-center gap-2 text-xs text-[#A78BFA] hover:text-white transition-colors"
                        >
                          <SafeImage
                            src={req.screenshotUrl}
                            alt="Proof thumbnail"
                            className="w-10 h-10 rounded border border-white/10 object-cover"
                          />
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-xs text-zinc-500">None</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#EAB308] whitespace-nowrap">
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
                            onClick={() => setActionTarget({ req, type: 'approve' })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setActionTarget({ req, type: 'reject' })}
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

      <ImagePreviewModal
        url={previewUrl?.url || null}
        title={previewUrl?.title}
        onClose={() => setPreviewUrl(null)}
      />

      <ConfirmDialog
        open={Boolean(actionTarget)}
        onClose={() => !processing && setActionTarget(null)}
        onConfirm={handleConfirmAction}
        loading={processing}
        variant={actionTarget?.type === 'approve' ? 'gold' : 'danger'}
        requireNote={actionTarget?.type === 'reject'}
        showNoteField
        noteLabel={actionTarget?.type === 'approve' ? 'Approval Note (optional)' : 'Rejection Reason'}
        notePlaceholder={
          actionTarget?.type === 'approve'
            ? 'Verified against bank statement'
            : 'Invalid or duplicate transaction ID'
        }
        confirmLabel={actionTarget?.type === 'approve' ? 'Approve & Credit Wallet' : 'Reject Request'}
        title={
          actionTarget?.type === 'approve'
            ? `Approve Deposit · ${formatCurrency(actionTarget?.req.amount)}`
            : 'Reject Deposit Request'
        }
        description={
          actionTarget?.type === 'approve'
            ? `This atomically credits ${formatCurrency(actionTarget?.req.amount)} to ${actionTarget?.req.userName}'s wallet, writes an immutable transaction entry, sends a notification, and logs the action.`
            : `Mark ${actionTarget?.req.userName}'s deposit request of ${formatCurrency(actionTarget?.req.amount)} as rejected and notify the player.`
        }
      />
    </div>
  );
}
