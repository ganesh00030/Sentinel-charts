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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';

export const PENDING_GOOGLE_HANDOFF_STORAGE_KEY = 'sentinel_pending_google_handoff_id';
export const PENDING_GOOGLE_HANDOFF_SECRET_STORAGE_KEY = 'sentinel_pending_google_handoff_secret';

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

  const checkPendingHandoff = useCallback(async (handoffId: string) => {
    let pollSecret: string | null = null;
    try {
      pollSecret = window.localStorage.getItem(PENDING_GOOGLE_HANDOFF_SECRET_STORAGE_KEY);
    } catch {
      pollSecret = null;
    }
    if (!pollSecret) {
      try {
        window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
      } catch {
        // ignore
      }
      setPendingHandoffId((prev) => (prev === null ? prev : null));
      return;
    }

    try {
      const res = await pollGoogleHandoff(handoffId, pollSecret);
      if (res.status === 'expired') {
        try {
          window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
          window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_SECRET_STORAGE_KEY);
        } catch {
          // ignore
        }
        setPendingHandoffId((prev) => (prev === null ? prev : null));
        return;
      }
      if (res.status === 'completed' && res.token && res.user) {
        try {
          window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
          window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_SECRET_STORAGE_KEY);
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

  async function launchAndroidOrExternalGoogleHandoff(): Promise<void> {
    setError(null);
    clearFirebaseError();
    setStartingHandoff(true);
    try {
      const { handoffId, pollSecret } = await startGoogleHandoff();
      try {
        window.localStorage.setItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY, handoffId);
        window.localStorage.setItem(PENDING_GOOGLE_HANDOFF_SECRET_STORAGE_KEY, pollSecret);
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
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-testid="auth-modal-card"
        aria-labelledby="auth-modal-title"
        className="sm:max-w-md max-h-[92dvh] p-0 gap-0 overflow-hidden bg-popover border border-border rounded-xl shadow-2xl flex flex-col"
      >
        <DialogHeader className="px-5 py-3.5 border-b border-border flex-row items-center justify-between gap-2 space-y-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SentinelBotLogo className="w-6 h-6 shrink-0" />
            <DialogTitle
              id="auth-modal-title"
              className="text-sm font-semibold tracking-wide text-foreground truncate"
            >
              {isFirebaseSignedIn ? 'Firebase Account & Username' : 'Sign In to Sentinel Chart Terminal'}
            </DialogTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        <div className="p-5 space-y-4 overflow-y-auto overscroll-contain touch-pan-y">
          {isFirebaseSignedIn ? (
            <>
              <div className="rounded-lg bg-background/70 border border-border p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/12 text-emerald-400 text-[10px] font-semibold uppercase tracking-wider"
                  >
                    Firebase Cloud Synced
                  </Badge>
                  {firebaseUsername && (
                    <span className="text-[11px] font-mono-tabular text-chart-1 font-medium">
                      @{firebaseUsername}
                    </span>
                  )}
                </div>
                {activeEmail && (
                  <p className="text-xs text-muted-foreground truncate">{activeEmail}</p>
                )}
              </div>

              <form onSubmit={(e) => void handleSaveUsernameSubmit(e)} className="space-y-3">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="firebase-snapshot-username"
                    className="text-xs font-semibold text-foreground"
                  >
                    Snapshot Username
                  </Label>
                  <Input
                    id="firebase-snapshot-username"
                    data-testid="firebase-username-input"
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    placeholder="e.g. Gani_Trades"
                    maxLength={32}
                    disabled={savingUsername || !userDocReady}
                    className="h-9 bg-background/80 border-input text-sm text-foreground"
                  />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Stored in Firebase and shown on your chart snapshots instead of your Gmail full name.
                  </p>
                  <p className="text-[11px] font-mono-tabular text-muted-foreground">
                    Snapshot preview:{' '}
                    <span className="text-foreground">
                      {previewName ? `${previewName} created with ` : 'Created with '}
                    </span>
                    <span className="text-chart-1">Sentinel Charts</span>
                  </p>
                </div>

                {usernameStatus && (
                  <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/35 rounded-md px-2.5 py-1.5">
                    {usernameStatus}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  <Button
                    type="submit"
                    data-testid="save-firebase-username-btn"
                    disabled={savingUsername || !userDocReady || !onSaveFirebaseUsername}
                    className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs"
                  >
                    {savingUsername ? 'Saving...' : 'Save Username'}
                  </Button>
                  {firebaseUsername && onSaveFirebaseUsername && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={savingUsername}
                      onClick={() => void handleClearUsername()}
                      className="text-xs text-muted-foreground hover:text-destructive hover:border-destructive/50"
                    >
                      Clear
                    </Button>
                  )}
                </div>
              </form>

              {onLogout && (
                <>
                  <Separator />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        onLogout();
                        onClose();
                      }}
                      className="text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10"
                    >
                      Sign Out
                    </Button>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Sign in with your Google / Gmail account to sync charts, watchlists, drawings,
                indicators, notes, paper account, and set a custom Firebase username for snapshots.
              </p>

              <Button
                type="button"
                data-testid="google-signin-btn"
                disabled={signingIn || startingHandoff}
                onClick={() => void handleGoogleSignIn()}
                className="w-full h-11 text-sm font-semibold text-zinc-950 bg-white hover:bg-zinc-200 disabled:opacity-50 rounded-lg flex items-center justify-center gap-2.5 shadow-sm"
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
              </Button>
            </>
          )}

          {pendingHandoffId && (
            <div
              data-testid="google-handoff-waiting-card"
              className="rounded-lg bg-background/70 border border-chart-2/45 p-3.5 space-y-2.5 text-xs"
            >
              <div className="flex items-center gap-2 text-chart-1 font-semibold">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Waiting for Gmail Sign-In confirmation...</span>
              </div>
              <p className="text-muted-foreground leading-relaxed">
                Complete Google Sign-In in the browser tab that opened (or tap{' '}
                <span className="text-foreground font-medium">Approve Android Sign-In</span> on your
                signed-in Desktop session). You will be signed in here automatically.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    window.location.assign(buildExternalGoogleHandoffUrl(pendingHandoffId));
                  }}
                  className="flex-1 text-xs gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Re-open Google Sign-In</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void checkPendingHandoff(pendingHandoffId)}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs"
                >
                  Check Now
                </Button>
              </div>
            </div>
          )}

          {(error || firebaseError) && (
            <p className="text-xs text-destructive leading-relaxed" role="alert">
              {error ?? firebaseError}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
