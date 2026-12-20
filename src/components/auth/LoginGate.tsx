import React, { useState } from 'react';
import {
  ShieldAlert,
  LogOut,
  RefreshCw,
  Loader2,
  Copy,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Mail,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BOOTSTRAP_ADMIN_EMAIL } from '../../lib/firebase';
import firebaseConfig from '../../firebase-applet-config.json';

export const BRAND_LOGO_URL = '/assets/aistudio/JA_Battle_Arena_Emblem_addd0dc1.png';

export function BrandMark({
  className = 'h-10 w-auto',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={BRAND_LOGO_URL}
      alt="JA Battle Arena"
      referrerPolicy="no-referrer"
      className={`${className} rounded-lg object-cover border border-white/10 shrink-0 select-none`}
    />
  );
}

export function LoginGate({ children }: { children: React.ReactNode }) {
  const {
    user,
    authReady,
    isAdmin,
    adminChecking,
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
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [sendingVerify, setSendingVerify] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);

  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const authSettingsUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;
  const authProvidersUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

  const handleCopyHost = () => {
    if (!currentHost) return;
    navigator.clipboard?.writeText(currentHost).then(() => {
      setCopiedHost(true);
      window.setTimeout(() => setCopiedHost(false), 2000);
    });
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    try {
      await signInWithEmail(email, password);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    setResetting(true);
    try {
      await sendPasswordReset(email);
    } finally {
      setResetting(false);
    }
  };

  const handleSendVerification = async () => {
    setSendingVerify(true);
    try {
      await sendVerificationEmail();
    } finally {
      setSendingVerify(false);
    }
  };

  if (!authReady || adminChecking) {
    return (
      <div className="min-h-screen bg-[#09090D] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4 text-center">
          <BrandMark className="w-40 h-auto shadow-lg" />
          <div className="flex items-center gap-2.5 text-sm text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#7C3AED]" />
            <span>
              {authReady ? 'Verifying administrator access...' : 'Connecting to JA BATTLE...'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#09090D] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111118] border border-white/10 rounded-xl p-8">
          <div className="flex flex-col items-center text-center mb-6">
            <BrandMark className="w-44 h-auto shadow-xl mb-4" />
            <h1 className="font-display text-3xl font-bold text-white tracking-wide leading-none">
              JA BATTLE
            </h1>
            <p className="text-xs text-zinc-400 mt-1">Admin Operations Console</p>
          </div>

          <p className="text-sm text-zinc-300 leading-relaxed mb-5">
            Sign in with your verified administrator account using Gmail &amp; password or Google.
          </p>

          {authNotice && (
            <div className="mb-4 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 leading-relaxed">
              {authNotice}
            </div>
          )}

          {authError && authErrorCode === 'auth/unauthorized-domain' ? (
            <div className="mb-5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-3 text-xs text-amber-100 leading-relaxed">
              <p className="font-semibold text-amber-300">
                Domain not authorized in Firebase Auth
              </p>
              <p>
                Add this hostname under Firebase Console → Authentication → Settings → Authorized
                domains for project{' '}
                <span className="font-mono text-white">{firebaseConfig.projectId}</span>:
              </p>
              <div className="flex items-center gap-2 bg-[#09090D] border border-white/15 rounded-md px-2.5 py-2">
                <span className="font-mono text-[11px] text-white truncate flex-1">
                  {currentHost}
                </span>
                <button
                  type="button"
                  onClick={handleCopyHost}
                  aria-label="Copy domain"
                  className="inline-flex items-center gap-1 text-[11px] text-[#EAB308] hover:text-white shrink-0"
                >
                  {copiedHost ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedHost ? 'Copied' : 'Copy'}
                </button>
              </div>
              <a
                href={authSettingsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-amber-200 hover:text-white underline underline-offset-2"
              >
                Open Firebase Auth Settings
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ) : authError && authErrorCode === 'auth/operation-not-allowed' ? (
            <div className="mb-5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 space-y-2 text-xs text-amber-100 leading-relaxed">
              <p className="font-semibold text-amber-300">Email/Password sign-in not enabled</p>
              <p>{authError}</p>
              <a
                href={authProvidersUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-amber-200 hover:text-white underline underline-offset-2"
              >
                Enable Email/Password in Firebase Console
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ) : authError ? (
            <div className="mb-5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 leading-relaxed">
              {authError}
            </div>
          ) : null}

          <form onSubmit={handleEmailSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Gmail / Email Address
              </label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (authError) clearAuthMessages();
                }}
                placeholder="brofacts483@gmail.com"
                className="w-full h-10 rounded-lg bg-[#09090D] border border-white/15 px-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#7C3AED] focus:outline-none transition-colors"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="admin-password" className="text-xs font-medium text-zinc-300">
                  Password
                </label>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={handleForgotPassword}
                  className="text-xs text-[#A78BFA] hover:text-white transition-colors disabled:opacity-50"
                >
                  {resetting ? 'Sending...' : 'Forgot password?'}
                </button>
              </div>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (authError) clearAuthMessages();
                  }}
                  placeholder="Enter your password"
                  className="w-full h-10 rounded-lg bg-[#09090D] border border-white/15 px-3 pr-10 text-sm text-white placeholder:text-zinc-500 focus:border-[#7C3AED] focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Mail className="w-4 h-4" />
              )}
              Sign in with Email
            </button>
          </form>

          <div className="my-5 flex items-center gap-3 text-xs text-zinc-500">
            <div className="h-px flex-1 bg-white/10" />
            <span>or</span>
            <div className="h-px flex-1 bg-white/10" />
          </div>

          <button
            type="button"
            onClick={signInWithGoogle}
            className="w-full h-10 rounded-lg border border-white/15 hover:bg-white/5 text-zinc-100 text-sm font-medium transition-colors flex items-center justify-center gap-2.5"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
              />
            </svg>
            Continue with Google
          </button>

          <p className="mt-6 pt-5 border-t border-white/10 text-xs text-zinc-500 leading-relaxed">
            Restricted to verified admins listed in{' '}
            <span className="font-mono text-zinc-400">adminUsers</span> or the primary owner account (
            {BOOTSTRAP_ADMIN_EMAIL}).
          </p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#09090D] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111118] border border-white/10 rounded-xl p-8">
          <div className="flex items-center gap-3 text-rose-400 mb-4">
            <ShieldAlert className="w-6 h-6 shrink-0" />
            <h1 className="font-display text-3xl font-bold text-white tracking-wide leading-none">
              Access Denied
            </h1>
          </div>

          <p className="text-sm text-zinc-300 leading-relaxed mb-4">
            This account does not have verified administrator access to the JA BATTLE Admin Panel.
          </p>

          <div className="bg-[#09090D] border border-white/10 rounded-lg p-4 mb-5 space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-zinc-500">Signed in as</span>
              <span className="font-mono text-zinc-200 truncate">{user.email || 'Unknown'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-500">Email verified</span>
              <span className={user.emailVerified ? 'text-emerald-400' : 'text-rose-400'}>
                {user.emailVerified ? 'Yes' : 'No'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-zinc-500">UID</span>
              <span className="font-mono text-zinc-400 truncate">{user.uid}</span>
            </div>
          </div>

          {authNotice && (
            <div className="mb-4 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
              {authNotice}
            </div>
          )}

          {authError && (
            <div className="mb-5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              {authError}
            </div>
          )}

          {!user.emailVerified && (
            <button
              type="button"
              disabled={sendingVerify}
              onClick={handleSendVerification}
              className="w-full mb-3 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#09090D] text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {sendingVerify ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Mail className="w-4 h-4" />
              )}
              Send Verification Email
            </button>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={recheckAdmin}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-white/10 hover:bg-white/5 text-sm font-medium text-zinc-200 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Recheck Access
            </button>
            <button
              type="button"
              onClick={signOutUser}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-sm font-medium text-white transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
