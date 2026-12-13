import { useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import {
  BYBIT_ACCOUNT_SLOTS,
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  type BybitAccountSlot,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type TradeBrokerMode,
} from '../../shared/types';
import { BybitLogoIcon, SentinelBotLogo } from './SentinelLogoIcon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface BrokerAccountDropdownMenuProps {
  brokerMode: TradeBrokerMode;
  activeBybitSlot: BybitAccountSlot;
  bybitAccountNames?: Record<BybitAccountSlot, string>;
  bybitStatuses?: Partial<Record<BybitAccountSlot, BybitTradeStatus | null>>;
  bybitDashboards?: Partial<Record<BybitAccountSlot, BybitTradeDashboard | null>>;
  onSelectPaper: () => void;
  onSelectBybitSlot: (slot: BybitAccountSlot) => void;
  onRenameBybitAccount?: (slot: BybitAccountSlot, nextName: string) => void;
  testIdPrefix?: string;
}

function getEnvBadge(status: BybitTradeStatus | null | undefined): string | null {
  if (!status?.connected) return null;
  if (status.environment === 'demo') return 'DEMO';
  if (status.environment === 'testnet' || status.testnet) return 'TESTNET';
  return 'MAINNET';
}

export function BrokerAccountDropdownMenu({
  brokerMode,
  activeBybitSlot,
  bybitAccountNames,
  bybitStatuses,
  bybitDashboards,
  onSelectPaper,
  onSelectBybitSlot,
  onRenameBybitAccount,
  testIdPrefix = 'broker',
}: BrokerAccountDropdownMenuProps) {
  const [editingSlot, setEditingSlot] = useState<BybitAccountSlot | null>(null);
  const [draftName, setDraftName] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingSlot) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingSlot]);

  const startEditing = (slot: BybitAccountSlot, currentName: string) => {
    setEditingSlot(slot);
    setDraftName(currentName);
  };

  const commitRename = (slot: BybitAccountSlot) => {
    const trimmed = draftName.trim();
    if (trimmed && onRenameBybitAccount) {
      onRenameBybitAccount(slot, trimmed);
    }
    setEditingSlot(null);
  };

  const cancelRename = () => {
    setEditingSlot(null);
    setDraftName('');
  };

  return (
    <div className="py-1 divide-y divide-border">
      {/* Paper Trading */}
      <button
        type="button"
        role="menuitem"
        data-testid={`${testIdPrefix}-option-paper`}
        onClick={onSelectPaper}
        className={`w-full px-3 py-2 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
          brokerMode === 'paper'
            ? 'bg-primary/20 text-chart-1'
            : 'text-foreground hover:bg-accent'
        }`}
      >
        <SentinelBotLogo className="w-5 h-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold truncate">Paper Trading</div>
          <div className="text-[10px] text-muted-foreground truncate">Simulated · Live Bybit Feed</div>
        </div>
        {brokerMode === 'paper' && (
          <span className="w-1.5 h-1.5 rounded-full bg-chart-2 shrink-0" aria-hidden="true" />
        )}
      </button>

      {/* Dual Simultaneous Bybit Accounts */}
      <div className="py-0.5">
        {BYBIT_ACCOUNT_SLOTS.map((slot) => {
          const displayName =
            bybitAccountNames?.[slot] ??
            bybitStatuses?.[slot]?.accountName ??
            DEFAULT_BYBIT_ACCOUNT_NAMES[slot];
          const slotStatus = bybitStatuses?.[slot] ?? null;
          const slotDash = bybitDashboards?.[slot] ?? null;
          const envBadge = getEnvBadge(slotStatus);
          const isSelected = brokerMode === 'bybit' && activeBybitSlot === slot;
          const isEditing = editingSlot === slot;
          const openPosCount = slotDash?.positions.length ?? 0;
          const walletBal = slotDash?.wallet.totalWalletBalance;

          if (isEditing) {
            return (
              <div
                key={slot}
                className="px-2.5 py-2 bg-accent/60 flex items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                <BybitLogoIcon className="w-4 h-4 shrink-0" />
                <Input
                  ref={inputRef}
                  type="text"
                  maxLength={32}
                  value={draftName}
                  data-testid={`${testIdPrefix}-rename-input-${slot}`}
                  aria-label={`Edit name for ${displayName}`}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitRename(slot);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelRename();
                    }
                  }}
                  placeholder={DEFAULT_BYBIT_ACCOUNT_NAMES[slot]}
                  className="flex-1 min-w-0 h-7 bg-background border-chart-2/60 px-2 text-xs text-foreground"
                />
                <Button
                  type="button"
                  size="icon-xs"
                  data-testid={`${testIdPrefix}-rename-save-${slot}`}
                  onClick={() => commitRename(slot)}
                  aria-label="Save account name"
                  className="bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                >
                  <Check className="w-3 h-3" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  onClick={cancelRename}
                  aria-label="Cancel rename"
                  className="shrink-0"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </Button>
              </div>
            );
          }

          return (
            <div
              key={slot}
              className={`flex items-center gap-1 pr-1.5 transition-colors ${
                isSelected
                  ? 'bg-primary/20 text-chart-1'
                  : 'text-foreground hover:bg-accent'
              }`}
            >
              <button
                type="button"
                role="menuitem"
                data-testid={`${testIdPrefix}-option-${slot}`}
                onClick={() => onSelectBybitSlot(slot)}
                className="flex-1 min-w-0 px-3 py-2 text-left flex items-center gap-2.5 cursor-pointer"
              >
                <BybitLogoIcon className="w-5 h-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold truncate">{displayName}</span>
                    {envBadge && (
                      <Badge
                        variant="outline"
                        className="px-1 py-0 h-4 bg-primary/15 border-chart-2/40 text-[8.5px] font-mono-tabular font-bold uppercase text-chart-1 shrink-0"
                      >
                        {envBadge}
                      </Badge>
                    )}
                  </div>
                  <div className="text-[10px] font-mono-tabular text-muted-foreground truncate">
                    {slotStatus?.connected
                      ? walletBal !== undefined
                        ? `$${walletBal.toFixed(2)}${openPosCount > 0 ? ` · ${openPosCount} pos` : ''}`
                        : `Connected · ${slotStatus.apiKeyMask ?? 'API'}`
                      : 'Demo / Mainnet API Keys'}
                  </div>
                </div>
              </button>
              {onRenameBybitAccount && (
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-rename-trigger-${slot}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    startEditing(slot, displayName);
                  }}
                  title={`Rename ${displayName}`}
                  aria-label={`Rename ${displayName}`}
                  className="p-1.5 rounded text-muted-foreground hover:text-chart-1 hover:bg-background/60 cursor-pointer shrink-0"
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
