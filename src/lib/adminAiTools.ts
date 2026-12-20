import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  buildAuditLogPayload,
  db,
  formatCurrency,
  makeSafeId,
  parseFirestoreErrorMessage,
  stripUndefined,
  writeAuditLog,
} from './firebase';
import {
  isProBadge,
  isVBadge,
  MAX_BADGE_LABEL_LENGTH,
  MAX_PLAYER_BADGES,
  normalizeBadges,
} from './badges';
import { publishMatchResult, saveMatchResultDraft } from './resultsActions';
import { appendLoneWolfRule, serializePositionRewards } from './tournamentHelpers';
import type {
  AccountStatus,
  AdminModuleId,
  AnnouncementPriority,
  DepositRequest,
  MatchResult,
  PositionRewardEntry,
  Registration,
  ResultOutcome,
  SupportStatus,
  SupportTicket,
  Tournament,
  TournamentMap,
  TournamentMode,
  TournamentStatus,
  TournamentType,
  UserProfile,
  Wallet,
  WalletTransaction,
  WithdrawalRequest,
} from '../types/firestore';

export interface AiToolContext {
  onNavigate: (module: AdminModuleId) => void;
  onSelectRoomTournament: (tournamentId: string) => void;
}

export const SENSITIVE_AI_TOOLS = new Set([
  'approve_or_reject_deposit',
  'approve_or_reject_withdrawal',
  'update_player_account_status',
  'publish_match_result',
]);

export function describeSensitiveAction(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'approve_or_reject_deposit':
      return `${String(args.decision || '').toUpperCase()} deposit request "${String(
        args.requestId || ''
      )}"${args.note ? ` (${String(args.note)})` : ''}`;
    case 'approve_or_reject_withdrawal':
      return `${String(args.decision || '').toUpperCase()} withdrawal request "${String(
        args.requestId || ''
      )}"${args.decision === 'reject' ? ' (will refund wallet)' : ' (no double deduction)'}`;
    case 'update_player_account_status':
      return `Set player "${String(args.userId || '')}" status to "${String(
        args.status || ''
      )}"${args.reason ? ` (${String(args.reason)})` : ''}`;
    case 'publish_match_result':
      return `Publish result "${String(
        args.resultId || ''
      )}" and atomically credit wallet & leaderboards`;
    default:
      return `Execute ${name}`;
  }
}

export function getToolDisplayLabel(name: string): string {
  const labels: Record<string, string> = {
    get_dashboard_summary: 'Checked dashboard summary',
    list_tournaments: 'Listed tournaments',
    get_tournament_roster: 'Loaded tournament roster',
    search_players: 'Searched players',
    list_pending_deposits: 'Checked pending deposits',
    list_pending_withdrawals: 'Checked pending withdrawals',
    list_open_tickets: 'Checked support tickets',
    navigate_to_module: 'Opened panel section',
    create_tournament: 'Created tournament',
    update_tournament_status: 'Updated tournament status',
    set_room_credentials: 'Updated room credentials',
    manage_player_badge: 'Updated player badge',
    create_announcement: 'Published announcement',
    send_notification: 'Sent notification',
    set_match_result_draft: 'Saved result draft',
    reply_support_ticket: 'Replied to support ticket',
    approve_or_reject_deposit: 'Processed deposit request',
    approve_or_reject_withdrawal: 'Processed withdrawal request',
    update_player_account_status: 'Updated player account status',
    publish_match_result: 'Published match result',
  };
  return labels[name] || name;
}

const VALID_MODULES = new Set<AdminModuleId>([
  'overview',
  'tournaments',
  'rooms',
  'deposits',
  'withdrawals',
  'results',
  'players',
  'payments',
  'content',
  'notifications',
  'support',
  'settings',
]);

const VALID_T_STATUSES = new Set<TournamentStatus>([
  'draft',
  'upcoming',
  'registration_open',
  'registration_closed',
  'live',
  'completed',
  'cancelled',
]);

const VALID_MODES = new Set<TournamentMode>(['1v1', 'Solo', 'Duo', 'Squad']);
const VALID_MAPS = new Set<TournamentMap>([
  'Bermuda',
  'Purgatory',
  'Kalahari',
  'Alpine',
  'NeXTerra',
  'Lone Wolf',
]);

export async function buildLiveContextSnapshot(): Promise<string> {
  try {
    const [
      playersCountSnap,
      trnSnap,
      depSnap,
      withSnap,
      tktSnap,
    ] = await Promise.all([
      getCountFromServer(collection(db, 'users')),
      getDocs(query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(15))),
      getDocs(
        query(
          collection(db, 'depositRequests'),
          where('status', '==', 'pending'),
          orderBy('createdAt', 'desc'),
          limit(15)
        )
      ),
      getDocs(
        query(
          collection(db, 'withdrawalRequests'),
          where('status', '==', 'pending'),
          orderBy('createdAt', 'desc'),
          limit(15)
        )
      ),
      getDocs(query(collection(db, 'supportTickets'), where('status', '==', 'open'), limit(10))),
    ]);

    const tournaments = trnSnap.docs.map((d) => {
      const t = d.data() as Tournament;
      return `${t.title} [id:${d.id}, ${t.mode}, ${t.map}, status:${t.status}, entry:${t.entryFee}, prize:${t.prizePool}, kill:${t.perKillReward}, slots:${t.totalSlots - t.availableSlots}/${t.totalSlots}]`;
    });

    const deposits = depSnap.docs.map((d) => {
      const r = d.data() as DepositRequest;
      return `${r.userName} PKR ${r.amount} (${r.methodName}, tx:${r.transactionId}, id:${d.id})`;
    });

    const withdrawals = withSnap.docs.map((d) => {
      const r = d.data() as WithdrawalRequest;
      return `${r.userName} PKR ${r.amount} (${r.methodName} ${r.accountNumber}, id:${d.id})`;
    });

    const tickets = tktSnap.docs.map((d) => {
      const t = d.data() as SupportTicket;
      return `${t.userName}: "${t.subject}" [id:${d.id}]`;
    });

    return [
      `Counts: players=${playersCountSnap.data().count}, recentTournaments=${tournaments.length}, pendingDeposits=${deposits.length}, pendingWithdrawals=${withdrawals.length}, openTickets=${tickets.length}`,
      tournaments.length ? `Recent Tournaments: ${tournaments.join(' | ')}` : 'Recent Tournaments: none',
      deposits.length ? `Pending Deposits: ${deposits.join(' | ')}` : 'Pending Deposits: none',
      withdrawals.length ? `Pending Withdrawals: ${withdrawals.join(' | ')}` : 'Pending Withdrawals: none',
      tickets.length ? `Open Tickets: ${tickets.join(' | ')}` : 'Open Tickets: none',
    ].join('\n');
  } catch {
    return '';
  }
}

export async function executeAdminAiTool(
  name: string,
  rawArgs: Record<string, unknown>,
  ctx: AiToolContext
): Promise<Record<string, unknown>> {
  const args = rawArgs || {};
  try {
    switch (name) {
      case 'get_dashboard_summary': {
        const [
          usersCount,
          trnCount,
          openTrnCount,
          liveTrnCount,
          completedTrnCount,
          depCount,
          withCount,
          tktCount,
        ] = await Promise.all([
          getCountFromServer(collection(db, 'users')),
          getCountFromServer(collection(db, 'tournaments')),
          getCountFromServer(
            query(collection(db, 'tournaments'), where('status', '==', 'registration_open'))
          ),
          getCountFromServer(query(collection(db, 'tournaments'), where('status', '==', 'live'))),
          getCountFromServer(
            query(collection(db, 'tournaments'), where('status', '==', 'completed'))
          ),
          getCountFromServer(
            query(collection(db, 'depositRequests'), where('status', '==', 'pending'))
          ),
          getCountFromServer(
            query(collection(db, 'withdrawalRequests'), where('status', '==', 'pending'))
          ),
          getCountFromServer(
            query(collection(db, 'supportTickets'), where('status', '==', 'open'))
          ),
        ]);
        return {
          totalPlayers: usersCount.data().count,
          totalTournaments: trnCount.data().count,
          openTournaments: openTrnCount.data().count,
          liveTournaments: liveTrnCount.data().count,
          completedTournaments: completedTrnCount.data().count,
          pendingDeposits: depCount.data().count,
          pendingWithdrawals: withCount.data().count,
          openTickets: tktCount.data().count,
        };
      }

      case 'list_tournaments': {
        const statusFilter = typeof args.status === 'string' ? args.status.trim() : 'all';
        const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
        const lim = Math.min(50, Math.max(1, Number(args.limitCount) || 20));
        const snap = await getDocs(
          query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100))
        );
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Tournament), id: d.id }))
          .filter((t) => {
            if (statusFilter && statusFilter !== 'all' && t.status !== statusFilter) return false;
            if (!search) return true;
            return (
              t.title.toLowerCase().includes(search) ||
              t.map.toLowerCase().includes(search) ||
              t.mode.toLowerCase().includes(search) ||
              t.id.toLowerCase().includes(search)
            );
          })
          .slice(0, lim)
          .map((t) => ({
            id: t.id,
            title: t.title,
            mode: t.mode,
            map: t.map,
            tournamentType: t.tournamentType || null,
            matchDate: t.matchDate,
            matchTime: t.matchTime,
            entryFee: t.entryFee,
            prizePool: t.prizePool,
            perKillReward: t.perKillReward,
            totalSlots: t.totalSlots,
            availableSlots: t.availableSlots,
            status: t.status,
          }));
        return { count: list.length, tournaments: list };
      }

      case 'get_tournament_roster': {
        const tournamentId = String(args.tournamentId || '').trim();
        if (!tournamentId) return { error: 'tournamentId is required.' };
        const [regSnap, resSnap] = await Promise.all([
          getDocs(
            query(collection(db, 'registrations'), where('tournamentId', '==', tournamentId), limit(150))
          ),
          getDocs(
            query(collection(db, 'results'), where('tournamentId', '==', tournamentId), limit(150))
          ),
        ]);
        const resByUid = new Map<string, MatchResult>();
        resSnap.docs.forEach((d) => {
          const r = { ...(d.data() as MatchResult), id: d.id };
          resByUid.set(r.userId, r);
        });
        const players = regSnap.docs.map((d) => {
          const r = { ...(d.data() as Registration), id: d.id };
          const res = resByUid.get(r.userId);
          return {
            userId: r.userId,
            playerIgn: r.playerIgn || '',
            freeFireUid: r.playerFfUid || '',
            teamName: r.teamName || '',
            status: r.status,
            paymentStatus: r.paymentStatus,
            result: res
              ? {
                  id: res.id,
                  position: res.position,
                  kills: res.kills,
                  winningAmount: res.winningAmount,
                  published: res.published,
                }
              : null,
          };
        });
        return { tournamentId, count: players.length, players };
      }

      case 'search_players': {
        const q = typeof args.queryText === 'string' ? args.queryText.trim().toLowerCase() : '';
        const status = typeof args.status === 'string' ? args.status.trim() : 'all';
        const snap = await getDocs(
          query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200))
        );
        const players = snap.docs
          .map((d) => ({ ...(d.data() as UserProfile), uid: d.id }))
          .filter((p) => {
            if (status && status !== 'all' && p.accountStatus !== status) return false;
            if (!q) return true;
            return (
              (p.fullName || '').toLowerCase().includes(q) ||
              (p.username || '').toLowerCase().includes(q) ||
              (p.email || '').toLowerCase().includes(q) ||
              (p.freeFireIgn || '').toLowerCase().includes(q) ||
              (p.freeFireUid || '').toLowerCase().includes(q) ||
              p.uid.toLowerCase().includes(q)
            );
          })
          .slice(0, 20)
          .map((p) => ({
            uid: p.uid,
            fullName: p.fullName,
            email: p.email,
            freeFireIgn: p.freeFireIgn || '',
            freeFireUid: p.freeFireUid || '',
            walletBalance: p.walletBalance || 0,
            accountStatus: p.accountStatus,
            badges: normalizeBadges(p.badges),
            totalMatches: p.totalMatches || 0,
            totalWins: p.totalWins || 0,
          }));
        return { count: players.length, players };
      }

      case 'list_pending_deposits': {
        const snap = await getDocs(
          query(
            collection(db, 'depositRequests'),
            where('status', '==', 'pending'),
            orderBy('createdAt', 'desc'),
            limit(50)
          )
        );
        const items = snap.docs.map((d) => {
          const r = { ...(d.data() as DepositRequest), id: d.id };
          return {
            id: r.id,
            userId: r.userId,
            userName: r.userName,
            methodName: r.methodName,
            amount: r.amount,
            transactionId: r.transactionId,
            senderAccount: r.senderAccount || '',
          };
        });
        return { count: items.length, deposits: items };
      }

      case 'list_pending_withdrawals': {
        const snap = await getDocs(
          query(
            collection(db, 'withdrawalRequests'),
            where('status', '==', 'pending'),
            orderBy('createdAt', 'desc'),
            limit(50)
          )
        );
        const items = snap.docs.map((d) => {
          const r = { ...(d.data() as WithdrawalRequest), id: d.id };
          return {
            id: r.id,
            userId: r.userId,
            userName: r.userName,
            methodName: r.methodName,
            amount: r.amount,
            accountTitle: r.accountTitle,
            accountNumber: r.accountNumber,
          };
        });
        return { count: items.length, withdrawals: items };
      }

      case 'list_open_tickets': {
        const snap = await getDocs(
          query(
            collection(db, 'supportTickets'),
            where('status', 'in', ['open', 'in_progress']),
            limit(40)
          )
        );
        const items = snap.docs.map((d) => {
          const t = { ...(d.data() as SupportTicket), id: d.id };
          return {
            id: t.id,
            userId: t.userId,
            userName: t.userName,
            subject: t.subject,
            category: t.category,
            status: t.status,
            message: t.message,
          };
        });
        return { count: items.length, tickets: items };
      }

      case 'navigate_to_module': {
        const moduleId = String(args.moduleId || '').trim() as AdminModuleId;
        if (!VALID_MODULES.has(moduleId)) {
          return { error: `Unknown module "${moduleId}".` };
        }
        if (moduleId === 'rooms' && typeof args.tournamentId === 'string' && args.tournamentId) {
          ctx.onSelectRoomTournament(args.tournamentId);
        }
        ctx.onNavigate(moduleId);
        return { ok: true, navigatedTo: moduleId };
      }

      case 'create_tournament': {
        const title = String(args.title || '').trim();
        if (title.length < 3 || title.length > 120) {
          return { error: 'Title must be between 3 and 120 characters.' };
        }
        const mapInput = String(args.map || 'Bermuda').trim();
        const normalizedMapRaw = (
          mapInput.toLowerCase() === 'lone wolf' || mapInput.toLowerCase() === 'lone_wolf'
            ? 'Lone Wolf'
            : mapInput
        ) as TournamentMap;
        const map: TournamentMap = VALID_MAPS.has(normalizedMapRaw) ? normalizedMapRaw : 'Bermuda';
        const modeInput = String(args.mode || '').trim();
        const normalizedModeRaw = (
          modeInput.toLowerCase() === '1v1' || modeInput.toLowerCase() === '1 vs 1'
            ? '1v1'
            : modeInput
        ) as TournamentMode;
        const defaultMode: TournamentMode = map === 'Lone Wolf' ? '1v1' : 'Squad';
        const mode: TournamentMode = VALID_MODES.has(normalizedModeRaw)
          ? normalizedModeRaw
          : defaultMode;
        const statusRaw = String(args.status || 'registration_open') as TournamentStatus;
        const status: TournamentStatus = VALID_T_STATUSES.has(statusRaw)
          ? statusRaw
          : 'registration_open';
        const tType =
          args.tournamentType === 'survivor' ||
          args.tournamentType === 'standard' ||
          args.tournamentType === 'kill_rush'
            ? (args.tournamentType as TournamentType)
            : undefined;
        const defaultSlots = map === 'Lone Wolf' || mode === '1v1' ? 2 : 48;
        const totalSlots = Math.min(200, Math.max(2, Math.floor(Number(args.totalSlots) || defaultSlots)));
        const matchDate = String(args.matchDate || new Date().toISOString().slice(0, 10)).trim();
        const matchTime = String(args.matchTime || '20:00').trim();
        const parsedDate = new Date(`${matchDate}T${matchTime}`);
        const matchTimestamp = Number.isNaN(parsedDate.getTime())
          ? undefined
          : Timestamp.fromDate(parsedDate);
        const posRewards = Array.isArray(args.positionRewards)
          ? serializePositionRewards(args.positionRewards as PositionRewardEntry[], 'array')
          : undefined;

        const id = makeSafeId('trn');
        const payload = stripUndefined({
          id,
          title,
          mode,
          tournamentType: tType,
          map,
          matchDate,
          matchTime,
          entryFee: Math.max(0, Number(args.entryFee) || 0),
          prizePool: Math.max(0, Number(args.prizePool) || 0),
          totalSlots,
          availableSlots: totalSlots,
          perKillReward: Math.max(0, Number(args.perKillReward) || 0),
          positionRewards: posRewards,
          status,
          organizerName: 'JA BATTLE Official',
          matchTimestamp,
          rules:
            typeof args.rules === 'string' && args.rules.trim()
              ? args.rules.trim()
              : 'No emulators, no teaming, no hacks. Room ID and password released before match start.',
          roomReleased: false,
          cancelDeadlineMinutes: 30,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        let usedCompatFallback = false;
        try {
          await setDoc(doc(db, 'tournaments', id), payload);
        } catch (firstErr) {
          const errCode = (firstErr as { code?: string })?.code || '';
          const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          const isPermDenied =
            errCode === 'permission-denied' ||
            errMsg.toLowerCase().includes('missing or insufficient permissions');
          if (!isPermDenied || (mode !== '1v1' && map !== 'Lone Wolf')) {
            throw firstErr;
          }
          await setDoc(
            doc(db, 'tournaments', id),
            stripUndefined({
              ...payload,
              mode: mode === '1v1' ? 'Solo' : mode,
              map: map === 'Lone Wolf' ? 'Bermuda' : map,
              rules: appendLoneWolfRule(String(payload.rules || '')),
            })
          );
          usedCompatFallback = true;
        }
        await writeAuditLog(
          `AI created tournament "${title}" (${status}${usedCompatFallback ? ', Lone Wolf compat' : ''})`,
          `tournaments/${id}`
        );
        return {
          ok: true,
          id,
          title,
          mode,
          map,
          totalSlots,
          matchDate,
          matchTime,
          status,
          ...(usedCompatFallback
            ? {
                note: 'Saved with compatible Firestore fields (Solo / Bermuda, 2 slots, Lone Wolf 1v1 noted in rules) because Player App firestore.rules restricts mode/map enums.',
              }
            : {}),
        };
      }

      case 'update_tournament_status': {
        const tournamentId = String(args.tournamentId || '').trim();
        const status = String(args.status || '').trim() as TournamentStatus;
        if (!tournamentId || !VALID_T_STATUSES.has(status)) {
          return { error: 'Valid tournamentId and status are required.' };
        }
        await updateDoc(doc(db, 'tournaments', tournamentId), {
          status,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog(`AI set tournament ${tournamentId} status to ${status}`, `tournaments/${tournamentId}`);
        return { ok: true, tournamentId, status };
      }

      case 'set_room_credentials': {
        const tournamentId = String(args.tournamentId || '').trim();
        const roomId = String(args.roomId || '').trim();
        const roomPassword = String(args.roomPassword || '').trim();
        const note = typeof args.note === 'string' ? args.note.trim() : '';
        const releaseNow = Boolean(args.releaseNow);
        if (!tournamentId || !roomId || !roomPassword) {
          return { error: 'tournamentId, roomId, and roomPassword are required.' };
        }
        const now = serverTimestamp();
        const releaseAt = Timestamp.fromDate(new Date());
        const batch = writeBatch(db);
        batch.set(
          doc(db, 'tournaments', tournamentId, 'roomCredentials', 'details'),
          stripUndefined({
            tournamentId,
            roomId,
            roomPassword,
            releaseAt,
            note: note || undefined,
            updatedAt: now,
          })
        );
        if (releaseNow) {
          batch.update(doc(db, 'tournaments', tournamentId), {
            roomReleased: true,
            roomReleaseAt: releaseAt,
            updatedAt: now,
          });
        }
        const audit = buildAuditLogPayload(
          `AI updated room credentials for ${tournamentId}${releaseNow ? ' & released' : ''}`,
          `tournaments/${tournamentId}/roomCredentials/details`
        );
        batch.set(doc(db, 'auditLogs', audit.id), audit.data);
        await batch.commit();

        let notified = 0;
        if (releaseNow) {
          const regSnap = await getDocs(
            query(
              collection(db, 'registrations'),
              where('tournamentId', '==', tournamentId),
              where('status', '==', 'confirmed'),
              limit(200)
            )
          );
          const notifyBatch = writeBatch(db);
          regSnap.docs.forEach((d) => {
            const reg = d.data() as Registration;
            const notifId = makeSafeId('notif');
            notifyBatch.set(doc(db, 'notifications', notifId), {
              id: notifId,
              userId: reg.userId,
              title: 'Room ID & Password Released!',
              message: `Join your match "${reg.tournamentTitle || tournamentId}" now using Room ID: ${roomId} / Pass: ${roomPassword}.`,
              type: 'room',
              tournamentId,
              isRead: false,
              createdAt: serverTimestamp(),
            });
            notified += 1;
          });
          if (notified > 0) await notifyBatch.commit();
        }
        return { ok: true, tournamentId, roomId, releaseNow, notifiedPlayers: notified };
      }

      case 'manage_player_badge': {
        const userId = String(args.userId || '').trim();
        const badgeRaw = String(args.badge || '').trim().slice(0, MAX_BADGE_LABEL_LENGTH);
        const action = String(args.action || 'add').trim().toLowerCase();
        const notifyPlayer = args.notifyPlayer !== false;
        if (!userId || !badgeRaw) return { error: 'userId and badge are required.' };

        const userSnap = await getDoc(doc(db, 'users', userId));
        if (!userSnap.exists()) return { error: `Player "${userId}" not found.` };
        const userData = userSnap.data() as UserProfile;
        const current = normalizeBadges(userData.badges);
        const canonical = isVBadge(badgeRaw)
          ? 'V Badge'
          : isProBadge(badgeRaw)
          ? 'Pro Badge'
          : badgeRaw;

        let next: string[];
        if (action === 'remove') {
          next = current.filter((b) => b.toLowerCase() !== canonical.toLowerCase());
        } else {
          if (
            !current.some((b) => b.toLowerCase() === canonical.toLowerCase()) &&
            current.length >= MAX_PLAYER_BADGES
          ) {
            return { error: `Player already has the maximum ${MAX_PLAYER_BADGES} badges.` };
          }
          next = normalizeBadges([canonical, ...current]);
        }

        const batch = writeBatch(db);
        batch.update(doc(db, 'users', userId), {
          badges: next,
          updatedAt: serverTimestamp(),
        });
        if (action !== 'remove' && notifyPlayer) {
          const notifId = makeSafeId('notif');
          batch.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId,
            title: 'New Badge Awarded!',
            message: `Congratulations! An admin awarded you: ${canonical}.`,
            type: 'general',
            isRead: false,
            createdAt: serverTimestamp(),
          });
        }
        const audit = buildAuditLogPayload(
          `AI ${action === 'remove' ? 'removed' : 'awarded'} badge "${canonical}" for ${
            userData.fullName || userData.email
          }`,
          `users/${userId}`
        );
        batch.set(doc(db, 'auditLogs', audit.id), audit.data);
        await batch.commit();
        return { ok: true, userId, action, badge: canonical, badges: next };
      }

      case 'create_announcement': {
        const title = String(args.title || '').trim();
        const body = String(args.body || '').trim();
        const prioRaw = String(args.priority || 'normal') as AnnouncementPriority;
        const priority: AnnouncementPriority =
          prioRaw === 'high' || prioRaw === 'urgent' ? prioRaw : 'normal';
        const pinned = Boolean(args.pinned);
        if (!title || !body) return { error: 'title and body are required.' };
        const id = makeSafeId('ann');
        await setDoc(doc(db, 'announcements', id), {
          id,
          title,
          body,
          priority,
          pinned,
          active: true,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog(`AI created announcement "${title}"`, `announcements/${id}`);
        return { ok: true, id, title, priority, pinned };
      }

      case 'send_notification': {
        const userId = String(args.userId || 'all').trim();
        const title = String(args.title || '').trim();
        const message = String(args.message || '').trim();
        const type = String(args.type || 'general').trim();
        if (!title || !message) return { error: 'title and message are required.' };
        const id = makeSafeId('notif');
        await setDoc(
          doc(db, 'notifications', id),
          stripUndefined({
            id,
            userId,
            title,
            message,
            type,
            tournamentId:
              typeof args.tournamentId === 'string' && args.tournamentId.trim()
                ? args.tournamentId.trim()
                : undefined,
            isRead: false,
            createdAt: serverTimestamp(),
          })
        );
        await writeAuditLog(`AI sent notification "${title}" to ${userId}`, `notifications/${id}`);
        return { ok: true, id, userId, title };
      }

      case 'set_match_result_draft': {
        const tournamentId = String(args.tournamentId || '').trim();
        const userId = String(args.userId || '').trim();
        const playerName = String(args.playerName || '').trim();
        if (!tournamentId || !userId || !playerName) {
          return { error: 'tournamentId, userId, and playerName are required.' };
        }
        const tSnap = await getDoc(doc(db, 'tournaments', tournamentId));
        const tTitle = tSnap.exists() ? (tSnap.data() as Tournament).title : undefined;
        const saved = await saveMatchResultDraft({
          tournamentId,
          tournamentTitle: tTitle,
          userId,
          playerName,
          freeFireIgn: typeof args.freeFireIgn === 'string' ? args.freeFireIgn : '',
          position: Number(args.position) || 1,
          kills: Number(args.kills) || 0,
          killReward: Number(args.killReward) || 0,
          placementReward: Number(args.placementReward) || 0,
          outcome: (String(args.outcome || 'winner') as ResultOutcome),
        });
        return {
          ok: true,
          resultId: saved.id,
          position: saved.position,
          kills: saved.kills,
          winningAmount: saved.winningAmount,
          published: saved.published,
        };
      }

      case 'reply_support_ticket': {
        const ticketId = String(args.ticketId || '').trim();
        const reply = String(args.reply || '').trim();
        const statusRaw = String(args.status || 'resolved') as SupportStatus;
        const status: SupportStatus =
          statusRaw === 'open' ||
          statusRaw === 'in_progress' ||
          statusRaw === 'resolved' ||
          statusRaw === 'closed'
            ? statusRaw
            : 'resolved';
        if (!ticketId || !reply) return { error: 'ticketId and reply are required.' };
        await updateDoc(doc(db, 'supportTickets', ticketId), {
          adminReply: reply,
          status,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog(`AI replied to support ticket ${ticketId} (${status})`, `supportTickets/${ticketId}`);
        return { ok: true, ticketId, status };
      }

      case 'approve_or_reject_deposit': {
        const requestId = String(args.requestId || '').trim();
        const decision = String(args.decision || '').trim().toLowerCase();
        const note = typeof args.note === 'string' ? args.note.trim() : '';
        if (!requestId || (decision !== 'approve' && decision !== 'reject')) {
          return { error: 'requestId and decision ("approve" or "reject") are required.' };
        }
        const reqRef = doc(db, 'depositRequests', requestId);
        let finalAmount = 0;
        let finalUser = '';
        await runTransaction(db, async (tx) => {
          const reqSnap = await tx.get(reqRef);
          if (!reqSnap.exists()) throw new Error('Deposit request not found.');
          const reqData = reqSnap.data() as DepositRequest;
          if (reqData.status !== 'pending') {
            throw new Error(`Deposit request is already ${reqData.status}.`);
          }
          finalAmount = Math.max(0, Number(reqData.amount) || 0);
          finalUser = reqData.userName;
          const now = serverTimestamp();

          if (decision === 'approve') {
            const walletRef = doc(db, 'wallets', reqData.userId);
            const userRef = doc(db, 'users', reqData.userId);
            const [wSnap, uSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);
            const wData = wSnap.exists() ? (wSnap.data() as Wallet) : null;
            const uData = uSnap.exists() ? uSnap.data() : null;
            const before = wData
              ? Number(wData.availableBalance) || 0
              : Number(uData?.walletBalance) || 0;
            const after = before + finalAmount;

            tx.update(reqRef, stripUndefined({ status: 'approved', adminNote: note || 'Approved via AI assistant', updatedAt: now }));
            tx.set(walletRef, {
              userId: reqData.userId,
              availableBalance: after,
              totalDeposited: (Number(wData?.totalDeposited) || 0) + finalAmount,
              totalWithdrawn: Number(wData?.totalWithdrawn) || 0,
              totalWinnings: Number(wData?.totalWinnings) || 0,
              totalSpent: Number(wData?.totalSpent) || 0,
              currency: 'PKR',
              updatedAt: now,
            });
            if (uSnap.exists()) {
              tx.update(userRef, { walletBalance: after, updatedAt: now });
            }
            const txId = makeSafeId('tx');
            tx.set(doc(db, 'transactions', txId), {
              id: txId,
              userId: reqData.userId,
              type: 'deposit',
              amount: finalAmount,
              balanceBefore: before,
              balanceAfter: after,
              status: 'completed',
              referenceId: reqData.id || requestId,
              description: `Deposit approved via ${reqData.methodName}`,
              createdAt: now,
            });
            const notifId = makeSafeId('notif');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              userId: reqData.userId,
              title: 'Deposit Approved!',
              message: `${formatCurrency(finalAmount)} has been credited to your wallet.`,
              type: 'wallet',
              isRead: false,
              createdAt: now,
            });
            const audit = buildAuditLogPayload(
              `AI approved deposit ${formatCurrency(finalAmount)} for ${finalUser}`,
              `depositRequests/${requestId}`
            );
            tx.set(doc(db, 'auditLogs', audit.id), audit.data);
          } else {
            tx.update(reqRef, stripUndefined({ status: 'rejected', adminNote: note || 'Rejected by admin', updatedAt: now }));
            const notifId = makeSafeId('notif');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              userId: reqData.userId,
              title: 'Deposit Rejected',
              message: `Your deposit of ${formatCurrency(finalAmount)} was rejected. ${note || ''}`.trim(),
              type: 'wallet',
              isRead: false,
              createdAt: now,
            });
            const audit = buildAuditLogPayload(
              `AI rejected deposit ${formatCurrency(finalAmount)} for ${finalUser}`,
              `depositRequests/${requestId}`
            );
            tx.set(doc(db, 'auditLogs', audit.id), audit.data);
          }
        });
        return { ok: true, requestId, decision, amount: finalAmount, userName: finalUser };
      }

      case 'approve_or_reject_withdrawal': {
        const requestId = String(args.requestId || '').trim();
        const decision = String(args.decision || '').trim().toLowerCase();
        const note = typeof args.note === 'string' ? args.note.trim() : '';
        if (!requestId || (decision !== 'approve' && decision !== 'reject')) {
          return { error: 'requestId and decision ("approve" or "reject") are required.' };
        }
        const reqRef = doc(db, 'withdrawalRequests', requestId);
        const preSnap = await getDoc(reqRef);
        if (!preSnap.exists()) return { error: 'Withdrawal request not found.' };
        const preReq = preSnap.data() as WithdrawalRequest;

        let existingWithdrawalTx: WalletTransaction | null = null;
        try {
          const txSnap = await getDocs(
            query(
              collection(db, 'transactions'),
              where('userId', '==', preReq.userId),
              orderBy('createdAt', 'desc'),
              limit(40)
            )
          );
          const matched = txSnap.docs.find((d) => {
            const data = d.data() as WalletTransaction;
            return data.referenceId === requestId && data.type === 'withdrawal';
          });
          if (matched) existingWithdrawalTx = { ...(matched.data() as WalletTransaction), id: matched.id };
        } catch {
          // Non-fatal
        }

        let finalAmount = 0;
        let finalUser = '';
        await runTransaction(db, async (tx) => {
          const reqSnap = await tx.get(reqRef);
          if (!reqSnap.exists()) throw new Error('Withdrawal request not found.');
          const current = reqSnap.data() as WithdrawalRequest;
          if (current.status !== 'pending') {
            throw new Error(`Withdrawal request is already ${current.status}.`);
          }
          finalAmount = Math.max(0, Number(current.amount) || 0);
          finalUser = current.userName;
          const now = serverTimestamp();

          const walletRef = doc(db, 'wallets', current.userId);
          const userRef = doc(db, 'users', current.userId);
          const [wSnap, uSnap] = await Promise.all([tx.get(walletRef), tx.get(userRef)]);
          const wData = wSnap.exists() ? (wSnap.data() as Wallet) : null;
          const uData = uSnap.exists() ? uSnap.data() : null;
          const currentBalance = wData
            ? Number(wData.availableBalance) || 0
            : Number(uData?.walletBalance) || 0;

          if (decision === 'approve') {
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
                userId: current.userId,
                availableBalance: currentBalance,
                totalDeposited: Number(wData?.totalDeposited) || 0,
                totalWithdrawn: (Number(wData?.totalWithdrawn) || 0) + finalAmount,
                totalWinnings: Number(wData?.totalWinnings) || 0,
                totalSpent: Number(wData?.totalSpent) || 0,
                currency: 'PKR',
                updatedAt: now,
              });
            }
            if (!existingWithdrawalTx) {
              const txId = makeSafeId('tx');
              tx.set(doc(db, 'transactions', txId), {
                id: txId,
                userId: current.userId,
                type: 'withdrawal',
                amount: finalAmount,
                balanceBefore: currentBalance + finalAmount,
                balanceAfter: currentBalance,
                status: 'completed',
                referenceId: requestId,
                description: `Withdrawal paid to ${current.methodName} (${current.accountNumber})`,
                createdAt: now,
              });
            }
            const notifId = makeSafeId('notif');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              userId: current.userId,
              title: 'Withdrawal Approved',
              message: `${formatCurrency(finalAmount)} has been sent to your ${current.methodName} account (${current.accountNumber}).`,
              type: 'wallet',
              isRead: false,
              createdAt: now,
            });
            const audit = buildAuditLogPayload(
              `AI approved withdrawal ${formatCurrency(finalAmount)} for ${finalUser}`,
              `withdrawalRequests/${requestId}`
            );
            tx.set(doc(db, 'auditLogs', audit.id), audit.data);
          } else {
            const after = currentBalance + finalAmount;
            tx.update(
              reqRef,
              stripUndefined({
                status: 'rejected',
                adminNote: note || 'Rejected by admin (refunded to wallet)',
                updatedAt: now,
              })
            );
            tx.set(walletRef, {
              userId: current.userId,
              availableBalance: after,
              totalDeposited: Number(wData?.totalDeposited) || 0,
              totalWithdrawn:
                existingWithdrawalTx?.status === 'completed'
                  ? Math.max(0, (Number(wData?.totalWithdrawn) || 0) - finalAmount)
                  : Number(wData?.totalWithdrawn) || 0,
              totalWinnings: Number(wData?.totalWinnings) || 0,
              totalSpent: Number(wData?.totalSpent) || 0,
              currency: 'PKR',
              updatedAt: now,
            });
            if (uSnap.exists()) {
              tx.update(userRef, { walletBalance: after, updatedAt: now });
            }
            const txId = makeSafeId('tx');
            tx.set(doc(db, 'transactions', txId), {
              id: txId,
              userId: current.userId,
              type: 'refund',
              amount: finalAmount,
              balanceBefore: currentBalance,
              balanceAfter: after,
              status: 'completed',
              referenceId: requestId,
              description: `Refund for rejected withdrawal (${current.methodName})`,
              createdAt: now,
            });
            const notifId = makeSafeId('notif');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              userId: current.userId,
              title: 'Withdrawal Rejected & Refunded',
              message: `Your withdrawal of ${formatCurrency(finalAmount)} was rejected (${note || 'Details could not be verified'}). Amount refunded to wallet.`,
              type: 'wallet',
              isRead: false,
              createdAt: now,
            });
            const audit = buildAuditLogPayload(
              `AI rejected & refunded withdrawal ${formatCurrency(finalAmount)} for ${finalUser}`,
              `withdrawalRequests/${requestId}`
            );
            tx.set(doc(db, 'auditLogs', audit.id), audit.data);
          }
        });
        return { ok: true, requestId, decision, amount: finalAmount, userName: finalUser };
      }

      case 'update_player_account_status': {
        const userId = String(args.userId || '').trim();
        const statusRaw = String(args.status || '').trim() as AccountStatus;
        const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
        if (!userId || (statusRaw !== 'active' && statusRaw !== 'suspended' && statusRaw !== 'banned')) {
          return { error: 'Valid userId and status (active/suspended/banned) are required.' };
        }
        await updateDoc(doc(db, 'users', userId), {
          accountStatus: statusRaw,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog(
          `AI set player ${userId} accountStatus to ${statusRaw}${reason ? ` (${reason})` : ''}`,
          `users/${userId}`
        );
        return { ok: true, userId, accountStatus: statusRaw };
      }

      case 'publish_match_result': {
        const resultId = String(args.resultId || '').trim();
        if (!resultId) return { error: 'resultId is required.' };
        const snap = await getDoc(doc(db, 'results', resultId));
        if (!snap.exists()) return { error: `Result "${resultId}" not found.` };
        const target = { ...(snap.data() as MatchResult), id: snap.id };
        await publishMatchResult(target);
        return {
          ok: true,
          resultId: target.id,
          playerName: target.playerName,
          winningAmount: target.winningAmount,
        };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: parseFirestoreErrorMessage(err) };
  }
}
