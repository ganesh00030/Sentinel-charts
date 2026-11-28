import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import type { AuthResponse } from '../../shared/types';
import { loginUser, registerUser } from '../lib/api';
import { SentinelBotLogo } from './SentinelLogoIcon';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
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
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md bg-[#11161f] border border-[#242e40] rounded-lg overflow-hidden">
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

          <p className="text-xs text-[#8b96a8]">
            Sync your Bybit perpetual watchlist, chart layouts, drawings, notes, and alerts across
            Desktop Web and Mobile.
          </p>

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
