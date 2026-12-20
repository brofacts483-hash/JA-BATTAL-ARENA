import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { KeyRound, Copy, Send, Loader2, Eye, EyeOff, Lock } from 'lucide-react';
import {
  db,
  makeSafeId,
  buildAuditLogPayload,
  stripUndefined,
  toDatetimeLocalValue,
  formatTimestamp,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  StatusText,
  EmptyState,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
  BTN_GOLD,
} from '../ui/Primitives';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { Tournament, RoomCredentials } from '../../types/firestore';

export function RoomCredentialsModule({
  initialTournamentId,
}: {
  initialTournamentId?: string | null;
}) {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialTournamentId || '');
  const [loadingCreds, setLoadingCreds] = useState(false);
  const [saving, setSaving] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [showPassword, setShowPassword] = useState(true);

  const [roomId, setRoomId] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [releaseLocal, setReleaseLocal] = useState('');
  const [note, setNote] = useState('');
  const [existingCreds, setExistingCreds] = useState<RoomCredentials | null>(null);

  useEffect(() => {
    if (initialTournamentId) {
      setSelectedId(initialTournamentId);
    }
  }, [initialTournamentId]);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(80));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as Tournament), id: d.id }));
      setTournaments(list);
      setSelectedId((prev) => {
        if (prev && list.some((t) => t.id === prev)) return prev;
        if (initialTournamentId && list.some((t) => t.id === initialTournamentId)) {
          return initialTournamentId;
        }
        return list[0]?.id || '';
      });
    });
    return unsub;
  }, [authReady, isAdmin, initialTournamentId]);

  useEffect(() => {
    if (!selectedId || !authReady || !isAdmin) return;
    let active = true;
    setLoadingCreds(true);
    const credsRef = doc(db, 'tournaments', selectedId, 'roomCredentials', 'details');
    getDoc(credsRef)
      .then((snap) => {
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as RoomCredentials;
          setExistingCreds(data);
          setRoomId(data.roomId || '');
          setRoomPassword(data.roomPassword || '');
          setReleaseLocal(toDatetimeLocalValue(data.releaseAt));
          setNote(data.note || '');
        } else {
          setExistingCreds(null);
          setRoomId('');
          setRoomPassword('');
          const defaultTime = new Date(Date.now() + 15 * 60 * 1000);
          setReleaseLocal(toDatetimeLocalValue(defaultTime));
          setNote('');
        }
      })
      .catch((err) => {
        showToast(`Failed to read room credentials: ${parseFirestoreErrorMessage(err)}`, 'error');
      })
      .finally(() => {
        if (active) setLoadingCreds(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId, authReady, isAdmin, showToast]);

  const selectedTournament = tournaments.find((t) => t.id === selectedId) || null;

  const copyText = (label: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).then(
      () => showToast(`${label} copied.`, 'success'),
      () => showToast('Clipboard copy failed.', 'error')
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !selectedTournament) return;
    if (!roomId.trim() || !roomPassword.trim()) {
      showToast('Room ID and Room Password are required.', 'error');
      return;
    }

    const releaseDate = releaseLocal ? new Date(releaseLocal) : new Date();
    if (Number.isNaN(releaseDate.getTime())) {
      showToast('Enter a valid release date and time.', 'error');
      return;
    }
    const releaseAt = Timestamp.fromDate(releaseDate);

    setSaving(true);
    try {
      const credsRef = doc(db, 'tournaments', selectedId, 'roomCredentials', 'details');
      const payload = stripUndefined({
        tournamentId: selectedId,
        roomId: roomId.trim(),
        roomPassword: roomPassword.trim(),
        releaseAt,
        note: note.trim() || undefined,
        updatedAt: serverTimestamp(),
      });
      await setDoc(credsRef, payload);

      await updateDoc(doc(db, 'tournaments', selectedId), {
        roomReleaseAt: releaseAt,
        roomReleased: releaseDate.getTime() <= Date.now(),
        updatedAt: serverTimestamp(),
      });

      const audit = buildAuditLogPayload(
        `Updated room credentials for "${selectedTournament.title}"`,
        `tournaments/${selectedId}/roomCredentials/details`
      );
      await setDoc(doc(db, 'auditLogs', audit.id), audit.data);

      setExistingCreds({
        tournamentId: selectedId,
        roomId: roomId.trim(),
        roomPassword: roomPassword.trim(),
        releaseAt,
        note: note.trim() || undefined,
      });
      showToast('Room credentials saved securely.', 'success');
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReleaseNow = async () => {
    if (!selectedId || !selectedTournament) return;
    if (!roomId.trim() || !roomPassword.trim()) {
      showToast('Enter Room ID and Password before releasing.', 'error');
      setConfirmRelease(false);
      return;
    }

    setReleasing(true);
    try {
      const nowTs = Timestamp.now();
      const batch = writeBatch(db);
      const credsRef = doc(db, 'tournaments', selectedId, 'roomCredentials', 'details');

      batch.set(
        credsRef,
        stripUndefined({
          tournamentId: selectedId,
          roomId: roomId.trim(),
          roomPassword: roomPassword.trim(),
          releaseAt: nowTs,
          note: note.trim() || undefined,
          updatedAt: serverTimestamp(),
        })
      );

      batch.update(doc(db, 'tournaments', selectedId), {
        roomReleaseAt: nowTs,
        roomReleased: true,
        updatedAt: serverTimestamp(),
      });

      const notifId = makeSafeId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: 'all',
        title: `Room Live: ${selectedTournament.title}`,
        message: `Room credentials for ${selectedTournament.title} are now released. Registered players can open the match lobby to join.`,
        type: 'room',
        tournamentId: selectedId,
        isRead: false,
        createdAt: serverTimestamp(),
      });

      const audit = buildAuditLogPayload(
        `Released room credentials & notified players for "${selectedTournament.title}"`,
        `tournaments/${selectedId}/roomCredentials/details`
      );
      batch.set(doc(db, 'auditLogs', audit.id), audit.data);

      await batch.commit();
      setReleaseLocal(toDatetimeLocalValue(nowTs));
      setExistingCreds({
        tournamentId: selectedId,
        roomId: roomId.trim(),
        roomPassword: roomPassword.trim(),
        releaseAt: nowTs,
        note: note.trim() || undefined,
      });
      setConfirmRelease(false);
      showToast('Room released and broadcast notification sent.', 'success');
    } catch (err) {
      showToast(`Release failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setReleasing(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Room Credentials"
        description="Store private custom room IDs and passwords at tournaments/{id}/roomCredentials/details. Players can only read once releaseAt passes."
      />

      {tournaments.length === 0 ? (
        <EmptyState
          title="No tournaments available"
          description="Create a tournament first to configure its room credentials."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Tournament Selector */}
          <div className="lg:col-span-5 bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10">
              <h2 className="font-display text-xl font-bold text-white tracking-wide">
                Select Match
              </h2>
            </div>
            <div className="divide-y divide-white/5 max-h-[560px] overflow-y-auto">
              {tournaments.map((t) => {
                const active = t.id === selectedId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full text-left px-5 py-3.5 transition-colors flex items-center justify-between gap-3 ${
                      active ? 'bg-[#7C3AED]/15 text-white' : 'hover:bg-white/[0.03] text-zinc-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate text-white">{t.title}</p>
                      <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                        {t.mode} · {t.map} · {t.matchDate} {t.matchTime}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <StatusText status={t.status} />
                      <p className="text-[11px] mt-0.5 text-zinc-400">
                        {t.roomReleased ? 'Released' : 'Locked'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Credentials Form */}
          <div className="lg:col-span-7 bg-[#111118] border border-white/10 rounded-xl p-6">
            {selectedTournament && (
              <div className="pb-5 mb-5 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-white tracking-wide">
                    {selectedTournament.title}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1 font-mono">
                    tournaments/{selectedTournament.id}/roomCredentials/details
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {selectedTournament.roomReleased ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                      <KeyRound className="w-4 h-4" /> Released to players
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
                      <Lock className="w-4 h-4" /> Scheduled / Locked
                    </span>
                  )}
                </div>
              </div>
            )}

            {loadingCreds ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-[#7C3AED]" />
                Loading credentials...
              </div>
            ) : (
              <form onSubmit={handleSave} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={LABEL_CLASS}>Room ID *</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={roomId}
                        onChange={(e) => setRoomId(e.target.value)}
                        placeholder="e.g. 4829104"
                        className={`${INPUT_CLASS} font-mono tabular-nums`}
                      />
                      <button
                        type="button"
                        onClick={() => copyText('Room ID', roomId)}
                        aria-label="Copy Room ID"
                        className="px-3 rounded-lg border border-white/10 hover:bg-white/5 text-zinc-300"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className={LABEL_CLASS}>Room Password *</label>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={roomPassword}
                          onChange={(e) => setRoomPassword(e.target.value)}
                          placeholder="e.g. 7742"
                          className={`${INPUT_CLASS} font-mono tabular-nums pr-9`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          aria-label="Toggle password visibility"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText('Room Password', roomPassword)}
                        aria-label="Copy Room Password"
                        className="px-3 rounded-lg border border-white/10 hover:bg-white/5 text-zinc-300"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className={LABEL_CLASS}>Release Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={releaseLocal}
                    onChange={(e) => setReleaseLocal(e.target.value)}
                    className={INPUT_CLASS}
                  />
                  {existingCreds?.releaseAt && (
                    <p className="text-xs text-zinc-500 mt-1.5 font-mono">
                      Currently stored releaseAt: {formatTimestamp(existingCreds.releaseAt)}
                    </p>
                  )}
                </div>

                <div>
                  <label className={LABEL_CLASS}>Lobby Note (optional)</label>
                  <textarea
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Join 10 minutes early. Sit in your assigned slot number."
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={saving || releasing || !roomId.trim() || !roomPassword.trim()}
                    onClick={() => setConfirmRelease(true)}
                    className={BTN_GOLD}
                  >
                    <Send className="w-4 h-4" />
                    Release Now &amp; Notify
                  </button>

                  <button type="submit" disabled={saving || releasing} className={BTN_PRIMARY}>
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    Save Credentials
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRelease}
        onClose={() => !releasing && setConfirmRelease(false)}
        onConfirm={handleReleaseNow}
        loading={releasing}
        variant="gold"
        confirmLabel="Release & Broadcast"
        title="Release Room Credentials Now?"
        description={`This sets releaseAt to the current server time so confirmed players of "${selectedTournament?.title || ''}" can immediately view the Room ID and Password, and sends a lobby alert notification (without exposing the password in the notification text).`}
      />
    </div>
  );
}
