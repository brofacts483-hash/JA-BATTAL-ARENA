import {
  doc,
  setDoc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import {
  db,
  makeSafeId,
  makeCompositeId,
  buildAuditLogPayload,
  stripUndefined,
  formatCurrency,
} from './firebase';
import type {
  MatchResult,
  ResultOutcome,
  Wallet,
  UserProfile,
  LeaderboardPeriod,
  LeaderboardEntry,
} from '../types/firestore';

const PERIODS: LeaderboardPeriod[] = ['daily', 'weekly', 'monthly', 'overall'];

export interface SaveResultInput {
  existing?: MatchResult | null;
  tournamentId: string;
  tournamentTitle?: string;
  userId: string;
  playerName: string;
  freeFireIgn?: string;
  position: number;
  kills: number;
  killReward: number;
  placementReward: number;
  outcome: ResultOutcome;
  screenshotUrl?: string;
}

export async function saveMatchResultDraft(input: SaveResultInput): Promise<MatchResult> {
  const uid = input.userId.trim();
  const id = input.existing ? input.existing.id : makeCompositeId(input.tournamentId, uid);
  const killReward = Math.max(0, Number(input.killReward) || 0);
  const placementReward = Math.max(0, Number(input.placementReward) || 0);
  const winningAmount = killReward + placementReward;
  const position = Math.max(1, Math.floor(Number(input.position) || 1));
  const kills = Math.max(0, Math.floor(Number(input.kills) || 0));

  const payload = stripUndefined({
    id,
    tournamentId: input.tournamentId,
    tournamentTitle: input.tournamentTitle || input.existing?.tournamentTitle || undefined,
    userId: uid,
    playerName: input.playerName.trim(),
    freeFireIgn: input.freeFireIgn?.trim() || undefined,
    position,
    kills,
    killReward,
    placementReward,
    winningAmount,
    outcome: input.outcome,
    screenshotUrl: input.screenshotUrl?.trim() || undefined,
    published: input.existing?.published ?? false,
    verified: true,
    submittedAt: input.existing?.submittedAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'results', id), payload, { merge: true });

  return {
    ...(input.existing || {}),
    id,
    tournamentId: input.tournamentId,
    tournamentTitle: input.tournamentTitle || input.existing?.tournamentTitle,
    userId: uid,
    playerName: input.playerName.trim(),
    freeFireIgn: input.freeFireIgn?.trim() || undefined,
    position,
    kills,
    killReward,
    placementReward,
    winningAmount,
    outcome: input.outcome,
    screenshotUrl: input.screenshotUrl?.trim() || undefined,
    published: input.existing?.published ?? false,
    verified: true,
  };
}

/**
 * Atomic publish: verifies result, credits winner wallet, writes immutable tx,
 * updates user stats, upserts all 4 leaderboard periods, notifies player, writes audit log.
 */
export async function publishMatchResult(target: MatchResult): Promise<void> {
  const resultRef = doc(db, 'results', target.id);
  const walletRef = doc(db, 'wallets', target.userId);
  const userRef = doc(db, 'users', target.userId);
  const lbRefs = PERIODS.map((period) => ({
    period,
    ref: doc(db, 'leaderboard', makeCompositeId(period, target.userId)),
  }));

  await runTransaction(db, async (tx) => {
    const [resultSnap, walletSnap, userSnap, ...lbSnaps] = await Promise.all([
      tx.get(resultRef),
      tx.get(walletRef),
      tx.get(userRef),
      ...lbRefs.map((l) => tx.get(l.ref)),
    ]);

    if (!resultSnap.exists()) throw new Error('Result document no longer exists.');
    const current = resultSnap.data() as MatchResult;
    if (current.published) throw new Error('This result is already published.');

    const winningAmount = Math.max(0, Number(current.winningAmount) || 0);
    const kills = Math.max(0, Math.floor(Number(current.kills) || 0));
    const isWin = current.outcome === 'winner' || current.position === 1;
    const now = serverTimestamp();

    const walletData = walletSnap.exists() ? (walletSnap.data() as Wallet) : null;
    const userData = userSnap.exists() ? (userSnap.data() as UserProfile) : null;

    tx.update(resultRef, {
      published: true,
      verified: true,
      updatedAt: now,
    });

    if (winningAmount > 0) {
      const balanceBefore = walletData
        ? Number(walletData.availableBalance) || 0
        : Number(userData?.walletBalance) || 0;
      const balanceAfter = balanceBefore + winningAmount;

      tx.set(walletRef, {
        userId: current.userId,
        availableBalance: balanceAfter,
        totalDeposited: Number(walletData?.totalDeposited) || 0,
        totalWithdrawn: Number(walletData?.totalWithdrawn) || 0,
        totalWinnings: (Number(walletData?.totalWinnings) || 0) + winningAmount,
        totalSpent: Number(walletData?.totalSpent) || 0,
        currency: 'PKR',
        updatedAt: now,
      });

      const txId = makeSafeId('tx');
      tx.set(doc(db, 'transactions', txId), {
        id: txId,
        userId: current.userId,
        type: 'winning',
        amount: winningAmount,
        balanceBefore,
        balanceAfter,
        status: 'completed',
        referenceId: current.id,
        description: `Tournament winning (#${current.position}, ${kills} kills) · ${
          current.tournamentTitle || current.tournamentId
        }`,
        createdAt: now,
      });

      if (userSnap.exists()) {
        tx.update(userRef, {
          walletBalance: balanceAfter,
          totalMatches: (Number(userData?.totalMatches) || 0) + 1,
          totalWins: (Number(userData?.totalWins) || 0) + (isWin ? 1 : 0),
          totalEarnings: (Number(userData?.totalEarnings) || 0) + winningAmount,
          updatedAt: now,
        });
      }
    } else if (userSnap.exists()) {
      tx.update(userRef, {
        totalMatches: (Number(userData?.totalMatches) || 0) + 1,
        totalWins: (Number(userData?.totalWins) || 0) + (isWin ? 1 : 0),
        updatedAt: now,
      });
    }

    lbRefs.forEach(({ period, ref }, idx) => {
      const snap = lbSnaps[idx];
      const prev = snap.exists() ? (snap.data() as LeaderboardEntry) : null;
      const entryId = makeCompositeId(period, current.userId);
      tx.set(
        ref,
        stripUndefined({
          id: entryId,
          userId: current.userId,
          playerName: current.playerName,
          freeFireIgn: current.freeFireIgn || userData?.freeFireIgn || current.playerName,
          photoUrl: userData?.photoUrl || prev?.photoUrl || undefined,
          period,
          totalWins: (Number(prev?.totalWins) || 0) + (isWin ? 1 : 0),
          totalKills: (Number(prev?.totalKills) || 0) + kills,
          totalEarnings: (Number(prev?.totalEarnings) || 0) + winningAmount,
          matchesPlayed: (Number(prev?.matchesPlayed) || 0) + 1,
          updatedAt: now,
        })
      );
    });

    const notifId = makeSafeId('notif');
    tx.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: current.userId,
      title: winningAmount > 0 ? 'Match Winnings Credited!' : 'Match Result Published',
      message:
        winningAmount > 0
          ? `Congratulations! Position #${current.position} (${kills} kills) in ${
              current.tournamentTitle || 'your tournament'
            }. ${formatCurrency(winningAmount)} has been added to your wallet.`
          : `Your result (Position #${current.position}, ${kills} kills) has been published.`,
      type: 'result',
      tournamentId: current.tournamentId,
      isRead: false,
      createdAt: now,
    });

    const audit = buildAuditLogPayload(
      `Published result for ${current.playerName} (#${current.position}, ${kills} kills, ${formatCurrency(
        winningAmount
      )})`,
      `results/${current.id}`
    );
    tx.set(doc(db, 'auditLogs', audit.id), audit.data);
  });
}
