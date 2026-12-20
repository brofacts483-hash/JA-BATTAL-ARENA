import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Sparkles,
  Loader2,
  Trophy,
  Check,
  Plus,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { formatCurrency, parseFirestoreErrorMessage } from '../../lib/firebase';
import {
  analyzeResultScreenshot,
  loadJoinedPlayersContext,
  type JoinedPlayerContext,
} from '../../lib/resultScanner';
import { publishMatchResult, saveMatchResultDraft } from '../../lib/resultsActions';
import { getPlacementRewardForPosition } from '../../lib/tournamentHelpers';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import {
  BTN_GOLD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLASS,
  LABEL_CLASS,
  SafeImage,
} from '../ui/Primitives';
import type { MatchResult, ResultOutcome, Tournament } from '../../types/firestore';

const OUTCOMES: ResultOutcome[] = [
  'winner',
  'runner_up',
  'eliminated',
  'disqualified',
  'pending',
];

interface EditableDetectedRow {
  rowKey: string;
  selected: boolean;
  userId: string;
  detectedIgn: string;
  detectedFfUid: string;
  confidence: 'high' | 'medium' | 'low';
  position: number;
  kills: number;
  killReward: number;
  placementReward: number;
  outcome: ResultOutcome;
}

interface ScanResultModalProps {
  open: boolean;
  onClose: () => void;
  tournaments: Tournament[];
  initialTournamentId?: string;
}

export function ScanResultModal({
  open,
  onClose,
  tournaments,
  initialTournamentId,
}: ScanResultModalProps) {
  const { showToast } = useToast();

  const [tournamentId, setTournamentId] = useState('');
  const [joinedPlayers, setJoinedPlayers] = useState<JoinedPlayerContext[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);

  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [screenshotUrl, setScreenshotUrl] = useState<string>('');
  const [scanning, setScanning] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [summary, setSummary] = useState('');
  const [rows, setRows] = useState<EditableDetectedRow[]>([]);

  const [saving, setSaving] = useState(false);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const scanRunRef = useRef(0);
  const uploadPromiseRef = useRef<Promise<string | undefined> | null>(null);
  const previewUrlRef = useRef<string>('');

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === tournamentId) || null,
    [tournaments, tournamentId]
  );

  useEffect(() => {
    if (!open) {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = '';
      }
      uploadPromiseRef.current = null;
      return;
    }
    const defaultId = initialTournamentId || tournaments[0]?.id || '';
    setTournamentId(defaultId);
    setPreviewSrc('');
    setScreenshotUrl('');
    setSummary('');
    setRows([]);
    setUploadPct(0);
    setConfirmPublishOpen(false);
    uploadPromiseRef.current = null;
  }, [open, initialTournamentId, tournaments]);

  useEffect(() => {
    if (!open || !tournamentId) {
      setJoinedPlayers([]);
      return;
    }
    let cancelled = false;
    setLoadingRoster(true);
    loadJoinedPlayersContext(tournamentId)
      .then((list) => {
        if (!cancelled) setJoinedPlayers(list);
      })
      .catch(() => {
        if (!cancelled) setJoinedPlayers([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRoster(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tournamentId]);

  const computeDefaultPlacement = (t: Tournament | null, pos: number) => {
    const mapped = getPlacementRewardForPosition(t?.positionRewards, pos);
    if (mapped !== undefined) return mapped;
    if (pos === 1 && t) return Math.round(t.prizePool * 0.5);
    return 0;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select a PNG, JPG, or WEBP screenshot.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Screenshot must be under 10 MB.', 'error');
      return;
    }
    if (!tournamentId) {
      showToast('Select a tournament first.', 'error');
      return;
    }

    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const localPreview = URL.createObjectURL(file);
    previewUrlRef.current = localPreview;

    const runId = ++scanRunRef.current;
    uploadPromiseRef.current = null;
    setPreviewSrc(localPreview);
    setScreenshotUrl('');
    setScanning(true);
    setUploadPct(0);
    setSummary('');

    try {
      const roster =
        joinedPlayers.length > 0
          ? joinedPlayers
          : await loadJoinedPlayersContext(tournamentId);
      if (runId !== scanRunRef.current) return;
      if (joinedPlayers.length === 0 && roster.length > 0) {
        setJoinedPlayers(roster);
      }

      const result = await analyzeResultScreenshot({
        file,
        tournament: selectedTournament,
        joinedPlayers: roster,
        uploadToStorage: true,
        onUploadProgress: (pct) => {
          if (runId === scanRunRef.current) setUploadPct(pct);
        },
      });
      if (runId !== scanRunRef.current) return;

      if (result.screenshotUrlPromise) {
        uploadPromiseRef.current = result.screenshotUrlPromise;
        void result.screenshotUrlPromise.then((url) => {
          if (url && runId === scanRunRef.current) {
            setScreenshotUrl(url);
          }
        });
      } else if (result.screenshotUrl) {
        setScreenshotUrl(result.screenshotUrl);
      }
      setSummary(result.summary);

      const perKill = Number(selectedTournament?.perKillReward) || 0;
      const mappedRows: EditableDetectedRow[] = result.entries.map((entry, idx) => ({
        rowKey: `det_${Date.now()}_${idx}`,
        selected: Boolean(entry.matchedUserId),
        userId: entry.matchedUserId,
        detectedIgn: entry.detectedIgn,
        detectedFfUid: entry.detectedFfUid,
        confidence: entry.confidence,
        position: entry.position,
        kills: entry.kills,
        killReward: entry.kills * perKill,
        placementReward: computeDefaultPlacement(selectedTournament, entry.position),
        outcome: entry.outcome,
      }));

      setRows(mappedRows);
      const sec = (result.durationMs / 1000).toFixed(1);
      if (mappedRows.length === 0) {
        showToast('No player rows detected in this screenshot. Try a clearer image or add manually.', 'info');
      } else {
        const matchedCount = mappedRows.filter((r) => r.userId).length;
        showToast(
          `Detected ${mappedRows.length} result${mappedRows.length === 1 ? '' : 's'} (${matchedCount} matched) in ${sec}s.`,
          'success'
        );
      }
    } catch (err) {
      if (runId !== scanRunRef.current) return;
      showToast(
        err instanceof Error ? err.message : 'Failed to analyze screenshot.',
        'error'
      );
    } finally {
      if (runId === scanRunRef.current) {
        setScanning(false);
      }
    }
  };

  const updateRow = (rowKey: string, patch: Partial<EditableDetectedRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const next = { ...row, ...patch };
        if (patch.position !== undefined && patch.placementReward === undefined) {
          next.placementReward = computeDefaultPlacement(selectedTournament, patch.position);
        }
        if (patch.kills !== undefined && patch.killReward === undefined) {
          const perKill = Number(selectedTournament?.perKillReward) || 0;
          next.killReward = Math.max(0, patch.kills) * perKill;
        }
        return next;
      })
    );
  };

  const addEmptyRow = () => {
    const nextPos = rows.length > 0 ? Math.max(...rows.map((r) => r.position)) + 1 : 1;
    setRows((prev) => [
      ...prev,
      {
        rowKey: `manual_${Date.now()}`,
        selected: false,
        userId: '',
        detectedIgn: 'Manual Entry',
        detectedFfUid: '',
        confidence: 'medium',
        position: nextPos,
        kills: 0,
        killReward: 0,
        placementReward: computeDefaultPlacement(selectedTournament, nextPos),
        outcome: nextPos === 1 ? 'winner' : nextPos <= 3 ? 'runner_up' : 'eliminated',
      },
    ]);
  };

  const selectedReadyRows = useMemo(
    () => rows.filter((r) => r.selected && r.userId.trim()),
    [rows]
  );

  const totalSelectedWinning = useMemo(
    () =>
      selectedReadyRows.reduce(
        (sum, r) => sum + Math.max(0, r.killReward) + Math.max(0, r.placementReward),
        0
      ),
    [selectedReadyRows]
  );

  const saveRows = async (andPublish: boolean) => {
    if (!tournamentId || selectedReadyRows.length === 0) {
      showToast('Select at least one matched player row first.', 'error');
      return;
    }

    setSaving(true);
    try {
      let resolvedScreenshotUrl = screenshotUrl;
      if (!resolvedScreenshotUrl && uploadPromiseRef.current) {
        resolvedScreenshotUrl = (await uploadPromiseRef.current) || '';
      }

      const savedList: MatchResult[] = [];
      for (const row of selectedReadyRows) {
        const player = joinedPlayers.find((p) => p.userId === row.userId);
        const saved = await saveMatchResultDraft({
          tournamentId,
          tournamentTitle: selectedTournament?.title,
          userId: row.userId,
          playerName: player?.playerName || row.detectedIgn || row.userId,
          freeFireIgn: player?.freeFireIgn || row.detectedIgn || '',
          position: row.position,
          kills: row.kills,
          killReward: row.killReward,
          placementReward: row.placementReward,
          outcome: row.outcome,
          screenshotUrl: resolvedScreenshotUrl || undefined,
        });
        savedList.push(saved);
      }

      if (!andPublish) {
        showToast(
          `Saved ${savedList.length} result draft${savedList.length === 1 ? '' : 's'}.`,
          'success'
        );
        onClose();
        return;
      }

      let publishedCount = 0;
      for (const item of savedList) {
        if (!item.published) {
          await publishMatchResult(item);
          publishedCount += 1;
        }
      }

      showToast(
        `Published ${publishedCount} result${publishedCount === 1 ? '' : 's'} & credited ${formatCurrency(
          totalSelectedWinning
        )}. Leaderboards updated.`,
        'success'
      );
      setConfirmPublishOpen(false);
      onClose();
    } catch (err) {
      showToast(`Operation failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={() => !scanning && !saving && onClose()}
        title="Upload & Auto-Detect Tournament Result"
        subtitle="Upload a Free Fire match scoreboard or result screenshot. AI detects player UID/IGN, placement, and kills against the joined roster."
        size="xl"
        footer={
          <>
            <button
              type="button"
              disabled={scanning || saving}
              onClick={onClose}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={scanning || saving || selectedReadyRows.length === 0}
              onClick={() => void saveRows(false)}
              className={BTN_PRIMARY}
            >
              {saving && !confirmPublishOpen && <Loader2 className="w-4 h-4 animate-spin" />}
              Save Drafts ({selectedReadyRows.length})
            </button>
            <button
              type="button"
              disabled={scanning || saving || selectedReadyRows.length === 0}
              onClick={() => setConfirmPublishOpen(true)}
              className={BTN_GOLD}
            >
              <Trophy className="w-4 h-4" />
              Save & Publish ({selectedReadyRows.length})
            </button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Tournament picker + Upload Dropzone */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Tournament *</label>
              <select
                disabled={Boolean(initialTournamentId) || scanning || saving}
                value={tournamentId}
                onChange={(e) => {
                  scanRunRef.current += 1;
                  uploadPromiseRef.current = null;
                  setTournamentId(e.target.value);
                  setScreenshotUrl('');
                  setUploadPct(0);
                  setRows([]);
                  setSummary('');
                }}
                className={INPUT_CLASS}
              >
                <option value="">Select tournament...</option>
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.mode} · Per kill {formatCurrency(t.perKillReward)})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-zinc-500 mt-1.5">
                {loadingRoster
                  ? 'Loading joined players roster...'
                  : `${joinedPlayers.length} joined player${joinedPlayers.length === 1 ? '' : 's'} loaded for matching.`}
              </p>
            </div>

            <div>
              <label className={LABEL_CLASS}>Result Screenshot (PNG / JPG / WEBP)</label>
              <label
                className={`flex items-center justify-center gap-2.5 h-10 px-4 rounded-lg border border-dashed transition-colors cursor-pointer ${
                  scanning
                    ? 'border-[#7C3AED]/60 bg-[#7C3AED]/10 text-[#C4B5FD]'
                    : 'border-[#7C3AED]/50 bg-[#09090D] hover:bg-[#7C3AED]/10 text-zinc-200'
                }`}
              >
                {scanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span className="text-xs font-medium">
                      Fast-scanning players, rank & kills...
                    </span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 text-[#A78BFA]" />
                    <span className="text-xs font-medium">
                      {previewSrc ? 'Upload Another Screenshot' : 'Upload Result Screenshot'}
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  disabled={scanning || saving || !tournamentId}
                  onChange={handleFileChange}
                />
              </label>
            </div>
          </div>

          {/* Screenshot Preview + AI Summary */}
          {(previewSrc || summary) && (
            <div className="flex flex-col sm:flex-row gap-4 bg-[#09090D] border border-white/10 rounded-xl p-3.5">
              {previewSrc && (
                <SafeImage
                  src={previewSrc}
                  alt="Uploaded match result screenshot"
                  className="w-full sm:w-52 h-32 object-cover rounded-lg border border-white/10 shrink-0"
                />
              )}
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#C4B5FD]">
                  <Sparkles className="w-4 h-4" />
                  AI Detection Summary
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  {scanning
                    ? 'Reading ranks, IGNs, Free Fire UIDs, and eliminations from your screenshot...'
                    : summary || 'Review detected values below and confirm player matches before publishing.'}
                </p>
                {screenshotUrl ? (
                  <p className="text-[11px] text-emerald-400">
                    Screenshot stored in Firebase Storage and will be attached to saved results.
                  </p>
                ) : uploadPct > 0 && uploadPct < 100 ? (
                  <p className="text-[11px] text-zinc-500">
                    Saving screenshot copy in background ({uploadPct}%)...
                  </p>
                ) : null}
              </div>
            </div>
          )}

          {/* Detected Results Table */}
          {rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-zinc-300">
                  Detected Players ({rows.length}) · Selected Total:{' '}
                  <span className="font-mono tabular-nums text-[#EAB308] font-semibold">
                    {formatCurrency(totalSelectedWinning)}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={addEmptyRow}
                  className="inline-flex items-center gap-1 text-xs text-[#A78BFA] hover:text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Row
                </button>
              </div>

              <div className="overflow-x-auto border border-white/10 rounded-xl bg-[#09090D]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[11px] text-zinc-400">
                      <th className="py-2.5 px-3 w-8">Use</th>
                      <th className="py-2.5 px-3">Detected (IGN / FF UID)</th>
                      <th className="py-2.5 px-3">Matched Joined Player (UID)</th>
                      <th className="py-2.5 px-3 w-20">Pos</th>
                      <th className="py-2.5 px-3 w-20">Kills</th>
                      <th className="py-2.5 px-3 w-24">Kill PKR</th>
                      <th className="py-2.5 px-3 w-24">Rank PKR</th>
                      <th className="py-2.5 px-3 w-28">Outcome</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                      <th className="py-2.5 px-2 w-8" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {rows.map((row) => {
                      const total =
                        Math.max(0, Number(row.killReward) || 0) +
                        Math.max(0, Number(row.placementReward) || 0);
                      const matched = joinedPlayers.find((j) => j.userId === row.userId);
                      return (
                        <tr key={row.rowKey} className="align-top">
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              aria-label="Toggle row selection"
                              onClick={() =>
                                updateRow(row.rowKey, { selected: !row.selected })
                              }
                              className={`w-5 h-5 rounded border flex items-center justify-center transition-colors ${
                                row.selected
                                  ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                                  : 'border-white/20 text-transparent hover:border-white/40'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </td>
                          <td className="py-2.5 px-3 min-w-[140px]">
                            <p className="font-medium text-white">
                              {row.detectedIgn || '—'}
                            </p>
                            {row.detectedFfUid && (
                              <p className="font-mono text-[11px] text-zinc-400">
                                FF UID: {row.detectedFfUid}
                              </p>
                            )}
                            <p
                              className={`text-[10px] mt-0.5 capitalize ${
                                row.confidence === 'high'
                                  ? 'text-emerald-400'
                                  : row.confidence === 'medium'
                                  ? 'text-amber-300'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {row.confidence} confidence
                            </p>
                          </td>
                          <td className="py-2.5 px-3 min-w-[200px]">
                            <select
                              value={row.userId}
                              onChange={(e) => {
                                const uid = e.target.value;
                                updateRow(row.rowKey, {
                                  userId: uid,
                                  selected: Boolean(uid),
                                });
                              }}
                              className="w-full h-8 rounded bg-[#111118] border border-white/10 px-2 text-xs text-white focus:border-[#7C3AED] focus:outline-none"
                            >
                              <option value="">-- Select joined player --</option>
                              {joinedPlayers.map((jp) => (
                                <option key={jp.userId} value={jp.userId}>
                                  {jp.freeFireIgn || jp.playerName}{' '}
                                  {jp.freeFireUid ? `(FF ${jp.freeFireUid})` : ''}
                                </option>
                              ))}
                            </select>
                            {matched ? (
                              <p className="font-mono text-[10px] text-zinc-500 mt-1 truncate max-w-[210px]">
                                UID: {matched.userId}
                              </p>
                            ) : (
                              <p className="inline-flex items-center gap-1 text-[10px] text-amber-300 mt-1">
                                <AlertTriangle className="w-3 h-3" />
                                Match player to save
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min={1}
                              value={row.position}
                              onChange={(e) =>
                                updateRow(row.rowKey, {
                                  position: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-16 h-8 rounded bg-[#111118] border border-white/10 px-2 font-mono tabular-nums text-white"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min={0}
                              value={row.kills}
                              onChange={(e) =>
                                updateRow(row.rowKey, {
                                  kills: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-16 h-8 rounded bg-[#111118] border border-white/10 px-2 font-mono tabular-nums text-white"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min={0}
                              value={row.killReward}
                              onChange={(e) =>
                                updateRow(row.rowKey, {
                                  killReward: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-20 h-8 rounded bg-[#111118] border border-white/10 px-2 font-mono tabular-nums text-zinc-200"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min={0}
                              value={row.placementReward}
                              onChange={(e) =>
                                updateRow(row.rowKey, {
                                  placementReward: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-20 h-8 rounded bg-[#111118] border border-white/10 px-2 font-mono tabular-nums text-[#EAB308]"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <select
                              value={row.outcome}
                              onChange={(e) =>
                                updateRow(row.rowKey, {
                                  outcome: e.target.value as ResultOutcome,
                                })
                              }
                              className="h-8 rounded bg-[#111118] border border-white/10 px-2 text-xs text-zinc-200"
                            >
                              {OUTCOMES.map((o) => (
                                <option key={o} value={o}>
                                  {o.replace(/_/g, ' ')}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#EAB308] whitespace-nowrap">
                            {formatCurrency(total)}
                          </td>
                          <td className="py-2.5 px-2">
                            <button
                              type="button"
                              aria-label="Remove detected row"
                              onClick={() =>
                                setRows((prev) => prev.filter((r) => r.rowKey !== row.rowKey))
                              }
                              className="p-1 text-zinc-500 hover:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmPublishOpen}
        onClose={() => !saving && setConfirmPublishOpen(false)}
        onConfirm={() => void saveRows(true)}
        loading={saving}
        variant="gold"
        confirmLabel={`Publish & Credit ${selectedReadyRows.length} Results`}
        title={`Publish ${selectedReadyRows.length} Tournament Results?`}
        description={`This will save and atomically publish ${selectedReadyRows.length} player results for "${
          selectedTournament?.title || ''
        }", crediting a combined ${formatCurrency(
          totalSelectedWinning
        )} across winner wallets, recording immutable transactions, updating leaderboards, and notifying each player.`}
      />
    </>
  );
}
