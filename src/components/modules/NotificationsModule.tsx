import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  onSnapshot,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { Send, Loader2 } from 'lucide-react';
import {
  db,
  makeSafeId,
  stripUndefined,
  writeAuditLog,
  formatTimestamp,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  TableSkeleton,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
} from '../ui/Primitives';
import type { AppNotification, Tournament } from '../../types/firestore';

export function NotificationsModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);

  const [audience, setAudience] = useState<'all' | 'user'>('all');
  const [targetUid, setTargetUid] = useState('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [type, setType] = useState('general');
  const [tournamentId, setTournamentId] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const unsubN = onSnapshot(
      query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(80)),
      (snap) => {
        setNotifications(snap.docs.map((d) => ({ ...(d.data() as AppNotification), id: d.id })));
        setLoading(false);
      }
    );
    const unsubT = onSnapshot(
      query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setTournaments(snap.docs.map((d) => ({ ...(d.data() as Tournament), id: d.id })));
      }
    );
    return () => {
      unsubN();
      unsubT();
    };
  }, [authReady, isAdmin]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedUserId = audience === 'all' ? 'all' : targetUid.trim();
    if (!resolvedUserId) {
      showToast('Enter a target player UID.', 'error');
      return;
    }
    if (!title.trim() || !message.trim()) {
      showToast('Title and message are required.', 'error');
      return;
    }
    setSending(true);
    const id = makeSafeId('notif');
    try {
      const payload = stripUndefined({
        id,
        userId: resolvedUserId,
        title: title.trim(),
        message: message.trim(),
        type,
        tournamentId: tournamentId || undefined,
        isRead: false,
        createdAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'notifications', id), payload);
      await writeAuditLog(
        `Sent ${audience === 'all' ? 'broadcast' : `targeted (${resolvedUserId})`} notification: "${title.trim()}"`,
        `notifications/${id}`
      );
      showToast('Notification dispatched.', 'success');
      setTitle('');
      setMessage('');
      setTournamentId('');
      if (audience === 'user') setTargetUid('');
    } catch (err) {
      showToast(`Send failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Notifications Center"
        description="Send real-time broadcast alerts to all players or targeted messages to an individual UID."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSend}
          className="lg:col-span-5 bg-[#111118] border border-white/10 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-2xl font-bold text-white tracking-wide">
            Compose Alert
          </h2>

          <div className="grid grid-cols-2 gap-2 p-1 bg-[#09090D] border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => setAudience('all')}
              className={`py-2 rounded-md text-xs font-medium transition-colors ${
                audience === 'all'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Broadcast (All)
            </button>
            <button
              type="button"
              onClick={() => setAudience('user')}
              className={`py-2 rounded-md text-xs font-medium transition-colors ${
                audience === 'user'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Specific Player UID
            </button>
          </div>

          {audience === 'user' && (
            <div>
              <label className={LABEL_CLASS}>Target User UID *</label>
              <input
                type="text"
                required
                value={targetUid}
                onChange={(e) => setTargetUid(e.target.value)}
                placeholder="Firebase Auth UID"
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
          )}

          <div>
            <label className={LABEL_CLASS}>Title *</label>
            <input
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Registration Closing Soon"
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Message *</label>
            <textarea
              required
              rows={4}
              maxLength={500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write a clear message for players..."
              className={INPUT_CLASS}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL_CLASS}>Category</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="general">General</option>
                <option value="tournament">Tournament</option>
                <option value="room">Room</option>
                <option value="wallet">Wallet</option>
                <option value="result">Result</option>
                <option value="support">Support</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Linked Match</label>
              <select
                value={tournamentId}
                onChange={(e) => setTournamentId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">None</option>
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button type="submit" disabled={sending} className={`${BTN_PRIMARY} w-full`}>
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {audience === 'all' ? 'Send Broadcast Alert' : 'Send to Player'}
          </button>
        </form>

        <div className="lg:col-span-7 bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-white/10">
            <h2 className="font-display text-2xl font-bold text-white tracking-wide">
              Recent Dispatches
            </h2>
          </div>
          {loading ? (
            <TableSkeleton rows={5} />
          ) : notifications.length === 0 ? (
            <p className="text-sm text-zinc-500 p-8 text-center">No notifications sent yet.</p>
          ) : (
            <div className="divide-y divide-white/5 max-h-[600px] overflow-y-auto">
              {notifications.map((n) => (
                <div key={n.id} className="px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium text-white">{n.title}</p>
                    <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                      {n.userId === 'all' ? 'All players' : n.userId.slice(0, 12) + '…'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 mt-1 leading-relaxed">{n.message}</p>
                  <p className="text-[11px] text-zinc-500 mt-1.5 capitalize">
                    {n.type} · {formatTimestamp(n.createdAt)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
