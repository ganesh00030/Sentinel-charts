import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AuthResponse } from '../../shared/types';
import {
  exchangeFirebaseSession,
  loginUser,
  pollGoogleHandoff,
  registerUser,
  setTerminalPassword,
  startGoogleHandoff,
} from '../lib/api';
import { resolvedFirebaseConfig } from '../lib/firebaseConfig';
import {
  getApiBaseUrl,
  isNativeAndroid,
  openInAppGoogleAuthTab,
} from '../lib/nativeBridge';
import { useFirebase } from '../contexts/FirebaseContext';
import { SentinelBotLogo } from './SentinelLogoIcon';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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

type AuthTab = 'google' | 'email';
type EmailMode = 'signin' | 'register';

function GlassSection({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`p-px rounded-2xl bg-gradient-to-b from-white/[0.14] via-white/[0.06] to-white/[0.02] ${className}`}
    >
      <div className="relative rounded-[15px] bg-popover/72 backdrop-blur-md p-3.5 overflow-hidden">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.14] to-transparent"
        />
        {children}
      </div>
    </div>
  );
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

  const nativeAndroid = isNativeAndroid();

  const [authTab, setAuthTab] = useState<AuthTab>('google');
  const [emailMode, setEmailMode] = useState<EmailMode>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submittingEmail, setSubmittingEmail] = useState(false);

  const [startingHandoff, setStartingHandoff] = useState(false);
  const [usernameInput, setUsernameInput] = useState(firebaseUsername ?? '');
  const [savingUsername, setSavingUsername] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null);

  const [passwordPanelOpen, setPasswordPanelOpen] = useState(false);
  const [newTerminalPassword, setNewTerminalPassword] = useState('');
  const [currentTerminalPassword, setCurrentTerminalPassword] = useState('');
  const [showTerminalPw, setShowTerminalPw] = useState(false);
  const [savingTerminalPw, setSavingTerminalPw] = useState(false);
  const [terminalPwStatus, setTerminalPwStatus] = useState<string | null>(null);
  const [terminalPwNeedsCurrent, setTerminalPwNeedsCurrent] = useState(false);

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

  useEffect(() => {
    if (!open) return;
    setUsernameInput(firebaseUsername ?? '');
    setUsernameStatus(null);
    setTerminalPwStatus(null);
    setNewTerminalPassword('');
    setCurrentTerminalPassword('');
    setPasswordInput('');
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
      // Keep polling across transient network switches while returning from Custom Tab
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

  async function openGoogleHandoffUrl(handoffUrl: string): Promise<void> {
    if (nativeAndroid) {
      try {
        const res = await openInAppGoogleAuthTab(handoffUrl);
        if (res.opened) return;
      } catch {
        // Fallback below if Custom Tab plugin unavailable on older APK shell
      }
    }
    window.location.assign(handoffUrl);
  }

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
      await openGoogleHandoffUrl(handoffUrl);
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

  async function handleEmailAuthSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (submittingEmail) return;
    setError(null);
    clearFirebaseError();

    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (passwordInput.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (emailMode === 'register' && displayNameInput.trim().length < 2) {
      setError('Enter a display name (at least 2 characters).');
      return;
    }

    setSubmittingEmail(true);
    try {
      const authRes =
        emailMode === 'signin'
          ? await loginUser({ email: cleanEmail, password: passwordInput })
          : await registerUser({
              email: cleanEmail,
              password: passwordInput,
              displayName: displayNameInput.trim(),
            });
      try {
        window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_STORAGE_KEY);
        window.localStorage.removeItem(PENDING_GOOGLE_HANDOFF_SECRET_STORAGE_KEY);
      } catch {
        // ignore
      }
      setPendingHandoffId(null);
      setPasswordInput('');
      onAuthenticated(authRes);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : emailMode === 'signin'
            ? 'Unable to sign in with email and password.'
            : 'Unable to create account.'
      );
    } finally {
      setSubmittingEmail(false);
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
          ? `Saved username "${saved}" for chart snapshots.`
          : 'Cleared snapshot username.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save username.');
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
      setUsernameStatus('Removed snapshot username.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear username.');
    } finally {
      setSavingUsername(false);
    }
  }

  async function handleSaveTerminalPassword(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (savingTerminalPw) return;
    setError(null);
    setTerminalPwStatus(null);

    if (newTerminalPassword.length < 8 || newTerminalPassword.length > 128) {
      setError('Terminal password must be between 8 and 128 characters.');
      return;
    }

    setSavingTerminalPw(true);
    try {
      const res = await setTerminalPassword(
        newTerminalPassword,
        terminalPwNeedsCurrent ? currentTerminalPassword : undefined
      );
      if (res.token && res.user) {
        onAuthenticated({ token: res.token, user: res.user });
      }
      setNewTerminalPassword('');
      setCurrentTerminalPassword('');
      setTerminalPwNeedsCurrent(false);
      setTerminalPwStatus('Terminal password saved — you can now sign in directly with Email & Password.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save terminal password.';
      if (/current password/i.test(msg)) {
        setTerminalPwNeedsCurrent(true);
      }
      setError(msg);
    } finally {
      setSavingTerminalPw(false);
    }
  }

  const activeEmail = userEmail || firebaseUser?.email || null;
  const isFirebaseSignedIn = Boolean(firebaseUser);
  const isSignedIn = Boolean(firebaseUser || userEmail);
  const previewName = usernameInput.trim().replace(/^@+/, '');

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-testid="auth-modal-card"
        aria-labelledby="auth-modal-title"
        className="fixed top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 max-w-none w-full rounded-t-[24px] rounded-b-none p-px pb-0 sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-w-[460px] sm:rounded-[22px] sm:p-px bg-gradient-to-b from-white/[0.22] via-white/[0.08] to-white/[0.04] border-0 ring-0 gap-0 overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.92)] max-h-[92dvh] sm:max-h-[88dvh] flex flex-col"
      >
        <div className="relative flex flex-col min-h-0 flex-1 rounded-t-[23px] sm:rounded-[21px] bg-background/88 backdrop-blur-2xl overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(129,140,248,0.14),transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-chart-1/45 to-transparent"
          />

          {/* Mobile grab handle */}
          <div aria-hidden="true" className="sm:hidden relative flex justify-center pt-2.5 pb-1 shrink-0">
            <span className="h-1 w-9 rounded-full bg-white/20" />
          </div>

          <DialogHeader className="relative px-5 pt-2 pb-3.5 sm:py-4 border-b border-white/[0.07] flex-row items-center justify-between gap-3 space-y-0 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="size-9 rounded-xl bg-chart-2/14 ring-1 ring-inset ring-chart-1/25 flex items-center justify-center shrink-0">
                <SentinelBotLogo className="size-5 shrink-0" />
              </div>
              <div className="min-w-0">
                <DialogTitle
                  id="auth-modal-title"
                  className="text-[15px] font-semibold tracking-[-0.015em] text-foreground truncate"
                >
                  {isSignedIn ? 'Account & Sign-In Security' : 'Sign In to Sentinel'}
                </DialogTitle>
                <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                  {isSignedIn
                    ? 'Synced workspace, handle & terminal password'
                    : 'Stay inside the app with Email or Google'}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close authentication modal"
              className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/[0.08] shrink-0"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogHeader>

          <div className="relative p-5 pb-safe space-y-4 overflow-y-auto overscroll-contain touch-pan-y">
            {isSignedIn ? (
              <>
                <GlassSection>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11.5px] font-semibold text-emerald-400">
                      <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {isFirebaseSignedIn ? 'Google & Cloud Synced' : 'Terminal Session Active'}
                      </span>
                    </div>
                    {firebaseUsername && (
                      <span className="text-[11px] font-mono-tabular text-chart-1 font-medium">
                        @{firebaseUsername}
                      </span>
                    )}
                  </div>
                  {activeEmail && (
                    <p className="text-xs font-mono-tabular text-foreground/85 mt-1.5 truncate">
                      {activeEmail}
                    </p>
                  )}
                </GlassSection>

                {isFirebaseSignedIn && (
                  <GlassSection>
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
                          className="h-9 bg-black/25 border-white/[0.12] text-sm text-foreground"
                        />
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          Shown on exported chart snapshots instead of your full name.
                        </p>
                        <p className="text-[11px] font-mono-tabular text-muted-foreground">
                          Preview:{' '}
                          <span className="text-foreground">
                            {previewName ? `${previewName} created with ` : 'Created with '}
                          </span>
                          <span className="text-chart-1">Sentinel Charts</span>
                        </p>
                      </div>

                      {usernameStatus && (
                        <p className="flex items-start gap-1.5 text-[11.5px] text-emerald-400">
                          <Check className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{usernameStatus}</span>
                        </p>
                      )}

                      <div className="flex items-center gap-2">
                        <Button
                          type="submit"
                          data-testid="save-firebase-username-btn"
                          disabled={savingUsername || !userDocReady || !onSaveFirebaseUsername}
                          className="flex-1 h-9 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs"
                        >
                          {savingUsername ? 'Saving...' : 'Save Username'}
                        </Button>
                        {firebaseUsername && onSaveFirebaseUsername && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={savingUsername}
                            onClick={() => void handleClearUsername()}
                            className="h-9 rounded-lg text-xs border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08] text-muted-foreground hover:text-destructive"
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                    </form>
                  </GlassSection>
                )}

                {/* Collapsible Terminal Password setup for instant in-app email sign-in */}
                <GlassSection>
                  <button
                    type="button"
                    onClick={() => {
                      setPasswordPanelOpen((prev) => !prev);
                      setTerminalPwStatus(null);
                      setError(null);
                    }}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="size-7 rounded-lg bg-chart-2/14 ring-1 ring-inset ring-chart-1/25 flex items-center justify-center shrink-0">
                        <KeyRound className="size-3.5 text-chart-1" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-foreground leading-snug">
                          Terminal Password
                        </div>
                        <div className="text-[10.5px] text-muted-foreground truncate">
                          Sign in directly with email &amp; password inside the app
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      aria-hidden="true"
                      className={`size-4 text-muted-foreground shrink-0 transition-transform duration-150 ${
                        passwordPanelOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {passwordPanelOpen && (
                    <form
                      onSubmit={(e) => void handleSaveTerminalPassword(e)}
                      className="mt-3 pt-3 border-t border-white/[0.07] space-y-2.5"
                    >
                      {terminalPwNeedsCurrent && (
                        <div className="space-y-1">
                          <Label
                            htmlFor="current-terminal-password"
                            className="text-[11px] font-medium text-muted-foreground"
                          >
                            Current Password
                          </Label>
                          <Input
                            id="current-terminal-password"
                            type={showTerminalPw ? 'text' : 'password'}
                            value={currentTerminalPassword}
                            onChange={(e) => setCurrentTerminalPassword(e.target.value)}
                            autoComplete="current-password"
                            placeholder="Enter current password"
                            className="h-9 bg-black/25 border-white/[0.12] text-sm"
                          />
                        </div>
                      )}
                      <div className="space-y-1">
                        <Label
                          htmlFor="new-terminal-password"
                          className="text-[11px] font-medium text-muted-foreground"
                        >
                          {terminalPwNeedsCurrent ? 'New Password' : 'Set Password (8+ characters)'}
                        </Label>
                        <div className="relative">
                          <Input
                            id="new-terminal-password"
                            type={showTerminalPw ? 'text' : 'password'}
                            value={newTerminalPassword}
                            onChange={(e) => setNewTerminalPassword(e.target.value)}
                            autoComplete="new-password"
                            minLength={8}
                            maxLength={128}
                            placeholder="At least 8 characters"
                            className="h-9 pr-9 bg-black/25 border-white/[0.12] text-sm"
                          />
                          <button
                            type="button"
                            onClick={() => setShowTerminalPw((v) => !v)}
                            aria-label={showTerminalPw ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            {showTerminalPw ? (
                              <EyeOff className="size-3.5" aria-hidden="true" />
                            ) : (
                              <Eye className="size-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      {terminalPwStatus && (
                        <p className="flex items-start gap-1.5 text-[11px] text-emerald-400">
                          <Check className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{terminalPwStatus}</span>
                        </p>
                      )}

                      <Button
                        type="submit"
                        disabled={savingTerminalPw || newTerminalPassword.length < 8}
                        className="w-full h-9 rounded-lg text-xs font-semibold bg-chart-2/25 border border-chart-1/40 text-chart-1 hover:bg-chart-2/35"
                      >
                        {savingTerminalPw ? 'Saving...' : 'Save Terminal Password'}
                      </Button>
                    </form>
                  )}
                </GlassSection>

                {onLogout && (
                  <div className="pt-1 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        onLogout();
                        onClose();
                      }}
                      className="gap-1.5 text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10"
                    >
                      <LogOut className="size-3.5" aria-hidden="true" />
                      <span>Sign Out</span>
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <>
                {/* Segmented Google / Email tab switcher */}
                <div
                  role="tablist"
                  aria-label="Sign-in method"
                  className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/30 border border-white/[0.08]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'google'}
                    onClick={() => {
                      setAuthTab('google');
                      setError(null);
                    }}
                    className={`h-8 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      authTab === 'google'
                        ? 'bg-white/[0.11] text-foreground shadow-sm ring-1 ring-inset ring-white/[0.14]'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Google
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'email'}
                    onClick={() => {
                      setAuthTab('email');
                      setError(null);
                    }}
                    className={`h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      authTab === 'email'
                        ? 'bg-white/[0.11] text-foreground shadow-sm ring-1 ring-inset ring-white/[0.14]'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Mail className="size-3.5" aria-hidden="true" />
                    <span>Email</span>
                  </button>
                </div>

                {authTab === 'google' ? (
                  <GlassSection>
                    <div className="space-y-3.5">
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {nativeAndroid
                          ? 'Opens Google Sign-In in a secure in-app overlay and returns automatically once confirmed — without switching apps.'
                          : 'Sign in with your Google account to sync charts, watchlists, drawings, alerts, and your custom snapshot handle.'}
                      </p>

                      <Button
                        type="button"
                        data-testid="google-signin-btn"
                        disabled={signingIn || startingHandoff}
                        onClick={() => void handleGoogleSignIn()}
                        className="w-full h-11 text-sm font-semibold text-zinc-950 bg-white hover:bg-zinc-200 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2.5 shadow-sm"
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
                            ? 'Opening Google Sign-In...'
                            : 'Continue with Google'}
                        </span>
                      </Button>

                      <p className="text-[11px] text-muted-foreground text-center leading-snug">
                        Prefer zero overlay? Switch to{' '}
                        <button
                          type="button"
                          onClick={() => setAuthTab('email')}
                          className="text-chart-1 hover:underline cursor-pointer font-medium"
                        >
                          Email &amp; Password
                        </button>
                      </p>
                    </div>
                  </GlassSection>
                ) : (
                  <GlassSection>
                    <form onSubmit={(e) => void handleEmailAuthSubmit(e)} className="space-y-3">
                      <div className="flex items-center justify-between gap-2 pb-1">
                        <span className="text-xs font-semibold text-foreground">
                          {emailMode === 'signin' ? 'Sign in directly' : 'Create terminal account'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEmailMode((m) => (m === 'signin' ? 'register' : 'signin'));
                            setError(null);
                          }}
                          className="text-[11px] font-medium text-chart-1 hover:underline cursor-pointer"
                        >
                          {emailMode === 'signin' ? 'Create account' : 'Already have an account?'}
                        </button>
                      </div>

                      {emailMode === 'register' && (
                        <div className="space-y-1">
                          <Label htmlFor="auth-display-name" className="text-[11px] text-muted-foreground">
                            Display Name
                          </Label>
                          <Input
                            id="auth-display-name"
                            type="text"
                            autoComplete="name"
                            value={displayNameInput}
                            onChange={(e) => setDisplayNameInput(e.target.value)}
                            placeholder="e.g. Alex Trader"
                            maxLength={48}
                            className="h-9 bg-black/25 border-white/[0.12] text-sm"
                          />
                        </div>
                      )}

                      <div className="space-y-1">
                        <Label htmlFor="auth-email" className="text-[11px] text-muted-foreground">
                          Email
                        </Label>
                        <Input
                          id="auth-email"
                          type="email"
                          autoComplete="email"
                          value={emailInput}
                          onChange={(e) => setEmailInput(e.target.value)}
                          placeholder="you@example.com"
                          className="h-9 bg-black/25 border-white/[0.12] text-sm"
                        />
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="auth-password" className="text-[11px] text-muted-foreground">
                          Password
                        </Label>
                        <div className="relative">
                          <Input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete={
                              emailMode === 'signin' ? 'current-password' : 'new-password'
                            }
                            value={passwordInput}
                            onChange={(e) => setPasswordInput(e.target.value)}
                            placeholder={
                              emailMode === 'signin' ? 'Enter password' : 'At least 8 characters'
                            }
                            className="h-9 pr-9 bg-black/25 border-white/[0.12] text-sm"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            {showPassword ? (
                              <EyeOff className="size-3.5" aria-hidden="true" />
                            ) : (
                              <Eye className="size-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <Button
                        type="submit"
                        disabled={submittingEmail}
                        className="w-full h-10 rounded-xl text-sm font-semibold bg-primary text-primary-foreground hover:bg-primary/90 mt-1"
                      >
                        {submittingEmail
                          ? emailMode === 'signin'
                            ? 'Signing in...'
                            : 'Creating account...'
                          : emailMode === 'signin'
                            ? 'Sign In'
                            : 'Create Account'}
                      </Button>

                      {emailMode === 'signin' && (
                        <p className="text-[10.5px] text-muted-foreground leading-relaxed text-center">
                          Signed up with Google before? Sign in once via Google to set a Terminal
                          Password.
                        </p>
                      )}
                    </form>
                  </GlassSection>
                )}
              </>
            )}

            {pendingHandoffId && (
              <div
                data-testid="google-handoff-waiting-card"
                className="p-px rounded-2xl bg-gradient-to-b from-chart-1/40 via-chart-2/20 to-white/[0.04]"
              >
                <div className="rounded-[15px] bg-popover/85 backdrop-blur-md p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 text-chart-1 font-semibold">
                    <RefreshCw className="size-3.5 animate-spin shrink-0" />
                    <span>Waiting for Google Sign-In confirmation...</span>
                  </div>
                  <p className="text-muted-foreground leading-relaxed">
                    Complete sign-in in the in-app Google overlay. You will be signed in here
                    automatically.
                  </p>
                  <div className="flex items-center gap-2 pt-0.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void openGoogleHandoffUrl(buildExternalGoogleHandoffUrl(pendingHandoffId));
                      }}
                      className="flex-1 h-8 rounded-lg text-xs border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08]"
                    >
                      Re-open Sign-In
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void checkPendingHandoff(pendingHandoffId)}
                      className="h-8 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-xs"
                    >
                      Check Now
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {(error || firebaseError) && (
              <div
                role="alert"
                className="text-xs text-destructive bg-destructive/[0.08] border border-destructive/30 rounded-xl px-3.5 py-2.5 leading-snug"
              >
                {error ?? firebaseError}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
