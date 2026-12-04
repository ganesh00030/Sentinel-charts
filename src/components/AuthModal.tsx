import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import type { AuthResponse } from '../../shared/types';
import { loginUser, registerUser } from '../lib/api';
import { isNativeAndroid } from '../lib/nativeBridge';
import { useFirebase } from '../contexts/FirebaseContext';
import { SentinelBotLogo } from './SentinelLogoIcon';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const { signInWithGoogle, signingIn, firebaseError, clearFirebaseError } = useFirebase();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nativeAndroid = isNativeAndroid();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleGoogleSignIn(): Promise<void> {
    setError(null);
    clearFirebaseError();
    try {
      const fbUser = await signInWithGoogle();
      if (fbUser) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed');
    }
  }

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    clearFirebaseError();
    setSubmitting(true);

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const auth =
        mode === 'register'
          ? await registerUser({
              email: normalizedEmail,
              password,
              displayName: displayName.trim(),
            })
          : await loginUser({ email: normalizedEmail, password });
      onAuthenticated(auth);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  }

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
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-[#11161f] border border-[#242e40] rounded-lg shadow-2xl"
      >
        <div className="px-5 py-4 border-b border-[#1f2736] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SentinelBotLogo className="w-6 h-6" />
            <h2
              id="auth-modal-title"
              className="font-sentinel text-base font-bold tracking-wider uppercase text-[#e6edf3]"
            >
              {mode === 'register' ? 'Create Sentinel Chart Terminal Account' : 'Sign In to Sentinel Chart Terminal'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="text-[#8b96a8] hover:text-[#e6edf3] p-1 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-[#8b96a8]">
            Sign in with Google to sync your charts, watchlists, drawings, indicators, notes, and
            alerts in real time across Desktop &amp; Mobile via Firebase Cloud Firestore.
          </p>

          {nativeAndroid ? (
            <div className="rounded-md bg-[#1a2232] border border-[#f59e0b]/40 px-3 py-2.5 text-xs text-[#fbbf24] space-y-1">
              <p className="font-semibold">Android App Notice</p>
              <p className="text-[#cbd5e1] leading-relaxed">
                Android WebView blocks Google OAuth popups from returning from external browsers.
                Use your <span className="text-white font-medium">Terminal Account</span> below, or
                open this URL in Chrome / Brave (with Shields off for this site) for Google Sign-In.
              </p>
            </div>
          ) : (
            <button
              type="button"
              data-testid="google-signin-btn"
              disabled={signingIn || submitting}
              onClick={() => void handleGoogleSignIn()}
              className="w-full py-2.5 px-3 text-sm font-semibold text-[#0b0e14] bg-white hover:bg-[#e6edf3] disabled:opacity-50 rounded-md flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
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
              <span>{signingIn ? 'Connecting Google Account...' : 'Continue with Google'}</span>
            </button>
          )}

          {!error && firebaseError && (
            <p className="text-xs text-[#ef4444]" role="alert">
              {firebaseError}
            </p>
          )}

          <div className="flex items-center gap-2 text-[11px] text-[#64748b]">
            <span className="h-px flex-1 bg-[#1f2736]" />
            <span>or terminal account</span>
            <span className="h-px flex-1 bg-[#1f2736]" />
          </div>

          <div className="flex gap-1 p-1 bg-[#0b0e14] border border-[#1f2736] rounded-md">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#1c2434] text-[#e6edf3]'
                  : 'text-[#8b96a8] hover:text-[#e6edf3]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#1c2434] text-[#e6edf3]'
                  : 'text-[#8b96a8] hover:text-[#e6edf3]'
              }`}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <div className="space-y-1">
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#c9d1d9]">
                  Display Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={48}
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full bg-[#0b0e14] border border-[#242e40] rounded-md px-3 py-2 text-sm text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                />
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#c9d1d9]">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trader@example.com"
                className="w-full bg-[#0b0e14] border border-[#242e40] rounded-md px-3 py-2 text-sm text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="auth-password" className="block text-xs font-medium text-[#c9d1d9]">
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full bg-[#0b0e14] border border-[#242e40] rounded-md pl-3 pr-10 py-2 text-sm text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8b96a8] hover:text-[#e6edf3] p-1 cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <p className="text-xs text-[#ef4444]" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 text-sm font-semibold text-white bg-[#3b82f6] rounded-md hover:bg-[#2563eb] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting
                ? 'Authenticating...'
                : mode === 'register'
                  ? 'Create Account & Sync'
                  : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
