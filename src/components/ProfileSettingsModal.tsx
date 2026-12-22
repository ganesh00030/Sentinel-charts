import { useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  Bell,
  BookmarkCheck,
  Check,
  Clock,
  Copy,
  Globe,
  HardDrive,
  LogOut,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BybitAccountSlot,
  BybitTradeStatus,
  UserProfile,
} from '../../shared/types';
import {
  FIREBASE_USERNAME_MAX_LENGTH,
  normalizeFirebaseUsernameInput,
  validateFirebaseUsername,
} from '../lib/firebaseUsername';
import { TIMEZONE_OPTIONS } from '../lib/timezones';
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

interface ProfileSettingsModalProps {
  open: boolean;
  user: UserProfile | null;
  photoUrl?: string | null;
  firebaseSignedIn: boolean;
  userDocReady: boolean;
  firebaseUsername: string | null;
  timezone: string;
  timeHoursFormat: '12h' | '24h';
  tradeBrokerMode: 'paper' | 'bybit';
  bybitStatuses: Record<BybitAccountSlot, BybitTradeStatus | null>;
  lastAutoSaveAt: string | null;
  saveStatus: string | null;
  onSaveFirebaseUsername: (username: string | null) => Promise<string | null>;
  onChangeTimezone: (tz: string) => void;
  onChangeTimeHoursFormat: (fmt: '12h' | '24h') => void;
  onChangeTradeBrokerMode: (mode: 'paper' | 'bybit') => void;
  onSaveLayoutNow: () => void;
  onOpenTradePanel: () => void;
  onOpenAlerts: () => void;
  onOpenWorkspaceSettings: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onClose: () => void;
}

export function ProfileSettingsModal({
  open,
  user,
  photoUrl = null,
  firebaseSignedIn,
  userDocReady,
  firebaseUsername,
  timezone,
  timeHoursFormat,
  tradeBrokerMode,
  bybitStatuses,
  lastAutoSaveAt,
  saveStatus,
  onSaveFirebaseUsername,
  onChangeTimezone,
  onChangeTimeHoursFormat,
  onChangeTradeBrokerMode,
  onSaveLayoutNow,
  onOpenTradePanel,
  onOpenAlerts,
  onOpenWorkspaceSettings,
  onOpenAuth,
  onLogout,
  onClose,
}: ProfileSettingsModalProps) {
  const [usernameInput, setUsernameInput] = useState(firebaseUsername ?? '');
  const [savingUsername, setSavingUsername] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'handle' | 'email' | null>(null);
  const [syncTriggered, setSyncTriggered] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUsernameInput(firebaseUsername ?? '');
    setUsernameStatus(null);
    setUsernameError(null);
    setCopiedField(null);
    setSyncTriggered(false);
  }, [open, firebaseUsername]);

  const normalizedDraft = useMemo(
    () => normalizeFirebaseUsernameInput(usernameInput),
    [usernameInput]
  );

  const liveValidation = useMemo(() => {
    if (!normalizedDraft) return null;
    return validateFirebaseUsername(normalizedDraft);
  }, [normalizedDraft]);

  const isUnchanged = normalizedDraft === (firebaseUsername ?? '');
  const canSaveUsername =
    firebaseSignedIn &&
    userDocReady &&
    !savingUsername &&
    !isUnchanged &&
    (normalizedDraft.length === 0 || liveValidation?.ok === true);

  const connectedBybitCount = useMemo(
    () => Object.values(bybitStatuses).filter((s) => s?.connected).length,
    [bybitStatuses]
  );

  const initials = useMemo(() => {
    const src = firebaseUsername || user?.displayName || user?.email || 'S';
    return src.replace(/^@+/, '').slice(0, 2).toUpperCase();
  }, [firebaseUsername, user]);

  const handleCopy = (value: string, field: 'handle' | 'email') => {
    if (!value || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1600);
    });
  };

  const handleSaveUsernameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveUsername) return;
    setUsernameError(null);
    setUsernameStatus(null);
    setSavingUsername(true);
    try {
      const saved = await onSaveFirebaseUsername(normalizedDraft || null);
      setUsernameInput(saved ?? '');
      setUsernameStatus(
        saved
          ? `Username updated to "@${saved}".`
          : 'Username cleared. Exported snapshots will hide your personal name.'
      );
    } catch (err) {
      setUsernameError(err instanceof Error ? err.message : 'Failed to update username.');
    } finally {
      setSavingUsername(false);
    }
  };

  const handleClearUsername = async () => {
    if (!firebaseSignedIn || !userDocReady || savingUsername || !firebaseUsername) return;
    setUsernameError(null);
    setUsernameStatus(null);
    setSavingUsername(true);
    try {
      await onSaveFirebaseUsername(null);
      setUsernameInput('');
      setUsernameStatus('Username removed. Exported snapshots will hide your personal name.');
    } catch (err) {
      setUsernameError(err instanceof Error ? err.message : 'Failed to clear username.');
    } finally {
      setSavingUsername(false);
    }
  };

  const handleQuickSync = () => {
    onSaveLayoutNow();
    setSyncTriggered(true);
    window.setTimeout(() => setSyncTriggered(false), 2000);
  };

  const email = user?.email ?? null;
  const previewName = normalizedDraft;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-testid="profile-settings-modal"
        aria-label="Profile Settings"
        className="fixed top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 max-w-none w-full rounded-t-[24px] rounded-b-none p-px pb-0 sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-w-[540px] sm:rounded-[22px] sm:p-px bg-gradient-to-b from-white/[0.22] via-white/[0.08] to-white/[0.04] border-0 ring-0 gap-0 overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.92)] max-h-[90dvh] sm:max-h-[86dvh] flex flex-col"
      >
        <div className="relative flex flex-col min-h-0 flex-1 rounded-t-[23px] sm:rounded-[21px] bg-background/88 backdrop-blur-2xl overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(16,185,129,0.10),transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/35 to-transparent"
          />
          <div aria-hidden="true" className="sm:hidden relative flex justify-center pt-2.5 pb-1 shrink-0">
            <span className="h-1 w-9 rounded-full bg-white/20" />
          </div>
          <DialogHeader className="relative px-5 pt-2 pb-3.5 sm:py-4 border-b border-white/[0.07] flex-row items-center justify-between gap-2 space-y-0 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="size-8 rounded-[10px] bg-emerald-500/12 ring-1 ring-inset ring-emerald-400/20 flex items-center justify-center shrink-0">
                <UserCheck className="size-4 text-emerald-400 shrink-0" aria-hidden="true" />
              </div>
              <DialogTitle className="text-[15px] font-semibold tracking-[-0.015em] text-foreground truncate">
                Profile Settings
              </DialogTitle>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close profile settings"
              className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/[0.08] shrink-0"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogHeader>

          <div className="relative p-4 sm:p-5 pb-safe space-y-4 overflow-y-auto overscroll-contain touch-pan-y">
          {/* Identity Summary Card */}
          <section className="rounded-xl bg-background/70 border border-border p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative shrink-0">
                {photoUrl ? (
                  <img
                    src={photoUrl}
                    alt={firebaseUsername || user?.displayName || 'Trader profile'}
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-full object-cover border border-border"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400 text-xs font-bold tracking-wider">
                    {initials}
                  </div>
                )}
                <span
                  className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-popover ${
                    firebaseSignedIn ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm font-semibold text-foreground truncate">
                    {firebaseUsername ? `@${firebaseUsername}` : user?.displayName || 'Trader'}
                  </span>
                  {firebaseUsername && (
                    <button
                      type="button"
                      onClick={() => handleCopy(`@${firebaseUsername}`, 'handle')}
                      title="Copy username"
                      aria-label="Copy username"
                      className="text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                    >
                      {copiedField === 'handle' ? (
                        <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
                {email && (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] text-muted-foreground truncate">{email}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(email, 'email')}
                      title="Copy email"
                      aria-label="Copy email"
                      className="text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                    >
                      {copiedField === 'email' ? (
                        <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <Badge
              variant="outline"
              className={`shrink-0 text-[10px] font-semibold uppercase tracking-wider ${
                firebaseSignedIn
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              }`}
            >
              {firebaseSignedIn ? 'Cloud Synced' : 'Local Only'}
            </Badge>
          </section>

          {/* Username & Snapshot Watermark */}
          <section className="rounded-xl bg-background/70 border border-border p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AtSign className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold text-foreground">Profile &amp; Snapshot Username</h3>
                  <p className="text-[11px] text-muted-foreground">
                    Displayed in your profile menu and exported chart / PnL snapshots instead of your Gmail name.
                  </p>
                </div>
              </div>
            </div>

            {firebaseSignedIn ? (
              <form onSubmit={(e) => void handleSaveUsernameSubmit(e)} className="space-y-2.5 pt-2 border-t border-border">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="profile-settings-username"
                      className="text-[11px] font-semibold text-foreground"
                    >
                      Username
                    </Label>
                    <span className="text-[10px] font-mono-tabular text-muted-foreground">
                      {normalizedDraft.length}/{FIREBASE_USERNAME_MAX_LENGTH}
                    </span>
                  </div>
                  <div className="relative">
                    <span
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono-tabular text-muted-foreground"
                      aria-hidden="true"
                    >
                      @
                    </span>
                    <Input
                      id="profile-settings-username"
                      data-testid="firebase-username-input"
                      type="text"
                      value={usernameInput}
                      onChange={(e) => {
                        setUsernameInput(e.target.value);
                        if (usernameError) setUsernameError(null);
                        if (usernameStatus) setUsernameStatus(null);
                      }}
                      placeholder="e.g. Gani_Trades"
                      maxLength={FIREBASE_USERNAME_MAX_LENGTH}
                      disabled={savingUsername || !userDocReady}
                      className="h-9 pl-7 bg-background/90 border-input text-xs text-foreground"
                    />
                  </div>
                  {liveValidation && !liveValidation.ok && (
                    <p className="text-[11px] text-amber-400">{liveValidation.error}</p>
                  )}
                </div>

                {/* Live Snapshot Watermark Preview */}
                <div className="rounded-md bg-popover/90 border border-border/80 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground shrink-0">
                    <Sparkles className="w-3 h-3 text-chart-2" aria-hidden="true" />
                    <span>Snapshot tag</span>
                  </span>
                  <span className="font-mono-tabular truncate text-right">
                    <span className="text-foreground">
                      {previewName ? `${previewName} created with ` : 'Created with '}
                    </span>
                    <span className="text-chart-1">Sentinel Charts</span>
                  </span>
                </div>

                {usernameStatus && (
                  <p className="flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/35 rounded-md px-2.5 py-1.5">
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{usernameStatus}</span>
                  </p>
                )}

                {usernameError && (
                  <p
                    role="alert"
                    className="text-xs text-destructive bg-destructive/10 border border-destructive/35 rounded-md px-2.5 py-1.5"
                  >
                    {usernameError}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <Button
                    type="submit"
                    size="sm"
                    data-testid="save-firebase-username-btn"
                    disabled={!canSaveUsername}
                    className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs"
                  >
                    {savingUsername ? 'Saving...' : 'Save Username'}
                  </Button>
                  {firebaseUsername && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={savingUsername || !userDocReady}
                      onClick={() => void handleClearUsername()}
                      className="text-xs text-muted-foreground hover:text-destructive hover:border-destructive/50 gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  )}
                </div>
              </form>
            ) : (
              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Connect Google sign-in to sync your custom username across devices.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    onClose();
                    onOpenAuth();
                  }}
                  className="text-chart-1 border-border hover:border-chart-2 shrink-0"
                >
                  Connect Google
                </Button>
              </div>
            )}
          </section>

          {/* Regional & Trading Defaults */}
          <section className="rounded-xl bg-background/70 border border-border p-3.5 space-y-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-xs font-semibold text-foreground">Trading &amp; Display Preferences</h3>
                <p className="text-[11px] text-muted-foreground">
                  Chart clock timezone, time format, and default execution desk.
                </p>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-border">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="profile-timezone-select" className="text-xs text-foreground shrink-0">
                  Timezone
                </Label>
                <select
                  id="profile-timezone-select"
                  value={timezone}
                  onChange={(e) => onChangeTimezone(e.target.value)}
                  className="h-8 max-w-[220px] flex-1 rounded-md border border-input bg-background/90 px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz.id} value={tz.id} className="bg-popover text-popover-foreground">
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-foreground">Clock Format</span>
                <div className="inline-flex rounded-md border border-border bg-background/80 p-0.5">
                  {(['12h', '24h'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => onChangeTimeHoursFormat(fmt)}
                      className={`px-2.5 py-1 text-[11px] font-mono-tabular font-semibold rounded transition-colors cursor-pointer ${
                        timeHoursFormat === fmt
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs text-foreground">Execution Desk</div>
                  <div className="text-[10.5px] text-muted-foreground font-mono-tabular">
                    {connectedBybitCount}/3 Bybit slots connected
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="inline-flex rounded-md border border-border bg-background/80 p-0.5">
                    {(
                      [
                        { id: 'paper', label: 'Paper' },
                        { id: 'bybit', label: 'Bybit' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onChangeTradeBrokerMode(m.id)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                          tradeBrokerMode === m.id
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      onClose();
                      onOpenTradePanel();
                    }}
                    className="h-7 px-2 text-[11px] gap-1"
                  >
                    <Wallet className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                    <span>API</span>
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* Cloud Sync & Shortcuts */}
          <section className="rounded-xl bg-background/70 border border-border p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold text-foreground">Cloud Sync &amp; Account Tools</h3>
                  <p className="text-[11px] text-muted-foreground font-mono-tabular flex items-center gap-1">
                    <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>
                      Last saved:{' '}
                      {lastAutoSaveAt
                        ? new Date(lastAutoSaveAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })
                        : 'Pending'}
                    </span>
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={handleQuickSync}
                className="h-7 px-2.5 text-[11px] gap-1 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 shrink-0"
              >
                <BookmarkCheck className="w-3 h-3" aria-hidden="true" />
                <span>{syncTriggered ? 'Synced' : saveStatus ?? 'Sync Now'}</span>
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenAlerts();
                }}
                className="justify-start gap-2 text-xs font-medium"
              >
                <Bell className="w-3.5 h-3.5 text-chart-1 shrink-0" aria-hidden="true" />
                <span className="truncate">Alert Channels</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenWorkspaceSettings();
                }}
                className="justify-start gap-2 text-xs font-medium"
              >
                <HardDrive className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="truncate">Workspace &amp; Backup</span>
              </Button>
            </div>
          </section>

          <Separator />

          {/* Footer Sign Out */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground truncate">
              {email ? `Signed in as ${email}` : 'Active Sentinel account'}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onLogout();
                onClose();
              }}
              className="gap-1.5 text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </Button>
          </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
