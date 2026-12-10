import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, RefreshCw, X } from 'lucide-react';
import type { AuthResponse } from '../../shared/types';
import {
  exchangeFirebaseSession,
  pollGoogleHandoff,
  startGoogleHandoff,
} from '../lib/api';
import { resolvedFirebaseConfig } from '../lib/firebaseConfig';
import { getApiBaseUrl, isNativeAndroid } from '../lib/nativeBridge';
import { useFirebase } from '../contexts/FirebaseContext';
import { SentinelBotLogo } from './SentinelLogoIcon';

export const PENDING_GOOGLE_HANDOFF_STORAGE_KEY = 'sentinel_pending_google_handoff_id';

export function buildExternalGoogleHandoffUrl(handoffId: string): string {
  const baseOrigin = (
    getApiBaseUrl() ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/, '');
  const targetUrl = `${baseOrigin}/?google_handoff=${encodeURIComponent(handoffId)}`;
  const authDomain = resolvedFirebaseConfig.authDomain?.trim();
  if (!authDomain) {
    return targetUrl;
  }

  // On Capacitor Android APK, navigating to firebaseapp.com (a host outside allowNavigation)
  // triggers Capacitor's Bridge.launchIntent to open the system browser (Chrome/Brave) while
  // keeping the APK WebView intact, and grants first-party user activation on firebaseapp.com.
  const params = new URLSearchParams({
    fdlDomain: '1',
    platform: 'android_non_gmscore',
    appIdentifier: 'io.sentinelchart.perpview',
    authDomain,
    appName: 'Sentinel Chart Terminal',
    link: targetUrl,
  });
  return `https://${authDomain}/__/auth/handler?${params.toString()}`;
}

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (auth: AuthResponse) => void;
  firebaseUsername?: string | null;
  userEmail?: string | null;
  onSaveFirebaseUsername?: (username: string | null) => Promise<string | null>;
  onLogout?: () => void;
}

export function AuthModal({
  open,
  onClose,
  onAuthenticated,
  firebaseUsername = null,
  userEmail = null,
  onSaveFirebaseUsername,
  onLogout,
}: AuthModalProps) {
  const {
    firebaseUser,
    userDocReady,
    signInWithGoogle,
    signInWithGoogleCredential,
    signingIn,
    firebaseError,
    clearFirebaseError,
  } = useFirebase();

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;
  const signInWithGoogleCredentialRef = useRef(signInWithGoogleCredential);
  signInWithGoogleCredentialRef.current = signInWithGoogleCredential;

  const [startingHandoff, setStartingHandoff] = useState(false);
  const [usernameInput, setUsernameInput] = useState(firebaseUsername ?? '');
  const [savingUsername, setSavingUsername] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null);
  const [pendingHandoffId, setPendingHandoffId] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined'
        ? window.localStorage.getItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY)
        : null;
    } catch {
      return null;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const nativeAndroid = isNativeAndroid();

  useEffect(() => {
    if (!open) return;
    setUsernameInput(firebaseUsername ?? '');
    setUsernameStatus(null);
    setError(null);
  }, [open, firebaseUsername]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const checkPendingHandoff = useCallback(async (handoffId: string) => {
    try {
      const res = await pollGoogleHandoff(handoffId);
      if (res.status === 'expired') {
        try {
          window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
        } catch {
          // ignore
        }
        setPendingHandoffId((prev) => (prev === null ? prev : null));
        return;
      }
      if (res.status === 'completed' && res.token && res.user) {
        try {
          window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
        } catch {
          // ignore
        }
        setPendingHandoffId((prev) => (prev === null ? prev : null));
        if (res.googleIdToken || res.googleAccessToken) {
          await signInWithGoogleCredentialRef
            .current(res.googleIdToken, res.googleAccessToken)
            .catch(() => null);
        }
        onAuthenticatedRef.current({ token: res.token, user: res.user });
        onCloseRef.current();
      }
    } catch {
      // Keep polling across transient network switches while returning from browser
    }
  }, []);

  useEffect(() => {
    if (!open || !pendingHandoffId) return;
    void checkPendingHandoff(pendingHandoffId);
    const interval = setInterval(() => {
      void checkPendingHandoff(pendingHandoffId);
    }, 1000);
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void checkPendingHandoff(pendingHandoffId);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible);
    }
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocusOrVisible);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible);
      }
    };
  }, [open, pendingHandoffId, checkPendingHandoff]);

  if (!open) return null;

  async function launchAndroidOrExternalGoogleHandoff(): Promise<void> {
    setError(null);
    clearFirebaseError();
    setStartingHandoff(true);
    try {
      const { handoffId } = await startGoogleHandoff();
      try {
        window.localStorage.setItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY, handoffId);
      } catch {
        // ignore
      }
      setPendingHandoffId(handoffId);
      const handoffUrl = buildExternalGoogleHandoffUrl(handoffId);
      window.location.assign(handoffUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Google Sign-In');
    } finally {
      setStartingHandoff(false);
    }
  }

  async function handleGoogleSignIn(): Promise<void> {
    setError(null);
    clearFirebaseError();

    if (nativeAndroid) {
      await launchAndroidOrExternalGoogleHandoff();
      return;
    }

    try {
      const fbUser = await signInWithGoogle();
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          if (idToken) {
            const authRes = await exchangeFirebaseSession(idToken);
            onAuthenticated(authRes);
          }
        } catch {
          // App.tsx Firebase bridge will also exchange the session automatically
        }
        onClose();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      setError(msg);
    }
  }

  async function handleSaveUsernameSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!onSaveFirebaseUsername || savingUsername) return;
    setError(null);
    setUsernameStatus(null);
    setSavingUsername(true);
    try {
      const saved = await onSaveFirebaseUsername(usernameInput);
      setUsernameInput(saved ?? '');
      setUsernameStatus(
        saved
          ? `Saved Firebase username "${saved}" for chart snapshots.`
          : 'Cleared snapshot username.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Firebase username.');
    } finally {
      setSavingUsername(false);
    }
  }

  async function handleClearUsername(): Promise<void> {
    if (!onSaveFirebaseUsername || savingUsername) return;
    setError(null);
    setUsernameStatus(null);
    setSavingUsername(true);
    try {
      await onSaveFirebaseUsername(null);
      setUsernameInput('');
      setUsernameStatus('Removed snapshot username. Snapshots will hide personal name.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear Firebase username.');
    } finally {
      setSavingUsername(false);
    }
  }

  const activeEmail = userEmail || firebaseUser?.email || null;
  const isFirebaseSignedIn = Boolean(firebaseUser);
  const previewName = usernameInput.trim().replace(/^@+/, '');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      data-testid="auth-modal-backdrop"
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-[#04060d]/92 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
    >
      <div
        data-testid="auth-modal-card"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-[#0c1326] border border-[#1e2d4a] rounded-lg shadow-2xl"
      >
        <div className="px-5 py-4 border-b border-[#18243c] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SentinelBotLogo className="w-6 h-6" />
            <h2
              id="auth-modal-title"
              className="font-sentinel text-base font-bold tracking-wider uppercase text-[#e6eefc]"
            >
              {isFirebaseSignedIn ? 'Firebase Account & Username' : 'Sign In to Sentinel Chart Terminal'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="text-[#93a7c8] hover:text-[#e6eefc] p-1 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isFirebaseSignedIn ? (
            <>
              <div className="rounded-lg bg-[#070b16] border border-[#18243c] p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#00ff9d]">
                    Firebase Cloud Synced
                  </span>
                  {firebaseUsername && (
                    <span className="text-[11px] font-mono-tabular text-[#00e0ff]">
                      @{firebaseUsername}
                    </span>
                  )}
                </div>
                {activeEmail && (
                  <p className="text-xs text-[#93a7c8] truncate">{activeEmail}</p>
                )}
              </div>

              <form onSubmit={(e) => void handleSaveUsernameSubmit(e)} className="space-y-3">
                <div>
                  <label
                    htmlFor="firebase-snapshot-username"
                    className="block text-xs font-semibold text-[#e6eefc] mb-1"
                  >
                    Snapshot Username
                  </label>
                  <input
                    id="firebase-snapshot-username"
                    data-testid="firebase-username-input"
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    placeholder="e.g. Gani_Trades"
                    maxLength={32}
                    disabled={savingUsername || !userDocReady}
                    className="w-full px-3 py-2 rounded-md bg-[#04060d] border border-[#1e2d4a] focus:border-[#00e0ff] outline-none text-sm text-[#e6eefc] placeholder:text-[#64779a]"
                  />
                  <p className="mt-1.5 text-[11px] text-[#93a7c8] leading-relaxed">
                    Stored in Firebase and shown on your chart snapshots instead of your Gmail full name.
                  </p>
                  <p className="mt-1 text-[11px] font-mono-tabular text-[#64779a]">
                    Snapshot preview:{' '}
                    <span className="text-[#e6eefc]">
                      {previewName ? `${previewName} created with ` : 'Created with '}
                    </span>
                    <span className="text-[#00e0ff]">Sentinel Charts</span>
                  </p>
                </div>

                {usernameStatus && (
                  <p className="text-xs text-[#00ff9d] bg-[#00ff9d]/10 border border-[#00ff9d]/30 rounded px-2.5 py-1.5">
                    {usernameStatus}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    data-testid="save-firebase-username-btn"
                    disabled={savingUsername || !userDocReady || !onSaveFirebaseUsername}
                    className="flex-1 py-2 px-3 rounded-md sentinel-grad-btn text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {savingUsername ? 'Saving...' : 'Save Username'}
                  </button>
                  {firebaseUsername && onSaveFirebaseUsername && (
                    <button
                      type="button"
                      disabled={savingUsername}
                      onClick={() => void handleClearUsername()}
                      className="py-2 px-3 rounded-md bg-[#04060d] border border-[#1e2d4a] hover:border-[#ff4d6d]/60 text-xs font-medium text-[#93a7c8] hover:text-[#ff4d6d] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </form>

              {onLogout && (
                <div className="pt-2 border-t border-[#18243c] flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onLogout();
                      onClose();
                    }}
                    className="text-xs font-medium text-[#ff4d6d] hover:underline cursor-pointer"
                  >
                    Sign Out
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-xs text-[#93a7c8] leading-relaxed">
                Sign in with your Google / Gmail account to sync charts, watchlists, drawings,
                indicators, notes, paper account, and set a custom Firebase username for snapshots.
              </p>

              <button
                type="button"
                data-testid="google-signin-btn"
                disabled={signingIn || startingHandoff}
                onClick={() => void handleGoogleSignIn()}
                className="w-full py-3 px-4 text-sm font-semibold text-[#0b0e14] bg-white hover:bg-[#e6edf3] disabled:opacity-50 rounded-md flex items-center justify-center gap-2.5 transition-colors cursor-pointer shadow-sm"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.29a12 12 0 0 0 0 10.8l4-3.1z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.1c.94-2.84 3.59-4.95 6.71-4.95z"
                  />
                </svg>
                <span>
                  {signingIn || startingHandoff
                    ? 'Connecting Google Account...'
                    : 'Continue with Google'}
                </span>
              </button>
            </>
          )}

          {pendingHandoffId && (
            <div
              data-testid="google-handoff-waiting-card"
              className="rounded-md bg-[#0b1322] border border-[#1d4ed8]/50 p-3.5 space-y-2.5 text-xs"
            >
              <div className="flex items-center gap-2 text-[#60a5fa] font-semibold">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Waiting for Gmail Sign-In confirmation...</span>
              </div>
              <p className="text-[#94a3b8] leading-relaxed">
                Complete Google Sign-In in the browser tab that opened (or tap{' '}
                <span className="text-[#e2e8f0] font-medium">Approve Android Sign-In</span> on your
                signed-in Desktop session). You will be signed in here automatically.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    window.location.assign(buildExternalGoogleHandoffUrl(pendingHandoffId));
                  }}
                  className="flex-1 py-1.5 px-2.5 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e2e8f0] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Re-open Google Sign-In</span>
                </button>
                <button
                  type="button"
                  onClick={() => void checkPendingHandoff(pendingHandoffId)}
                  className="py-1.5 px-2.5 rounded bg-[#1d4ed8] hover:bg-[#2563eb] text-white font-medium cursor-pointer"
                >
                  Check Now
                </button>
              </div>
            </div>
          )}

          {(error || firebaseError) && (
            <p className="text-xs text-[#ef4444] leading-relaxed" role="alert">
              {error ?? firebaseError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
