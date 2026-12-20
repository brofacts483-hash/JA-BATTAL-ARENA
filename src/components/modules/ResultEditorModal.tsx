import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Loader2, Sparkles, Trophy, Upload } from 'lucide-react';
import { db, formatCurrency, parseFirestoreErrorMessage } from '../../lib/firebase';
import { saveMatchResultDraft } from '../../lib/resultsActions';
import {
  analyzeResultScreenshot,
  loadJoinedPlayersContext,
} from '../../lib/resultScanner';
import { getPlacementRewardForPosition } from '../../lib/tournamentHelpers';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import {
  BTN_GOLD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLASS,
  LABEL_CLASS,
} from '../ui/Primitives';
import type {
  MatchResult,
  Registration,
  ResultOutcome,
  Tournament,
} from '../../types/firestore';

const OUTCOMES: ResultOutcome[] = [
  'pending',
  'winner',
  'runner_up',
  'eliminated',
  'disqualified',
];

export interface ResultPlayerSeed {
  userId: string;
  playerName: string;
  freeFireIgn?: string;
}

interface ResultEditorModalProps {
  open: boolean;
  onClose: () => void;
  tournaments: Tournament[];
  initialTournamentId?: string;
  initialPlayer?: ResultPlayerSeed | null;
  editing?: MatchResult | null;
  onSaved?: (saved: MatchResult) => void;
  onRequestPublish?: (saved: MatchResult) => void;
}

interface ResultFormState {
  tournamentId: string;
  userId: string;
  playerName: string;
  freeFireIgn: string;
  position: number;
  kills: number;
  killReward: number;
  placementReward: number;
  outcome: ResultOutcome;
  screenshotUrl: string;
}

export function ResultEditorModal({
  open,
  onClose,
  tournaments,
  initialTournamentId,
  initialPlayer,
  editing,
  onSaved,
  onRequestPublish,
}: ResultEditorModalProps) {
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [rosterOptions, setRosterOptions] = useState<Registration[]>([]);
  const [form, setForm] = useState<ResultFormState>({
    tournamentId: '',
    userId: '',
    playerName: '',
    freeFireIgn: '',
    position: 1,
    kills: 0,
    killReward: 0,
    placementReward: 0,
    outcome: 'winner',
    screenshotUrl: '',
  });

  const loadRosterForTournament = async (tournamentId: string) => {
    if (!tournamentId) {
      setRosterOptions([]);
      return;
    }
    try {
      const snap = await getDocs(
        query(collection(db, 'registrations'), where('tournamentId', '==', tournamentId), limit(150))
      );
      setRosterOptions(snap.docs.map((d) => ({ ...(d.data() as Registration), id: d.id })));
    } catch {
      setRosterOptions([]);
    }
  };

  useEffect(() => {
    if (!open) return;

    if (editing) {
      setForm({
        tournamentId: editing.tournamentId,
        userId: editing.userId,
        playerName: editing.playerName,
        freeFireIgn: editing.freeFireIgn || '',
        position: editing.position,
        kills: editing.kills,
        killReward: editing.killReward ?? 0,
        placementReward: editing.placementReward ?? editing.winningAmount,
        outcome: editing.outcome,
        screenshotUrl: editing.screenshotUrl || '',
      });
      setRosterOptions([]);
      return;
    }

    const defaultTId = initialTournamentId || tournaments[0]?.id || '';
    const t = tournaments.find((x) => x.id === defaultTId);
    const rank1Reward = getPlacementRewardForPosition(t?.positionRewards, 1);

    setForm({
      tournamentId: defaultTId,
      userId: initialPlayer?.userId || '',
      playerName: initialPlayer?.playerName || '',
      freeFireIgn: initialPlayer?.freeFireIgn || '',
      position: 1,
      kills: 0,
      killReward: 0,
      placementReward:
        rank1Reward !== undefined ? rank1Reward : t ? Math.round(t.prizePool * 0.5) : 0,
      outcome: 'winner',
      screenshotUrl: '',
    });

    if (defaultTId && !initialPlayer) {
      void loadRosterForTournament(defaultTId);
    } else {
      setRosterOptions([]);
    }
  }, [open, editing, initialTournamentId, initialPlayer, tournaments]);

  const computedTotalWinning = useMemo(
    () =>
      Math.max(0, Number(form.killReward) || 0) +
      Math.max(0, Number(form.placementReward) || 0),
    [form.killReward, form.placementReward]
  );

  const handleAutoDetectUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select a PNG, JPG, or WEBP screenshot.', 'error');
      return;
    }
    if (!form.tournamentId) {
      showToast('Select a tournament before uploading a screenshot.', 'error');
      return;
    }

    setScanning(true);
    try {
      const tournament = tournaments.find((x) => x.id === form.tournamentId) || null;
      const joinedPlayers = await loadJoinedPlayersContext(form.tournamentId);
      const analysis = await analyzeResultScreenshot({
        file,
        tournament,
        joinedPlayers,
        uploadToStorage: true,
      });

      if (analysis.entries.length === 0) {
        if (analysis.screenshotUrl) {
          setForm((p) => ({ ...p, screenshotUrl: analysis.screenshotUrl! }));
        }
        showToast('Could not detect player placement or kills in that image.', 'info');
        return;
      }

      // Prefer entry matching the already-chosen userId, otherwise pick first matched or first entry
      const chosenEntry =
        (form.userId && analysis.entries.find((item) => item.matchedUserId === form.userId)) ||
        analysis.entries.find((item) => Boolean(item.matchedUserId)) ||
        analysis.entries[0];

      const matchedJoined = joinedPlayers.find(
        (jp) => jp.userId === (form.userId || chosenEntry.matchedUserId)
      );
      const perKill = Number(tournament?.perKillReward) || 0;
      const mappedPlacement = getPlacementRewardForPosition(
        tournament?.positionRewards,
        chosenEntry.position
      );

      setForm((p) => ({
        ...p,
        userId: p.userId || chosenEntry.matchedUserId || p.userId,
        playerName:
          p.playerName ||
          matchedJoined?.playerName ||
          chosenEntry.detectedIgn ||
          p.playerName,
        freeFireIgn:
          p.freeFireIgn ||
          matchedJoined?.freeFireIgn ||
          chosenEntry.detectedIgn ||
          p.freeFireIgn,
        position: chosenEntry.position,
        kills: chosenEntry.kills,
        killReward: chosenEntry.kills * perKill,
        placementReward:
          mappedPlacement !== undefined ? mappedPlacement : p.placementReward,
        outcome: chosenEntry.outcome,
        screenshotUrl: analysis.screenshotUrl || p.screenshotUrl,
      }));

      showToast(
        `Detected #${chosenEntry.position} · ${chosenEntry.kills} kills${
          chosenEntry.detectedIgn ? ` (${chosenEntry.detectedIgn})` : ''
        }. Review and save or publish.`,
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Screenshot detection failed.',
        'error'
      );
    } finally {
      setScanning(false);
    }
  };

  const submitDraft = async (publishAfter: boolean) => {
    if (!form.tournamentId || !form.userId.trim() || !form.playerName.trim()) {
      showToast('Tournament, Player UID, and Player Name are required.', 'error');
      return;
    }
    setSaving(true);
    const t = tournaments.find((x) => x.id === form.tournamentId);

    try {
      const saved = await saveMatchResultDraft({
        existing: editing,
        tournamentId: form.tournamentId,
        tournamentTitle: t?.title || editing?.tournamentTitle,
        userId: form.userId,
        playerName: form.playerName,
        freeFireIgn: form.freeFireIgn,
        position: form.position,
        kills: form.kills,
        killReward: form.killReward,
        placementReward: form.placementReward,
        outcome: form.outcome,
        screenshotUrl: form.screenshotUrl,
      });

      showToast(editing ? 'Result updated.' : 'Result draft saved.', 'success');
      onSaved?.(saved);
      onClose();
      if (publishAfter && !saved.published && onRequestPublish) {
        onRequestPublish(saved);
      }
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitDraft(false);
  };

  const lockTournament = Boolean(editing || initialTournamentId);
  const lockPlayer = Boolean(editing || initialPlayer);

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={
        editing
          ? `Edit Result · ${editing.playerName}`
          : initialPlayer
          ? `Set Result · ${initialPlayer.playerName}`
          : 'Add Match Result'
      }
      subtitle="Saved to results/{tournamentId}_{uid}. Publish to credit wallet & leaderboards."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-[#09090D] border border-[#7C3AED]/30 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#A78BFA]" />
              Auto-Detect from Result Screenshot
            </p>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Upload a match screenshot to auto-fill player UID, placement, and kills.
            </p>
          </div>
          <label className={`${BTN_SECONDARY} cursor-pointer shrink-0`}>
            {scanning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Detecting...
              </>
            ) : (
              <>
                <Upload className="w-4 h-4 text-[#A78BFA]" />
                Upload Screenshot
              </>
            )}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={scanning || saving || !form.tournamentId}
              onChange={handleAutoDetectUpload}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={LABEL_CLASS}>Tournament *</label>
            <select
              required
              disabled={lockTournament}
              value={form.tournamentId}
              onChange={(e) => {
                const tId = e.target.value;
                const t = tournaments.find((x) => x.id === tId);
                setForm((p) => {
                  const mappedReward = getPlacementRewardForPosition(
                    t?.positionRewards,
                    p.position
                  );
                  return {
                    ...p,
                    tournamentId: tId,
                    killReward: t ? p.kills * (Number(t.perKillReward) || 0) : p.killReward,
                    placementReward:
                      mappedReward !== undefined ? mappedReward : p.placementReward,
                  };
                });
                void loadRosterForTournament(tId);
              }}
              className={INPUT_CLASS}
            >
              <option value="">Select tournament...</option>
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({t.mode} · {t.map} · Per kill {t.perKillReward})
                </option>
              ))}
            </select>
          </div>

          {rosterOptions.length > 0 && !lockPlayer && (
            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Select Joined Player</label>
              <select
                value={
                  rosterOptions.find((r) => r.userId === form.userId)?.id || ''
                }
                onChange={(e) => {
                  const reg = rosterOptions.find((r) => r.id === e.target.value);
                  if (!reg) return;
                  setForm((p) => ({
                    ...p,
                    userId: reg.userId,
                    playerName: reg.playerIgn || reg.teamName || reg.userId,
                    freeFireIgn: reg.playerIgn || '',
                  }));
                }}
                className={INPUT_CLASS}
              >
                <option value="">Choose joined player...</option>
                {rosterOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.playerIgn || r.userId}{' '}
                    {r.playerFfUid ? `· FF ${r.playerFfUid}` : ''}
                    {r.teamName ? ` (${r.teamName})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className={LABEL_CLASS}>Player User UID *</label>
            <input
              type="text"
              required
              disabled={lockPlayer}
              value={form.userId}
              onChange={(e) => setForm((p) => ({ ...p, userId: e.target.value }))}
              placeholder="Firebase Auth UID"
              className={`${INPUT_CLASS} font-mono`}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Player Name *</label>
            <input
              type="text"
              required
              value={form.playerName}
              onChange={(e) => setForm((p) => ({ ...p, playerName: e.target.value }))}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Free Fire IGN</label>
            <input
              type="text"
              value={form.freeFireIgn}
              onChange={(e) => setForm((p) => ({ ...p, freeFireIgn: e.target.value }))}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Outcome</label>
            <select
              value={form.outcome}
              onChange={(e) =>
                setForm((p) => ({ ...p, outcome: e.target.value as ResultOutcome }))
              }
              className={INPUT_CLASS}
            >
              {OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {o.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={LABEL_CLASS}>Position</label>
            <input
              type="number"
              min={1}
              value={form.position}
              onChange={(e) => {
                const position = Number(e.target.value);
                const t = tournaments.find((x) => x.id === form.tournamentId);
                const mappedReward = getPlacementRewardForPosition(
                  t?.positionRewards,
                  position
                );
                setForm((p) => ({
                  ...p,
                  position,
                  placementReward:
                    mappedReward !== undefined ? mappedReward : p.placementReward,
                }));
              }}
              className={`${INPUT_CLASS} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Kills</label>
            <input
              type="number"
              min={0}
              value={form.kills}
              onChange={(e) => {
                const kills = Number(e.target.value);
                const t = tournaments.find((x) => x.id === form.tournamentId);
                setForm((p) => ({
                  ...p,
                  kills,
                  killReward: t ? kills * (Number(t.perKillReward) || 0) : p.killReward,
                }));
              }}
              className={`${INPUT_CLASS} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Kill Reward (PKR)</label>
            <input
              type="number"
              min={0}
              value={form.killReward}
              onChange={(e) =>
                setForm((p) => ({ ...p, killReward: Number(e.target.value) }))
              }
              className={`${INPUT_CLASS} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label className={LABEL_CLASS}>Placement Reward (PKR)</label>
            <input
              type="number"
              min={0}
              value={form.placementReward}
              onChange={(e) =>
                setForm((p) => ({ ...p, placementReward: Number(e.target.value) }))
              }
              className={`${INPUT_CLASS} font-mono tabular-nums`}
            />
          </div>

          <div className="sm:col-span-2">
            <label className={LABEL_CLASS}>Screenshot URL (optional)</label>
            <input
              type="url"
              value={form.screenshotUrl}
              onChange={(e) => setForm((p) => ({ ...p, screenshotUrl: e.target.value }))}
              placeholder="https://..."
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="bg-[#09090D] border border-white/10 rounded-lg px-4 py-3 flex items-center justify-between">
          <span className="text-xs text-zinc-400">Total Winning Amount</span>
          <span className="font-mono tabular-nums text-lg font-semibold text-[#EAB308]">
            {formatCurrency(computedTotalWinning)}
          </span>
        </div>

        <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-white/10">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className={BTN_SECONDARY}
          >
            Cancel
          </button>
          <button type="submit" disabled={saving} className={BTN_PRIMARY}>
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Save Draft
          </button>
          {onRequestPublish && !editing?.published && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void submitDraft(true)}
              className={BTN_GOLD}
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trophy className="w-4 h-4" />
              )}
              Save & Publish
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
