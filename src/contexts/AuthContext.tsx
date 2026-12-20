import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  BOOTSTRAP_ADMIN_EMAIL,
  testConnection,
} from '../lib/firebase';
import type { AdminUserRecord } from '../types/firestore';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
  adminChecking: boolean;
  adminRecord: AdminUserRecord | null;
  authError: string | null;
  authErrorCode: string | null;
  authNotice: string | null;
  clearAuthMessages: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  sendVerificationEmail: () => Promise<void>;
  signOutUser: () => Promise<void>;
  recheckAdmin: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [adminChecking, setAdminChecking] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBootstrapAdmin, setIsBootstrapAdmin] = useState(false);
  const [adminRecord, setAdminRecord] = useState<AdminUserRecord | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const clearAuthMessages = useCallback(() => {
    setAuthError(null);
    setAuthErrorCode(null);
    setAuthNotice(null);
  }, []);

  const verifyAdmin = useCallback(async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      setIsAdmin(false);
      setIsBootstrapAdmin(false);
      setAdminRecord(null);
      setAdminChecking(false);
      return;
    }

    setAdminChecking(true);
    setAuthError(null);

    const email = (firebaseUser.email || '').toLowerCase();
    const verified = firebaseUser.emailVerified === true;

    if (verified && email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      setIsAdmin(true);
      setIsBootstrapAdmin(true);
      setAdminRecord({
        uid: firebaseUser.uid,
        email: firebaseUser.email || BOOTSTRAP_ADMIN_EMAIL,
        displayName: firebaseUser.displayName || 'Primary Admin',
        permissions: ['*'],
      });
      setAdminChecking(false);
      return;
    }

    if (!verified) {
      setIsAdmin(false);
      setIsBootstrapAdmin(false);
      setAdminRecord(null);
      setAuthError('Your account email must be verified to access the Admin Panel.');
      setAdminChecking(false);
      return;
    }

    try {
      const adminSnap = await getDoc(doc(db, 'adminUsers', firebaseUser.uid));
      if (adminSnap.exists()) {
        const data = adminSnap.data() as AdminUserRecord;
        setIsAdmin(true);
        setIsBootstrapAdmin(false);
        setAdminRecord({ ...data, uid: firebaseUser.uid });
      } else {
        setIsAdmin(false);
        setIsBootstrapAdmin(false);
        setAdminRecord(null);
      }
    } catch (err) {
      console.error('Admin verification check failed:', err);
      setIsAdmin(false);
      setIsBootstrapAdmin(false);
      setAdminRecord(null);
      setAuthError(
        err instanceof Error ? err.message : 'Unable to verify admin privileges right now.'
      );
    } finally {
      setAdminChecking(false);
    }
  }, []);

  useEffect(() => {
    testConnection();
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      void verifyAdmin(firebaseUser);
    });
    return unsubscribe;
  }, [verifyAdmin]);

  const mapAuthError = useCallback((err: unknown): { code: string | null; message: string } => {
    const code = (err as { code?: string })?.code || null;
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return {
        code,
        message: `This domain (${host}) is not yet authorized in Firebase Authentication for project gen-lang-client-0077296396.`,
      };
    }
    if (code === 'auth/operation-not-allowed') {
      return {
        code,
        message:
          'Email/Password sign-in is disabled in Firebase Console. Enable it under Authentication → Sign-in method → Email/Password.',
      };
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      return { code, message: 'Invalid email address or password.' };
    }
    if (code === 'auth/invalid-email') {
      return { code, message: 'Please enter a valid email address.' };
    }
    if (code === 'auth/too-many-requests') {
      return { code, message: 'Too many failed attempts. Please wait a moment and try again.' };
    }
    if (code === 'auth/user-disabled') {
      return { code, message: 'This account has been disabled in Firebase Authentication.' };
    }
    return {
      code,
      message: err instanceof Error ? err.message : 'Sign-in failed. Please try again.',
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    clearAuthMessages();
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || null;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      const mapped = mapAuthError(err);
      setAuthErrorCode(mapped.code);
      setAuthError(mapped.message);
    }
  }, [clearAuthMessages, mapAuthError]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      clearAuthMessages();
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } catch (err: unknown) {
        const mapped = mapAuthError(err);
        setAuthErrorCode(mapped.code);
        setAuthError(mapped.message);
      }
    },
    [clearAuthMessages, mapAuthError]
  );

  const sendPasswordReset = useCallback(
    async (email: string) => {
      clearAuthMessages();
      const trimmed = email.trim();
      if (!trimmed) {
        setAuthError('Enter your email address first to receive a password reset link.');
        return;
      }
      try {
        await sendPasswordResetEmail(auth, trimmed);
        setAuthNotice(`Password reset link sent to ${trimmed}. Check your inbox or spam folder.`);
      } catch (err: unknown) {
        const mapped = mapAuthError(err);
        setAuthErrorCode(mapped.code);
        setAuthError(mapped.message);
      }
    },
    [clearAuthMessages, mapAuthError]
  );

  const sendVerificationEmail = useCallback(async () => {
    clearAuthMessages();
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
      setAuthNotice(
        `Verification email sent to ${auth.currentUser.email}. Click the link in your inbox, then press Recheck Access.`
      );
    } catch (err: unknown) {
      const mapped = mapAuthError(err);
      setAuthErrorCode(mapped.code);
      setAuthError(mapped.message);
    }
  }, [clearAuthMessages, mapAuthError]);

  const signOutUser = useCallback(async () => {
    clearAuthMessages();
    await signOut(auth);
  }, [clearAuthMessages]);

  const recheckAdmin = useCallback(async () => {
    clearAuthMessages();
    if (auth.currentUser) {
      try {
        await auth.currentUser.reload();
        await auth.currentUser.getIdToken(true);
        setUser(auth.currentUser);
      } catch (err) {
        console.error('Failed to reload user token:', err);
      }
    }
    await verifyAdmin(auth.currentUser);
  }, [clearAuthMessages, verifyAdmin]);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        isBootstrapAdmin,
        adminChecking,
        adminRecord,
        authError,
        authErrorCode,
        authNotice,
        clearAuthMessages,
        signInWithGoogle,
        signInWithEmail,
        sendPasswordReset,
        sendVerificationEmail,
        signOutUser,
        recheckAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
