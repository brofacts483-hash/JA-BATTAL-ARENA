import type { Timestamp } from 'firebase/firestore';

export type TournamentMode = '1v1' | 'Solo' | 'Duo' | 'Squad';
export type TournamentType = 'survivor' | 'standard' | 'kill_rush';
export type TournamentMap =
  | 'Bermuda'
  | 'Purgatory'
  | 'Kalahari'
  | 'Alpine'
  | 'NeXTerra'
  | 'Lone Wolf';
export type TournamentStatus =
  | 'draft'
  | 'upcoming'
  | 'registration_open'
  | 'registration_closed'
  | 'live'
  | 'completed'
  | 'cancelled';

export interface PositionRewardEntry {
  position: number;
  reward: number;
}

export type PositionRewardsField = PositionRewardEntry[] | Record<string, number>;

export interface Tournament {
  id: string;
  title: string;
  mode: TournamentMode;
  tournamentType?: TournamentType;
  map: TournamentMap;
  matchDate: string;
  matchTime: string;
  entryFee: number;
  prizePool: number;
  totalSlots: number;
  availableSlots: number;
  perKillReward: number;
  positionRewards?: PositionRewardsField;
  status: TournamentStatus;
  organizerName: string;
  imageUrl?: string;
  matchTimestamp?: Timestamp;
  rules?: string;
  roomReleaseAt?: Timestamp;
  roomReleased?: boolean;
  cancelDeadlineMinutes?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RoomCredentials {
  tournamentId: string;
  roomId: string;
  roomPassword: string;
  releaseAt: Timestamp;
  note?: string;
  updatedAt?: Timestamp;
}

export type UserRole = 'player' | 'admin';
export type AccountStatus = 'active' | 'suspended' | 'banned';

export interface UserProfile {
  uid: string;
  fullName: string;
  username: string;
  email: string;
  phoneNumber?: string;
  freeFireUid?: string;
  freeFireIgn?: string;
  photoUrl?: string;
  fcmToken?: string;
  role: UserRole;
  accountStatus: AccountStatus;
  walletBalance: number;
  totalMatches: number;
  totalWins: number;
  totalEarnings: number;
  badges?: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName?: string;
  permissions?: string[];
  createdAt?: Timestamp;
}

export interface RegistrationTeammate {
  name: string;
  ign?: string;
  ffUid?: string;
}

export interface Registration {
  id: string;
  tournamentId: string;
  userId: string;
  tournamentTitle: string;
  playerIgn?: string;
  playerFfUid?: string;
  mode: TournamentMode;
  teamId?: string;
  teamName?: string;
  teammates?: (string | RegistrationTeammate)[];
  entryFee: number;
  paymentStatus: 'free' | 'paid' | 'refunded';
  status: 'confirmed' | 'cancelled' | 'completed';
  registeredAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Wallet {
  userId: string;
  availableBalance: number;
  totalDeposited: number;
  totalWithdrawn: number;
  totalWinnings: number;
  totalSpent: number;
  currency: 'PKR';
  updatedAt?: Timestamp;
}

export type TransactionType = 'deposit' | 'withdrawal' | 'entry_fee' | 'winning' | 'refund';
export type TransactionStatus = 'completed' | 'pending' | 'reversed';

export interface WalletTransaction {
  id: string;
  userId: string;
  type: TransactionType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  status: TransactionStatus;
  referenceId?: string;
  description: string;
  createdAt?: Timestamp;
}

export type RequestStatus = 'pending' | 'approved' | 'rejected';

export interface DepositRequest {
  id: string;
  userId: string;
  userName: string;
  methodId: string;
  methodName: string;
  amount: number;
  transactionId: string;
  senderAccount?: string;
  screenshotUrl?: string;
  status: RequestStatus;
  adminNote?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WithdrawalRequest {
  id: string;
  userId: string;
  userName: string;
  methodId: string;
  methodName: string;
  amount: number;
  accountTitle: string;
  accountNumber: string;
  status: RequestStatus;
  adminNote?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ResultOutcome = 'pending' | 'winner' | 'runner_up' | 'eliminated' | 'disqualified';

export interface MatchResult {
  id: string;
  tournamentId: string;
  tournamentTitle?: string;
  matchId?: string;
  userId: string;
  playerName: string;
  freeFireIgn?: string;
  position: number;
  kills: number;
  killReward?: number;
  placementReward?: number;
  winningAmount: number;
  outcome: ResultOutcome;
  screenshotUrl?: string;
  published: boolean;
  verified: boolean;
  submittedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type LeaderboardPeriod = 'daily' | 'weekly' | 'monthly' | 'overall';

export interface LeaderboardEntry {
  id: string;
  userId: string;
  playerName: string;
  freeFireIgn: string;
  photoUrl?: string;
  period: LeaderboardPeriod;
  totalWins: number;
  totalKills: number;
  totalEarnings: number;
  matchesPlayed: number;
  updatedAt?: Timestamp;
}

export interface AppNotification {
  id: string;
  userId: string; // UID or 'all'
  title: string;
  message: string;
  type: string;
  tournamentId?: string;
  isRead: boolean;
  createdAt?: Timestamp;
}

export type AnnouncementPriority = 'normal' | 'high' | 'urgent';

export interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: AnnouncementPriority;
  pinned: boolean;
  active: boolean;
  createdAt?: Timestamp;
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  ctaLabel?: string;
  targetTournamentId?: string;
  order: number;
  active: boolean;
  createdAt?: Timestamp;
}

export type PaymentMethodType = 'deposit' | 'withdrawal' | 'both';

export interface PaymentMethod {
  id: string;
  name: string;
  type: PaymentMethodType;
  accountTitle: string;
  accountNumber: string;
  instructions?: string;
  minAmount: number;
  maxAmount: number;
  active: boolean;
  order: number;
}

export type SupportCategory = 'tournament' | 'wallet' | 'room' | 'account' | 'other';
export type SupportStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export interface SupportTicket {
  id: string;
  userId: string;
  userName: string;
  subject: string;
  category: SupportCategory;
  message: string;
  status: SupportStatus;
  adminReply?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface AppSettings {
  appName: string;
  currencySymbol: string;
  whatsappSupportUrl?: string;
  supportEmail?: string;
  rulesText?: string;
  faqItems?: FaqItem[];
  minDeposit: number;
  minWithdrawal: number;
  cancellationWindowMinutes?: number;
  allowResultScreenshots: boolean;
  updatedAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  action: string;
  targetPath: string;
  createdAt?: Timestamp;
}

export type AdminModuleId =
  | 'overview'
  | 'tournaments'
  | 'rooms'
  | 'deposits'
  | 'withdrawals'
  | 'results'
  | 'players'
  | 'payments'
  | 'content'
  | 'notifications'
  | 'support'
  | 'settings';
