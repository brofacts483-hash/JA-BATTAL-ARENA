import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  onSnapshot,
  updateDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { Send, Loader2 } from 'lucide-react';
import {
  db,
  makeSafeId,
  writeAuditLog,
  formatTimestamp,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  FilterTabs,
  StatusText,
  EmptyState,
  TableSkeleton,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
} from '../ui/Primitives';
import type { SupportTicket, SupportStatus } from '../../types/firestore';

const STATUSES: SupportStatus[] = ['open', 'in_progress', 'resolved', 'closed'];

export function SupportModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | SupportStatus>('open');
  const [selectedId, setSelectedId] = useState<string>('');
  const [replyText, setReplyText] = useState('');
  const [nextStatus, setNextStatus] = useState<SupportStatus>('resolved');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as SupportTicket), id: d.id }));
        setTickets(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast(`Failed to load tickets: ${parseFirestoreErrorMessage(err)}`, 'error');
      }
    );
    return unsub;
  }, [authReady, isAdmin, showToast]);

  const counts = useMemo(
    () => ({
      all: tickets.length,
      open: tickets.filter((t) => t.status === 'open').length,
      in_progress: tickets.filter((t) => t.status === 'in_progress').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
    }),
    [tickets]
  );

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return tickets;
    return tickets.filter((t) => t.status === statusFilter);
  }, [tickets, statusFilter]);

  const selectedTicket = tickets.find((t) => t.id === selectedId) || null;

  const selectTicket = (t: SupportTicket) => {
    setSelectedId(t.id);
    setReplyText(t.adminReply || '');
    setNextStatus(t.status === 'open' ? 'resolved' : t.status);
  };

  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    setSaving(true);
    try {
      await updateDoc(doc(db, 'supportTickets', selectedTicket.id), {
        adminReply: replyText.trim(),
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      if (replyText.trim()) {
        const notifId = makeSafeId('notif');
        await setDoc(doc(db, 'notifications', notifId), {
          id: notifId,
          userId: selectedTicket.userId,
          title: `Support Reply: ${selectedTicket.subject}`,
          message: replyText.trim().slice(0, 300),
          type: 'support',
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }

      await writeAuditLog(
        `Updated support ticket "${selectedTicket.subject}" to ${nextStatus}`,
        `supportTickets/${selectedTicket.id}`
      );
      showToast('Reply saved and ticket updated.', 'success');
    } catch (err) {
      showToast(`Update failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Support Tickets"
        description="Respond to player inquiries across tournaments, wallet transactions, room issues, and accounts."
      />

      <div className="mb-5">
        <FilterTabs
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'open', label: 'Open', count: counts.open },
            { value: 'in_progress', label: 'In Progress', count: counts.in_progress },
            { value: 'resolved', label: 'Resolved', count: counts.resolved },
            { value: 'all', label: 'All', count: counts.all },
          ]}
        />
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No support tickets here"
          description="Player tickets matching the selected status will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-[#111118] border border-white/10 rounded-xl divide-y divide-white/5 max-h-[640px] overflow-y-auto">
            {filtered.map((t) => {
              const active = t.id === selectedId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTicket(t)}
                  className={`w-full text-left p-4 transition-colors ${
                    active ? 'bg-[#7C3AED]/15' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-white truncate">{t.subject}</p>
                    <StatusText status={t.status} />
                  </div>
                  <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{t.message}</p>
                  <p className="text-[11px] text-zinc-500 mt-2 capitalize">
                    {t.userName} · {t.category} · {formatTimestamp(t.createdAt)}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-7 bg-[#111118] border border-white/10 rounded-xl p-6">
            {!selectedTicket ? (
              <p className="text-sm text-zinc-500 py-16 text-center">
                Select a ticket from the list to view details and reply.
              </p>
            ) : (
              <form onSubmit={handleSubmitReply} className="space-y-5">
                <div className="pb-4 border-b border-white/10">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-display text-2xl font-bold text-white tracking-wide">
                        {selectedTicket.subject}
                      </h2>
                      <p className="text-xs text-zinc-400 mt-1 capitalize">
                        {selectedTicket.userName} · <span className="font-mono">{selectedTicket.userId}</span> ·{' '}
                        {selectedTicket.category}
                      </p>
                    </div>
                    <StatusText status={selectedTicket.status} />
                  </div>
                  <div className="mt-4 bg-[#09090D] border border-white/10 rounded-lg p-4 text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
                    {selectedTicket.message}
                  </div>
                </div>

                <div>
                  <label className={LABEL_CLASS}>Ticket Status</label>
                  <select
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as SupportStatus)}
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
                  <label className={LABEL_CLASS}>Admin Reply (also notifies player)</label>
                  <textarea
                    rows={5}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write your response..."
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="flex justify-end">
                  <button type="submit" disabled={saving} className={BTN_PRIMARY}>
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    Save Reply &amp; Update Status
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
