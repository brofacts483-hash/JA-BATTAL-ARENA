/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { collection, query, where, onSnapshot, limit } from 'firebase/firestore';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LoginGate } from './components/auth/LoginGate';
import { AdminShell, type PendingCounts } from './components/layout/AdminShell';
import { OverviewModule } from './components/modules/OverviewModule';
import { TournamentsModule } from './components/modules/TournamentsModule';
import { RoomCredentialsModule } from './components/modules/RoomCredentialsModule';
import { DepositsModule } from './components/modules/DepositsModule';
import { WithdrawalsModule } from './components/modules/WithdrawalsModule';
import { ResultsModule } from './components/modules/ResultsModule';
import { PlayersModule } from './components/modules/PlayersModule';
import { PaymentMethodsModule } from './components/modules/PaymentMethodsModule';
import { ContentModule } from './components/modules/ContentModule';
import { NotificationsModule } from './components/modules/NotificationsModule';
import { SupportModule } from './components/modules/SupportModule';
import { SettingsAuditModule } from './components/modules/SettingsAuditModule';
import { AiCommandDrawer } from './components/ai/AiCommandDrawer';
import { db } from './lib/firebase';
import type { AdminModuleId } from './types/firestore';

function AdminWorkspace() {
  const { authReady, isAdmin } = useAuth();
  const [activeModule, setActiveModule] = useState<AdminModuleId>('overview');
  const [roomTournamentId, setRoomTournamentId] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [pendingCounts, setPendingCounts] = useState<PendingCounts>({
    deposits: 0,
    withdrawals: 0,
    tickets: 0,
  });

  useEffect(() => {
    if (!authReady || !isAdmin) return;

    const unsubDep = onSnapshot(
      query(collection(db, 'depositRequests'), where('status', '==', 'pending'), limit(100)),
      (snap) => setPendingCounts((p) => ({ ...p, deposits: snap.size })),
      (err) => console.error('Pending deposits listener error:', err)
    );
    const unsubWith = onSnapshot(
      query(collection(db, 'withdrawalRequests'), where('status', '==', 'pending'), limit(100)),
      (snap) => setPendingCounts((p) => ({ ...p, withdrawals: snap.size })),
      (err) => console.error('Pending withdrawals listener error:', err)
    );
    const unsubTickets = onSnapshot(
      query(collection(db, 'supportTickets'), where('status', '==', 'open'), limit(100)),
      (snap) => setPendingCounts((p) => ({ ...p, tickets: snap.size })),
      (err) => console.error('Open tickets listener error:', err)
    );

    return () => {
      unsubDep();
      unsubWith();
      unsubTickets();
    };
  }, [authReady, isAdmin]);

  return (
    <AdminShell
      activeModule={activeModule}
      onSelectModule={setActiveModule}
      pendingCounts={pendingCounts}
      onOpenAi={() => setAiOpen(true)}
    >
      {activeModule === 'overview' && (
        <OverviewModule onNavigate={setActiveModule} pendingCounts={pendingCounts} />
      )}
      {activeModule === 'tournaments' && (
        <TournamentsModule
          onNavigate={setActiveModule}
          onSelectRoomTournament={(id) => setRoomTournamentId(id)}
        />
      )}
      {activeModule === 'rooms' && (
        <RoomCredentialsModule initialTournamentId={roomTournamentId} />
      )}
      {activeModule === 'deposits' && <DepositsModule />}
      {activeModule === 'withdrawals' && <WithdrawalsModule />}
      {activeModule === 'results' && <ResultsModule />}
      {activeModule === 'players' && <PlayersModule />}
      {activeModule === 'payments' && <PaymentMethodsModule />}
      {activeModule === 'content' && <ContentModule />}
      {activeModule === 'notifications' && <NotificationsModule />}
      {activeModule === 'support' && <SupportModule />}
      {activeModule === 'settings' && <SettingsAuditModule />}
      <AiCommandDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        activeModule={activeModule}
        onNavigate={setActiveModule}
        onSelectRoomTournament={(id) => setRoomTournamentId(id)}
      />
    </AdminShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <LoginGate>
            <AdminWorkspace />
          </LoginGate>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
