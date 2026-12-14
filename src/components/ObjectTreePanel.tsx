import { memo } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Settings2,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { SerializedDrawing } from '@luxalgo/vela';
import { getVelaToolIcon, getVelaToolLabel } from '../chart/velaDrawings';
import { formatPrice } from '../lib/format';
import { VelaToolIcon } from './VelaToolIcon';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from '@/components/ui/item';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';

interface ObjectTreePanelProps {
  symbol: string;
  priceScale: number;
  drawings: SerializedDrawing[];
  selectedIds: string[];
  onSelect: (id: string | null) => void;
  onOpenSettings: (id: string) => void;
  onToggleVisible: (id: string, nextVisible: boolean) => void;
  onToggleLocked: (id: string, nextLocked: boolean) => void;
  onClone: (id: string) => void;
  onBringToFront: (id: string) => void;
  onSendToBack: (id: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export const ObjectTreePanel = memo(function ObjectTreePanel({
  symbol,
  priceScale,
  drawings,
  selectedIds,
  onSelect,
  onOpenSettings,
  onToggleVisible,
  onToggleLocked,
  onClone,
  onBringToFront,
  onSendToBack,
  onDelete,
  onClearAll,
}: ObjectTreePanelProps) {
  const selectedSet = new Set(selectedIds);
  const ordered = [...drawings].reverse();
  const hasUnlocked = drawings.some((d) => !d.locked);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-card text-card-foreground">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-semibold text-foreground truncate">
            Object Tree · {symbol}
          </h2>
          <Badge variant="secondary" className="text-[10px] h-4 px-1.5 font-mono-tabular shrink-0">
            {drawings.length}
          </Badge>
        </div>

        {drawings.length > 0 && (
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={!hasUnlocked}
                  title={
                    hasUnlocked
                      ? 'Clear unlocked drawings on symbol'
                      : 'Unlock drawings before clearing'
                  }
                  className="text-destructive hover:text-destructive hover:bg-destructive/10 text-[11px]"
                />
              }
            >
              Clear All
            </AlertDialogTrigger>
            <AlertDialogContent size="sm">
              <AlertDialogHeader>
                <AlertDialogTitle>Clear all drawings on {symbol}?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes all unlocked drawings from the active chart. Locked drawings remain protected.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={onClearAll}>
                  Clear Unlocked
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>

      {ordered.length === 0 ? (
        <Empty className="p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Layers className="size-4" />
            </EmptyMedia>
            <EmptyTitle>No drawings on {symbol}</EmptyTitle>
            <EmptyDescription>
              Pick any tool from the left toolbar (or press Alt+T / Alt+H / Alt+P) and click the chart to draw.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ScrollArea className="flex-1 min-h-0">
          <ItemGroup className="p-2 gap-1">
            {ordered.map((d, idx) => {
              const isSelected = selectedSet.has(d.id);
              const primaryPrice = d.anchors?.[0]?.price;
              const toolLabel = getVelaToolLabel(d.type);
              const toolIcon = getVelaToolIcon(d.type);
              const accentColor = d.style?.lineColor || '#6366f1';
              const displayLabel = d.text?.value?.trim()
                ? `${d.text.value.trim()} (${toolLabel})`
                : toolLabel;
              const isVisible = d.visible !== false;
              const isLocked = Boolean(d.locked);

              return (
                <div key={d.id}>
                  <Item
                    size="xs"
                    variant={isSelected ? 'muted' : 'default'}
                    className={`transition-colors ${isSelected ? 'border-primary/40 bg-accent/60' : 'hover:bg-muted/40'}`}
                  >
                    <ItemMedia
                      variant="icon"
                      className="size-6 rounded bg-muted border border-border"
                      style={{ color: accentColor }}
                    >
                      <VelaToolIcon svg={toolIcon} className="size-3.5" />
                    </ItemMedia>

                    <ItemContent
                      onClick={() => onSelect(isSelected ? null : d.id)}
                      onDoubleClick={() => onOpenSettings(d.id)}
                      className="min-w-0 cursor-pointer"
                    >
                      <ItemTitle
                        className={`text-xs truncate ${
                          isVisible ? 'text-foreground' : 'text-muted-foreground line-through'
                        }`}
                      >
                        {displayLabel}
                      </ItemTitle>
                      <ItemDescription className="text-[10px] font-mono-tabular">
                        {primaryPrice !== undefined && Number.isFinite(primaryPrice)
                          ? formatPrice(primaryPrice, priceScale)
                          : '—'}
                      </ItemDescription>
                    </ItemContent>

                    <ItemActions className="gap-0.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onToggleVisible(d.id, !isVisible)}
                        aria-label={isVisible ? `Hide ${toolLabel}` : `Show ${toolLabel}`}
                        title={isVisible ? 'Hide' : 'Show'}
                      >
                        {isVisible ? (
                          <Eye className="size-3.5" aria-hidden="true" />
                        ) : (
                          <EyeOff className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        )}
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onToggleLocked(d.id, !isLocked)}
                        aria-label={isLocked ? `Unlock ${toolLabel}` : `Lock ${toolLabel}`}
                        title={isLocked ? 'Unlock' : 'Lock'}
                      >
                        {isLocked ? (
                          <Lock className="size-3.5 text-primary" aria-hidden="true" />
                        ) : (
                          <Unlock className="size-3.5" aria-hidden="true" />
                        )}
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onOpenSettings(d.id)}
                        aria-label={`Settings for ${toolLabel}`}
                        title="Drawing Settings"
                      >
                        <Settings2 className="size-3.5" aria-hidden="true" />
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onClone(d.id)}
                        aria-label={`Duplicate ${toolLabel}`}
                        title="Duplicate"
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onBringToFront(d.id)}
                        aria-label={`Bring ${toolLabel} to front`}
                        title="Bring to front"
                      >
                        <ArrowUpToLine className="size-3" aria-hidden="true" />
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onSendToBack(d.id)}
                        aria-label={`Send ${toolLabel} to back`}
                        title="Send to back"
                      >
                        <ArrowDownToLine className="size-3" aria-hidden="true" />
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onDelete(d.id)}
                        aria-label={
                          isLocked
                            ? `Delete locked ${toolLabel} (asks confirmation)`
                            : `Delete ${toolLabel}`
                        }
                        title={isLocked ? 'Delete locked drawing (asks confirmation)' : 'Delete'}
                        className="hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    </ItemActions>
                  </Item>
                  {idx < ordered.length - 1 && <ItemSeparator className="my-1" />}
                </div>
              );
            })}
          </ItemGroup>
        </ScrollArea>
      )}
    </div>
  );
});
