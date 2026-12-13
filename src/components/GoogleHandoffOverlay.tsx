import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Smartphone, X } from 'lucide-react';
import type { AuthResponse, UserProfile } from '../../shared/types';
import {
  completeGoogleHandoff,
  fetchPendingGoogleHandoff,
  pollGoogleHandoff,
} from '../lib/api';
import { isNativeAndroid } from '../lib/nativeBridge';
import { useFirebase } from '../contexts/FirebaseContext';
import { PENDING_GOOGLE_HANDOFF_STORAGE_KEY } from './AuthModal';
import { SentinelBotLogo } from './SentinelLogoIcon';
import { Button } from '@/components/ui/button';

const ANDROID_APP_RETURN_INTENT =
  'intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=io.sentinelchart.perpview;launchFlags=0x10000000;end';

interface GoogleHandoffOverlayProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

export function GoogleHandoffOverlay({ onAuthenticated }: GoogleHandoffOverlayProps) {
  const {
    firebaseUser,
    authReady,
    signingIn,
    signInWithGoogle,
    signInWithGoogleCredential,
    getLastGoogleOAuthTokens,
  } = useFirebase();

  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;
  const signInWithGoogleCredentialRef = useRef(signInWithGoogleCredential);
  signInWithGoogleCredentialRef.current = signInWithGoogleCredential;

  const [urlHandoffId, setUrlHandoffId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const val = new URLSearchParams(window.location.search).get('google_handoff');
    return val && val.trim() ? val.trim() : null;
  });
  const [submitting, setSubmitting] = useState(false);
  const [completedUser, setCompletedUser] = useState<UserProfile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [remotePendingHandoffId, setRemotePendingHandoffId] = useState<string | null>(null);
  const [dismissedHandoffId, setDismissedHandoffId] = useState<string | null>(null);
  const [approvingRemote, setApprovingRemote] = useState(false);

  // 1. Background polling on Android APK / Web if localStorage has a pending handoffId
  useEffect(() => {
    if (urlHandoffId) return;
    let disposed = false;

    const checkLocalPending = async () => {
      if (disposed) return;
      let localId: string | null = null;
      try {
        localId = window.localStorage.getItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
      } catch {
        return;
      }
      if (!localId) return;

      try {
        const res = await pollGoogleHandoff(localId);
        if (disposed) return;
        if (res.status === 'expired') {
          try {
            window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
          } catch {
            // ignore
          }
          return;
        }
        if (res.status === 'completed' && res.token && res.user) {
          try {
            window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
          } catch {
            // ignore
          }
          if (res.googleIdToken || res.googleAccessToken) {
            await signInWithGoogleCredentialRef
              .current(res.googleIdToken, res.googleAccessToken)
              .catch(() => null);
          }
          onAuthenticatedRef.current({ token: res.token, user: res.user });
        }
      } catch {
        // Keep polling across app resume
      }
    };

    void checkLocalPending();
    const timer = setInterval(() => {
      void checkLocalPending();
    }, 1200);

    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void checkLocalPending();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible);
    }
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible);
      }
    };
  }, [urlHandoffId]);

  const firebaseUid = firebaseUser?.uid ?? null;

  // 2. Detect pending Android Google Sign-In request on an already-signed-in Desktop/Chrome session
  useEffect(() => {
    if (urlHandoffId || isNativeAndroid() || !authReady || !firebaseUid) {
      setRemotePendingHandoffId((prev) => (prev === null ? prev : null));
      return;
    }

    let disposed = false;
    const checkRemotePending = async () => {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      try {
        const localOwnId = window.localStorage.getItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
        const res = await fetchPendingGoogleHandoff();
        if (disposed) return;
        const nextId =
          res.handoffId && res.handoffId !== localOwnId ? res.handoffId : null;
        setRemotePendingHandoffId((prev) => (prev === nextId ? prev : nextId));
      } catch {
        // ignore transient errors
      }
    };

    void checkRemotePending();
    const timer = setInterval(() => {
      void checkRemotePending();
    }, 3500);
    window.addEventListener('focus', checkRemotePending);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener('focus', checkRemotePending);
    };
  }, [urlHandoffId, authReady, firebaseUid]);

  const finishHandoffWithUser = useCallback(
    async (handoffId: string, fbUser: NonNullable<typeof firebaseUser>) => {
      const firebaseIdToken = await fbUser.getIdToken();
      const { idToken: googleIdToken, accessToken: googleAccessToken } =
        getLastGoogleOAuthTokens();
      const res = await completeGoogleHandoff({
        handoffId,
        firebaseIdToken,
        googleIdToken,
        googleAccessToken,
      });
      return res.user;
    },
    [getLastGoogleOAuthTokens]
  );

  const clearUrlHandoffParam = useCallback(() => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('google_handoff');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch {
      // ignore
    }
  }, []);

  const handleCompleteInBrowser = async (forceNewPopup: boolean) => {
    if (!urlHandoffId) return;
    setError(null);
    setSubmitting(true);
    try {
      const targetUser =
        !forceNewPopup && firebaseUser ? firebaseUser : await signInWithGoogle();
      if (!targetUser) {
        setSubmitting(false);
        return;
      }
      const userProfile = await finishHandoffWithUser(urlHandoffId, targetUser);
      setCompletedUser(userProfile);
      clearUrlHandoffParam();

      setTimeout(() => {
        try {
          window.location.assign(ANDROID_APP_RETURN_INTENT);
        } catch {
          // ignore if not on Android
        }
      }, 250);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveRemoteHandoff = async () => {
    if (!remotePendingHandoffId || !firebaseUser) return;
    setApprovingRemote(true);
    try {
      await finishHandoffWithUser(remotePendingHandoffId, firebaseUser);
      setDismissedHandoffId(remotePendingHandoffId);
      setRemotePendingHandoffId(null);
    } catch {
      // ignore
    } finally {
      setApprovingRemote(false);
    }
  };

  if (urlHandoffId) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        data-testid="google-handoff-overlay"
        className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      >
        <div className="w-full max-w-md bg-popover border border-border rounded-xl shadow-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between bg-card/50">
            <div className="flex items-center gap-2.5">
              <SentinelBotLogo className="w-6 h-6" />
              <h2 className="text-sm font-semibold tracking-wide text-foreground">
                Google Sign-In · Sentinel Chart
              </h2>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                clearUrlHandoffParam();
                setUrlHandoffId(null);
              }}
              aria-label="Close Google Sign-In handoff"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="p-5 space-y-4">
            {completedUser ? (
              <div className="space-y-4">
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/40 p-3.5 flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1">
                    <p className="font-semibold text-emerald-400">
                      Signed in as {completedUser.email}
                    </p>
                    <p className="text-foreground">
                      Your Sentinel Chart Terminal Android App is now linked and syncing your
                      charts, watchlists, drawings, and alerts in real time.
                    </p>
                  </div>
                </div>

                <a
                  href={ANDROID_APP_RETURN_INTENT}
                  data-testid="return-to-android-app-btn"
                  className="w-full py-3 px-4 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>Return to Sentinel Chart Terminal App</span>
                </a>

                <button
                  type="button"
                  onClick={() => setUrlHandoffId(null)}
                  className="w-full py-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Or continue using Sentinel Chart in this browser
                </button>
              </div>
            ) : (
              <>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Tap below to sign in with your Google / Gmail account and automatically return to
                  the Sentinel Chart Terminal app.
                </p>

                {firebaseUser?.email && (
                  <Button
                    type="button"
                    data-testid="handoff-continue-current-google-btn"
                    disabled={submitting || signingIn}
                    onClick={() => void handleCompleteInBrowser(false)}
                    className="w-full h-11 text-sm font-semibold bg-primary hover:bg-primary/90 text-primary-foreground"
                  >
                    <span>
                      {submitting
                        ? 'Connecting Android App...'
                        : `Continue as ${firebaseUser.email}`}
                    </span>
                  </Button>
                )}

                <Button
                  type="button"
                  data-testid="handoff-google-popup-btn"
                  disabled={submitting || signingIn}
                  onClick={() => void handleCompleteInBrowser(true)}
                  className="w-full h-11 text-sm font-semibold text-zinc-950 bg-white hover:bg-zinc-200 gap-2.5"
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
                    {submitting || signingIn
                      ? 'Signing in with Google...'
                      : firebaseUser?.email
                        ? 'Use a different Google Account'
                        : 'Continue with Google'}
                  </span>
                </Button>

                {error && (
                  <p className="text-xs text-destructive leading-relaxed" role="alert">
                    {error}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (
    remotePendingHandoffId &&
    remotePendingHandoffId !== dismissedHandoffId &&
    firebaseUser?.email
  ) {
    return (
      <div
        data-testid="remote-android-handoff-banner"
        className="fixed top-12 left-1/2 -translate-x-1/2 z-[80] max-w-lg w-[calc(100%-1.5rem)] bg-popover border border-chart-2/60 rounded-lg shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs backdrop-blur-md"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Smartphone className="w-4 h-4 text-chart-1 shrink-0" />
          <span className="text-foreground truncate">
            Android App Google Sign-In requested for{' '}
            <strong className="text-foreground font-semibold">{firebaseUser.email}</strong>
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            size="xs"
            disabled={approvingRemote}
            onClick={() => void handleApproveRemoteHandoff()}
            className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 font-semibold"
          >
            {approvingRemote ? 'Approving...' : 'Approve'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setDismissedHandoffId(remotePendingHandoffId)}
            aria-label="Dismiss Android sign-in request"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  return null;
}
