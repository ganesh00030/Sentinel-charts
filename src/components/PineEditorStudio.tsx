import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  Info,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Search,
  Terminal,
  Trash2,
  BookOpen,
} from 'lucide-react';
import type { BybitKline, CustomIndicatorScript } from '../../shared/types';
import {
  DEFAULT_PINE_RSI_SCRIPT,
  DEFAULT_PINE_V5_SCRIPT,
  DEFAULT_PINE_V6_SCRIPT,
  DEFAULT_VELA_JS_SCRIPT,
  PINE_API_REFERENCE,
  detectScriptMode,
  evaluatePineOrJsScript,
  type PineDiagnostic,
  type PineApiSnippet,
} from '../lib/pineTranspiler';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface PineEditorStudioProps {
  height: number;
  scripts: CustomIndicatorScript[];
  activeKlines: BybitKline[];
  onSaveScript: (script: { id?: string; name: string; sourceCode: string; enabled: boolean }) => void;
  onToggleScript: (id: string) => void;
  onDeleteScript: (id: string) => void;
}

interface ConsoleEntry {
  id: string;
  time: string;
  kind: 'success' | 'error' | 'warning' | 'info';
  text: string;
  line?: number;
  column?: number;
}

const LINE_HEIGHT_PX = 20;
const EDITOR_PAD_TOP_PX = 10;

const PINE_KEYWORDS = new Set([
  'if', 'else', 'for', 'to', 'by', 'while', 'switch', 'var', 'varip',
  'return', 'const', 'let', 'function', 'import', 'export', 'type', 'method',
  'and', 'or', 'not', 'in', 'of', 'new', 'continue', 'break',
]);

const PINE_DECLARATIONS = new Set(['indicator', 'study', 'strategy', 'library']);

const PINE_BOOLEANS = new Set(['true', 'false', 'na', 'null', 'undefined']);

const PINE_BUILTINS = new Set([
  'open', 'high', 'low', 'close', 'volume', 'time', 'hl2', 'hlc3', 'ohlc4',
  'hlcc4', 'bar_index', 'last_bar_index', 'barstate', 'syminfo', 'timeframe',
  'candles',
]);

const PINE_FUNCTIONS = new Set([
  'plot', 'plotshape', 'plotchar', 'plotarrow', 'plotcandle', 'plotbar',
  'hline', 'fill', 'bgcolor', 'barcolor', 'alert', 'alertcondition',
  'ema', 'sma', 'rsi', 'vwap', 'atr', 'macd', 'bb', 'Map', 'Set', 'Math', 'Array', 'Number',
]);

const PINE_NAMESPACES = new Set([
  'ta', 'math', 'input', 'color', 'str', 'array', 'matrix', 'map',
  'request', 'strategy', 'label', 'line', 'box', 'table', 'log', 'chart',
]);

const SCRIPT_TEMPLATES: Array<{
  id: string;
  label: string;
  version: string;
  title: string;
  code: string;
}> = [
  {
    id: 'ema-v6',
    label: 'EMA Ribbon',
    version: 'v6',
    title: 'EMA 9/21 Ribbon',
    code: DEFAULT_PINE_V6_SCRIPT,
  },
  {
    id: 'atr-v5',
    label: 'ATR Bands',
    version: 'v5',
    title: 'ATR Channel Bands',
    code: DEFAULT_PINE_V5_SCRIPT,
  },
  {
    id: 'rsi-v6',
    label: 'RSI Momentum',
    version: 'v6',
    title: 'RSI 14 Momentum',
    code: DEFAULT_PINE_RSI_SCRIPT,
  },
  {
    id: 'js-mid',
    label: 'JS Midline',
    version: 'JS',
    title: 'EMA 9/21 Midline',
    code: DEFAULT_VELA_JS_SCRIPT,
  },
];

function nowTimeLabel(): string {
  const d = new Date();
  return d.toISOString().slice(11, 19);
}

/**
 * Splits a single line into code and trailing comment, respecting quoted strings.
 */
function renderPineTokens(line: string, lineIdx: number, diagCol?: { start: number; end: number; severity: 'error' | 'warning' }): ReactNode {
  if (!line) return '\u200b';

  // Compiler directive line: //@version=5 or //@version=6
  if (/^\s*\/\/\s*@version\s*=\s*\d+/.test(line)) {
    return <span className="text-[#c084fc]">{line}</span>;
  }

  const nodes: ReactNode[] = [];
  let i = 0;
  let key = 0;
  const push = (text: string, className: string, style?: React.CSSProperties) => {
    nodes.push(
      <span key={`${lineIdx}-${key++}`} className={className} style={style}>
        {text}
      </span>
    );
  };

  while (i < line.length) {
    const ch = line[i];

    // Single-line comment
    if (ch === '/' && line[i + 1] === '/') {
      push(line.slice(i), 'text-[#6e7681] italic');
      break;
    }

    // String literal (single or double quotes)
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\' && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const token = line.slice(i, j);
      const inner = token.slice(1, -1);
      const isHexColor = /^#[0-9a-fA-F]{6}$/.test(inner);
      push(
        token,
        isHexColor ? 'text-[#a5d6ff]' : 'text-[#ce9178]',
        isHexColor ? { boxShadow: `inset 0 -2px 0 ${inner}` } : undefined
      );
      i = j;
      continue;
    }

    // Whitespace
    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /\s/.test(line[j])) j += 1;
      push(line.slice(i, j), '');
      i = j;
      continue;
    }

    // Number literal
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(line[i + 1] ?? ''))) {
      let j = i + 1;
      while (j < line.length && /[\d.]/.test(line[j])) j += 1;
      push(line.slice(i, j), 'text-[#b5cea8]');
      i = j;
      continue;
    }

    // Identifier / namespace.member
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      const after = line.slice(j);

      // Namespaced call or property: ta.ema, input.int, color.blue
      if (PINE_NAMESPACES.has(word) && after[0] === '.') {
        let k = j + 1;
        while (k < line.length && /[A-Za-z0-9_]/.test(line[k])) k += 1;
        const full = line.slice(i, k);
        push(word, 'text-[#4ec9b0]');
        push('.', 'text-[#8b949e]');
        push(full.slice(word.length + 1), word === 'color' ? 'text-[#79c0ff]' : 'text-[#dcdcaa]');
        i = k;
        continue;
      }

      // Named parameter (e.g., title=..., color=..., overlay=...)
      if (/^\s*=(?!=)/.test(after) && i > 0) {
        const before = line.slice(0, i);
        const insideParens = (before.split('(').length - 1) > (before.split(')').length - 1);
        if (insideParens) {
          push(word, 'text-[#9cdcfe]');
          i = j;
          continue;
        }
      }

      const isDiagToken = diagCol && i + 1 >= diagCol.start && i < diagCol.end;
      const diagCls = isDiagToken
        ? diagCol.severity === 'error'
          ? ' pine-squiggly-error'
          : ' pine-squiggly-warn'
        : '';

      if (PINE_DECLARATIONS.has(word)) {
        push(word, `text-[#c586c0] font-semibold${diagCls}`);
      } else if (PINE_KEYWORDS.has(word)) {
        push(word, `text-[#ff7b72]${diagCls}`);
      } else if (PINE_BOOLEANS.has(word)) {
        push(word, `text-[#f2cc60]${diagCls}`);
      } else if (PINE_BUILTINS.has(word)) {
        push(word, `text-[#56d4dd]${diagCls}`);
      } else if (PINE_FUNCTIONS.has(word) || /^\s*\(/.test(after)) {
        push(word, `text-[#dcdcaa]${diagCls}`);
      } else {
        push(word, `text-[#e6edf3]${diagCls}`);
      }
      i = j;
      continue;
    }

    // Two-character operators
    const two = line.slice(i, i + 2);
    if ([':=', '=>', '==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      push(two, 'text-[#79c0ff]');
      i += 2;
      continue;
    }

    // Single operators & brackets
    if ('=+-*/%<>?:!'.includes(ch)) {
      push(ch, 'text-[#79c0ff]');
      i += 1;
      continue;
    }

    if ('()[]{},.'.includes(ch)) {
      push(ch, 'text-[#8b949e]');
      i += 1;
      continue;
    }

    push(ch, 'text-[#e6edf3]');
    i += 1;
  }

  return nodes;
}

function getCursorLineCol(text: string, offset: number): { line: number; col: number } {
  const safeOffset = Math.max(0, Math.min(text.length, offset));
  const before = text.slice(0, safeOffset);
  const parts = before.split('\n');
  return {
    line: parts.length,
    col: parts[parts.length - 1].length + 1,
  };
}

function getOffsetForLineCol(text: string, line: number, col: number): number {
  const lines = text.split('\n');
  const clampedLine = Math.max(1, Math.min(lines.length, line));
  let offset = 0;
  for (let i = 0; i < clampedLine - 1; i += 1) {
    offset += lines[i].length + 1;
  }
  const lineLen = lines[clampedLine - 1].length;
  return offset + Math.max(0, Math.min(lineLen, col - 1));
}

function modeLabel(mode: 'pine-v6' | 'pine-v5' | 'js'): string {
  if (mode === 'pine-v6') return 'Pine v6';
  if (mode === 'pine-v5') return 'Pine v5';
  return 'JS';
}

export function PineEditorStudio({
  height,
  scripts,
  activeKlines,
  onSaveScript,
  onToggleScript,
  onDeleteScript,
}: PineEditorStudioProps) {
  const [selectedId, setSelectedId] = useState<string | null>(scripts[0]?.id ?? null);
  const [name, setName] = useState(scripts[0]?.name ?? 'EMA 9/21 Ribbon');
  const [code, setCode] = useState(scripts[0]?.sourceCode ?? DEFAULT_PINE_V6_SCRIPT);
  const [activeView, setActiveView] = useState<'editor' | 'problems' | 'reference'>('editor');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [scriptFilter, setScriptFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [refNamespace, setRefNamespace] = useState<'all' | PineApiSnippet['namespace']>('all');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [copied, setCopied] = useState(false);
  const [lastPlottedCount, setLastPlottedCount] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [liveDiagnostics, setLiveDiagnostics] = useState<PineDiagnostic[]>([]);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollHostRef = useRef<HTMLDivElement | null>(null);

  const scriptMode = useMemo(() => detectScriptMode(code), [code]);
  const lines = useMemo(() => code.split('\n'), [code]);

  // Keep selectedId valid if script list updates externally
  useEffect(() => {
    if (selectedId && !scripts.some((s) => s.id === selectedId)) {
      const first = scripts[0] ?? null;
      setSelectedId(first?.id ?? null);
    }
  }, [scripts, selectedId]);

  // Debounced live syntax + transpiler diagnostics (no chart mutation until Add to chart)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const evalRes = evaluatePineOrJsScript(code, activeKlines);
      setLiveDiagnostics(evalRes.diagnostics);
      if (evalRes.error === null && evalRes.output) {
        setLastPlottedCount(evalRes.output.data.length);
      } else {
        setLastPlottedCount(null);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [code, activeKlines]);

  const errorCount = useMemo(
    () => liveDiagnostics.filter((d) => d.severity === 'error').length,
    [liveDiagnostics]
  );
  const warningCount = useMemo(
    () => liveDiagnostics.filter((d) => d.severity === 'warning').length,
    [liveDiagnostics]
  );

  // Map worst diagnostic per line for fast gutter & highlight lookup
  const diagByLine = useMemo(() => {
    const map = new Map<number, PineDiagnostic[]>();
    for (const d of liveDiagnostics) {
      const arr = map.get(d.line) ?? [];
      arr.push(d);
      map.set(d.line, arr);
    }
    return map;
  }, [liveDiagnostics]);

  const worstLineSeverity = useCallback(
    (lineNum: number): 'error' | 'warning' | 'info' | null => {
      const arr = diagByLine.get(lineNum);
      if (!arr || arr.length === 0) return null;
      if (arr.some((d) => d.severity === 'error')) return 'error';
      if (arr.some((d) => d.severity === 'warning')) return 'warning';
      return 'info';
    },
    [diagByLine]
  );

  const pushLog = useCallback((entry: Omit<ConsoleEntry, 'id' | 'time'>) => {
    setConsoleLogs((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: nowTimeLabel(),
      },
      ...prev,
    ].slice(0, 40));
  }, []);

  const syncCursor = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    setCursor(getCursorLineCol(el.value, el.selectionStart ?? 0));
  }, []);

  const jumpToLineCol = useCallback(
    (line: number, col = 1) => {
      setActiveView('editor');
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        const host = scrollHostRef.current;
        if (!el) return;
        const offset = getOffsetForLineCol(el.value, line, col);
        el.focus();
        el.setSelectionRange(offset, offset);
        setCursor({ line, col });
        if (host) {
          const targetTop = Math.max(0, (line - 3) * LINE_HEIGHT_PX);
          host.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
      });
    },
    []
  );

  const handleCompileAndApply = useCallback(() => {
    const res = evaluatePineOrJsScript(code, activeKlines);
    setLiveDiagnostics(res.diagnostics);

    if (res.error) {
      const errDiag = res.diagnostics.find((d) => d.severity === 'error');
      pushLog({
        kind: 'error',
        text: res.error,
        line: errDiag?.line,
        column: errDiag?.column,
      });
      setConsoleOpen(true);
      setLastPlottedCount(null);
      if (errDiag) jumpToLineCol(errDiag.line, errDiag.column);
      return;
    }

    const pts = res.output?.data.length ?? 0;
    const plotCount = res.plots.length;
    setLastPlottedCount(pts);
    setDirty(false);
    const savedName = name.trim() || res.output?.name || 'Custom Indicator';
    pushLog({
      kind: 'success',
      text: `Compiled "${savedName}" · ${pts} bars${plotCount > 1 ? ` · ${plotCount} plot series (chart draws primary)` : ''}`,
    });
    onSaveScript({
      id: selectedId ?? undefined,
      name: savedName,
      sourceCode: code,
      enabled: true,
    });
  }, [activeKlines, code, jumpToLineCol, name, onSaveScript, pushLog, selectedId]);

  const handleSelectScript = (s: CustomIndicatorScript) => {
    setSelectedId(s.id);
    setName(s.name);
    setCode(s.sourceCode);
    setDirty(false);
    setActiveView('editor');
  };

  const handleNewScript = () => {
    setSelectedId(null);
    setName('Untitled Indicator');
    setCode(DEFAULT_PINE_V6_SCRIPT);
    setDirty(true);
    setActiveView('editor');
    pushLog({ kind: 'info', text: 'Created new Pine v6 indicator buffer.' });
  };

  const handleLoadTemplate = (tpl: (typeof SCRIPT_TEMPLATES)[number]) => {
    setSelectedId(null);
    setName(tpl.title);
    setCode(tpl.code);
    setDirty(true);
    setActiveView('editor');
    pushLog({ kind: 'info', text: `Loaded template "${tpl.title}" (${tpl.version}).` });
  };

  const handleInsertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    const prefix = code.endsWith('\n') || !code.trim() ? '' : '\n';
    if (!el) {
      setCode(`${code}${prefix}${snippet}\n`);
      setDirty(true);
      setActiveView('editor');
      return;
    }
    const start = el.selectionStart ?? code.length;
    const end = el.selectionEnd ?? code.length;
    const insertText = `${start > 0 && code[start - 1] !== '\n' ? '\n' : ''}${snippet}\n`;
    const nextCode = code.slice(0, start) + insertText + code.slice(end);
    const nextPos = start + insertText.length;
    setCode(nextCode);
    setDirty(true);
    setActiveView('editor');
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
        setCursor(getCursorLineCol(nextCode, nextPos));
      }
    });
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  const handleEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;

    // Ctrl/Cmd + Enter or Ctrl/Cmd + S -> Compile & Add to chart
    if ((e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
      e.preventDefault();
      handleCompileAndApply();
      return;
    }

    // Ctrl/Cmd + / -> Toggle single-line comment
    if ((e.metaKey || e.ctrlKey) && e.key === '/') {
      e.preventDefault();
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = code.indexOf('\n', start);
      const lineEnd = lineEndIdx === -1 ? code.length : lineEndIdx;
      const currentLine = code.slice(lineStart, lineEnd);
      const trimmed = currentLine.trimStart();
      const leading = currentLine.slice(0, currentLine.length - trimmed.length);
      let updated: string;
      let delta: number;
      if (trimmed.startsWith('// ')) {
        updated = leading + trimmed.slice(3);
        delta = -3;
      } else if (trimmed.startsWith('//')) {
        updated = leading + trimmed.slice(2);
        delta = -2;
      } else {
        updated = `${leading}// ${trimmed}`;
        delta = 3;
      }
      const nextCode = code.slice(0, lineStart) + updated + code.slice(lineEnd);
      setCode(nextCode);
      setDirty(true);
      requestAnimationFrame(() => {
        const nextPos = Math.max(lineStart, start + delta);
        el.setSelectionRange(nextPos, nextPos);
        setCursor(getCursorLineCol(nextCode, nextPos));
      });
      return;
    }

    // Tab / Shift+Tab indentation (2 spaces)
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        const lineStart = code.lastIndexOf('\n', start - 1) + 1;
        if (code.slice(lineStart, lineStart + 2) === '  ') {
          const nextCode = code.slice(0, lineStart) + code.slice(lineStart + 2);
          setCode(nextCode);
          setDirty(true);
          requestAnimationFrame(() => {
            const nextPos = Math.max(lineStart, start - 2);
            el.setSelectionRange(nextPos, nextPos);
            setCursor(getCursorLineCol(nextCode, nextPos));
          });
        }
      } else {
        const nextCode = code.slice(0, start) + '  ' + code.slice(end);
        setCode(nextCode);
        setDirty(true);
        requestAnimationFrame(() => {
          const nextPos = start + 2;
          el.setSelectionRange(nextPos, nextPos);
          setCursor(getCursorLineCol(nextCode, nextPos));
        });
      }
      return;
    }

    // Enter preserves current line indentation
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const beforeCursor = code.slice(lineStart, start);
      const indentMatch = beforeCursor.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1] : '';
      const insert = `\n${indent}`;
      const nextCode = code.slice(0, start) + insert + code.slice(end);
      setCode(nextCode);
      setDirty(true);
      requestAnimationFrame(() => {
        const nextPos = start + insert.length;
        el.setSelectionRange(nextPos, nextPos);
        setCursor(getCursorLineCol(nextCode, nextPos));
      });
    }
  };

  const filteredScripts = useMemo(() => {
    const q = scriptFilter.trim().toLowerCase();
    if (!q) return scripts;
    return scripts.filter((s) => s.name.toLowerCase().includes(q));
  }, [scripts, scriptFilter]);

  const filteredRef = useMemo(() => {
    const q = refFilter.trim().toLowerCase();
    return PINE_API_REFERENCE.filter((item) => {
      if (refNamespace !== 'all' && item.namespace !== refNamespace) return false;
      if (!q) return true;
      return (
        item.signature.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [refFilter, refNamespace]);

  const gutterWidthPx = Math.max(44, String(lines.length).length * 9 + 26);

  return (
    <div
      style={{ height: `${height}px` }}
      className="flex flex-col min-h-0 w-full bg-[#0d1117] text-[#e6edf3] border-t border-[#262c36] select-text"
    >
      <Tabs
        value={activeView}
        onValueChange={(v) => setActiveView(v as 'editor' | 'problems' | 'reference')}
        className="flex-1 flex flex-col min-h-0 gap-0"
      >
        {/* TradingView-inspired single-row Pine Editor toolbar */}
        <div className="h-10 px-2.5 border-b border-[#262c36] bg-[#131722] flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setSidebarOpen((v) => !v)}
                    aria-label={sidebarOpen ? 'Hide saved scripts sidebar' : 'Show saved scripts sidebar'}
                    className="text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.06] cursor-pointer"
                  />
                }
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <PanelLeftOpen className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </TooltipTrigger>
              <TooltipContent>{sidebarOpen ? 'Hide Scripts' : 'Show Scripts'}</TooltipContent>
            </Tooltip>

            <FileCode2 className="w-4 h-4 text-[#2962ff] shrink-0" aria-hidden="true" />

            <Input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setDirty(true);
              }}
              aria-label="Indicator script name"
              placeholder="Indicator title..."
              className="h-7 w-40 sm:w-48 text-xs font-medium bg-[#0d1117] border-[#262c36] text-[#e6edf3] placeholder:text-[#6e7681] focus-visible:ring-[#2962ff]"
            />

            <span className="hidden sm:inline font-pine-code text-[11px] text-[#8b949e] whitespace-nowrap shrink-0">
              {modeLabel(scriptMode)}
              {dirty ? ' · Unsaved' : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <TabsList className="h-7 bg-[#0d1117] border border-[#262c36] p-0.5 rounded-md">
              <TabsTrigger
                value="editor"
                className="h-6 px-2.5 text-[11px] font-medium whitespace-nowrap text-[#8b949e] data-active:bg-[#21262d] data-active:text-[#e6edf3] dark:data-active:bg-[#21262d] dark:data-active:text-[#e6edf3]"
              >
                Editor
              </TabsTrigger>
              <TabsTrigger
                value="problems"
                className="h-6 px-2.5 text-[11px] font-medium whitespace-nowrap text-[#8b949e] data-active:bg-[#21262d] data-active:text-[#e6edf3] dark:data-active:bg-[#21262d] dark:data-active:text-[#e6edf3] gap-1.5"
              >
                <span>Problems</span>
                {(errorCount > 0 || warningCount > 0) && (
                  <span
                    className={`font-pine-code text-[10px] tabular-nums ${
                      errorCount > 0 ? 'text-[#f23645]' : 'text-[#f59e0b]'
                    }`}
                  >
                    {errorCount + warningCount}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger
                value="reference"
                className="h-6 px-2.5 text-[11px] font-medium whitespace-nowrap text-[#8b949e] data-active:bg-[#21262d] data-active:text-[#e6edf3] dark:data-active:bg-[#21262d] dark:data-active:text-[#e6edf3] gap-1"
              >
                <BookOpen className="w-3 h-3" aria-hidden="true" />
                <span className="hidden sm:inline">Reference</span>
              </TabsTrigger>
            </TabsList>

            <Separator orientation="vertical" className="h-4 bg-[#262c36] hidden sm:block" />

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={handleCopyCode}
                    aria-label="Copy script source code"
                    className="text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.06] cursor-pointer hidden sm:inline-flex"
                  />
                }
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-[#089981]" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </TooltipTrigger>
              <TooltipContent>{copied ? 'Copied' : 'Copy Code'}</TooltipContent>
            </Tooltip>

            <Button
              type="button"
              size="sm"
              onClick={handleCompileAndApply}
              className="h-7 px-3 text-xs font-medium gap-1.5 bg-[#2962ff] hover:bg-[#1e53e5] text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>Add to chart</span>
            </Button>
          </div>
        </div>

        {/* Workspace Content */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <ResizablePanelGroup orientation="horizontal" className="flex-1 w-full h-full min-h-0">
            {/* Saved Scripts Sidebar — uses percentage/px strings for react-resizable-panels v4 */}
            {sidebarOpen && (
              <>
                <ResizablePanel
                  defaultSize="22%"
                  minSize="190px"
                  maxSize="380px"
                  className="hidden md:flex flex-col min-h-0 bg-[#131722]"
                >
                  <div className="px-3 py-2 border-b border-[#262c36] flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[11px] font-medium text-[#c9d1d9] whitespace-nowrap">
                      My scripts
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={handleNewScript}
                      className="h-6 px-2 gap-1 text-[11px] text-[#79c0ff] hover:text-[#a5d6ff] hover:bg-white/[0.06] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      <span>New</span>
                    </Button>
                  </div>

                  {/* Filter input */}
                  <div className="px-2.5 py-2 border-b border-[#262c36] shrink-0">
                    <div className="relative">
                      <Search className="w-3 h-3 text-[#6e7681] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                      <Input
                        type="text"
                        value={scriptFilter}
                        onChange={(e) => setScriptFilter(e.target.value)}
                        placeholder="Filter scripts..."
                        aria-label="Filter saved scripts"
                        className="h-6 pl-6 text-[11px] bg-[#0d1117] border-[#262c36] text-[#e6edf3] placeholder:text-[#6e7681] focus-visible:ring-[#2962ff]"
                      />
                    </div>
                  </div>

                  {/* Saved scripts list */}
                  <ScrollArea className="flex-1 min-h-0">
                    <div className="py-1">
                      {filteredScripts.length === 0 ? (
                        <div className="px-3 py-6 text-center text-[11px] text-[#6e7681]">
                          No matching scripts.
                        </div>
                      ) : (
                        filteredScripts.map((s) => {
                          const isSelected = selectedId === s.id;
                          const ver = modeLabel(detectScriptMode(s.sourceCode)).replace('Pine ', '');
                          return (
                            <div
                              key={s.id}
                              className={`group px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                                isSelected
                                  ? 'bg-[#21262d] text-[#f0f6fc]'
                                  : 'text-[#b1bac4] hover:bg-white/[0.04]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleSelectScript(s)}
                                className="flex-1 min-w-0 text-left cursor-pointer"
                              >
                                <div className="truncate font-medium leading-tight">{s.name}</div>
                                <div className="font-pine-code text-[10px] text-[#6e7681] mt-0.5">
                                  {ver} · {s.enabled ? 'On chart' : 'Hidden'}
                                </div>
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Checkbox
                                  checked={s.enabled}
                                  onCheckedChange={() => onToggleScript(s.id)}
                                  aria-label={`Toggle ${s.name} on chart`}
                                  className="border-[#3d444d] data-checked:bg-[#2962ff] data-checked:border-[#2962ff]"
                                />
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={() => onDeleteScript(s.id)}
                                  aria-label={`Delete ${s.name}`}
                                  className="opacity-60 group-hover:opacity-100 text-[#8b949e] hover:text-[#f23645] hover:bg-transparent cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                                </Button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Starter templates */}
                    <div className="border-t border-[#262c36] mt-1 pt-2 pb-2 px-3">
                      <div className="text-[11px] font-medium text-[#8b949e] mb-1.5">Templates</div>
                      <div className="grid grid-cols-1 gap-1">
                        {SCRIPT_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => handleLoadTemplate(tpl)}
                            className="flex items-center justify-between px-2 py-1.5 rounded text-left text-[11px] text-[#b1bac4] hover:text-[#f0f6fc] hover:bg-white/[0.05] transition-colors cursor-pointer"
                          >
                            <span className="truncate">{tpl.label}</span>
                            <span className="font-pine-code text-[10px] text-[#6e7681] shrink-0 ml-2">
                              {tpl.version}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </ScrollArea>
                </ResizablePanel>
                <ResizableHandle withHandle className="hidden md:flex bg-[#262c36] hover:bg-[#2962ff]/60 transition-colors" />
              </>
            )}

            {/* Main IDE Surface */}
            <ResizablePanel defaultSize={sidebarOpen ? '78%' : '100%'} minSize="45%" className="flex flex-col min-h-0 bg-[#0d1117]">
              {/* EDITOR VIEW */}
              <TabsContent value="editor" className="flex-1 flex flex-col m-0 min-h-0 overflow-hidden data-[hidden]:hidden">
                {/* Single unified scroll viewport keeps gutter, syntax highlight layer, and textarea 100% locked */}
                <div
                  ref={scrollHostRef}
                  className="flex-1 min-h-0 overflow-auto relative bg-[#0d1117] font-pine-code"
                >
                  <div className="flex min-h-full min-w-full w-max">
                    {/* Sticky Line Number & Diagnostics Gutter */}
                    <div
                      aria-hidden="true"
                      style={{ width: `${gutterWidthPx}px`, paddingTop: `${EDITOR_PAD_TOP_PX}px`, paddingBottom: '24px' }}
                      className="sticky left-0 z-20 shrink-0 bg-[#0d1117] border-r border-[#1f242d] select-none"
                    >
                      {lines.map((_, idx) => {
                        const lineNum = idx + 1;
                        const isActive = cursor.line === lineNum;
                        const sev = worstLineSeverity(lineNum);
                        const lineMsgs = diagByLine.get(lineNum);
                        const tooltipText = lineMsgs?.map((d) => `${d.severity.toUpperCase()}: ${d.message}`).join('\n');
                        return (
                          <div
                            key={lineNum}
                            title={tooltipText}
                            style={{ height: `${LINE_HEIGHT_PX}px`, lineHeight: `${LINE_HEIGHT_PX}px` }}
                            onClick={() => {
                              if (lineMsgs && lineMsgs.length > 0) {
                                setActiveView('problems');
                              } else {
                                jumpToLineCol(lineNum, 1);
                              }
                            }}
                            className={`flex items-center justify-end gap-1.5 pr-2.5 text-[11px] tabular-nums ${
                              sev === 'error'
                                ? 'bg-[#f23645]/10 text-[#f87171] cursor-pointer'
                                : sev === 'warning'
                                  ? 'bg-[#f59e0b]/10 text-[#fbbf24] cursor-pointer'
                                  : isActive
                                    ? 'bg-white/[0.04] text-[#e6edf3]'
                                    : 'text-[#545d68]'
                            }`}
                          >
                            {sev === 'error' && (
                              <AlertCircle className="w-2.5 h-2.5 text-[#f23645] shrink-0" />
                            )}
                            {sev === 'warning' && (
                              <AlertTriangle className="w-2.5 h-2.5 text-[#f59e0b] shrink-0" />
                            )}
                            <span>{lineNum}</span>
                          </div>
                        );
                      })}
                    </div>

                    {/* Grid-stacked Highlight Layer + Textarea (guarantees identical size & caret lock) */}
                    <div className="relative grid flex-1 min-w-0">
                      {/* Active cursor line backdrop */}
                      <div
                        aria-hidden="true"
                        style={{
                          top: `${EDITOR_PAD_TOP_PX + (cursor.line - 1) * LINE_HEIGHT_PX}px`,
                          height: `${LINE_HEIGHT_PX}px`,
                        }}
                        className="absolute inset-x-0 bg-white/[0.035] pointer-events-none z-0"
                      />

                      {/* Syntax-highlighted mirror layer (drives container width & height) */}
                      <pre
                        aria-hidden="true"
                        style={{
                          fontSize: '12.5px',
                          lineHeight: `${LINE_HEIGHT_PX}px`,
                          paddingTop: `${EDITOR_PAD_TOP_PX}px`,
                          paddingBottom: '24px',
                        }}
                        className="col-start-1 row-start-1 m-0 px-3 font-pine-code whitespace-pre pointer-events-none select-none z-1 min-w-full min-h-full"
                      >
                        {lines.map((line, idx) => {
                          const lineNum = idx + 1;
                          const lineDiags = diagByLine.get(lineNum);
                          const primaryDiag = lineDiags?.find((d) => d.severity === 'error')
                            ?? lineDiags?.find((d) => d.severity === 'warning');
                          const diagCol = primaryDiag
                            ? {
                                start: primaryDiag.column,
                                end: primaryDiag.endColumn ?? Math.max(primaryDiag.column + 1, line.length + 1),
                                severity: primaryDiag.severity === 'error' ? ('error' as const) : ('warning' as const),
                              }
                            : undefined;
                          const rowTint =
                            primaryDiag?.severity === 'error'
                              ? 'bg-[#f23645]/[0.08] -mx-3 px-3'
                              : primaryDiag?.severity === 'warning'
                                ? 'bg-[#f59e0b]/[0.06] -mx-3 px-3'
                                : '';
                          return (
                            <div
                              key={lineNum}
                              style={{ height: `${LINE_HEIGHT_PX}px` }}
                              className={`whitespace-pre ${rowTint}`}
                            >
                              {renderPineTokens(line, idx, diagCol)}
                            </div>
                          );
                        })}
                      </pre>

                      {/* Interactive editable textarea locked identically to the mirror layer */}
                      <textarea
                        ref={textareaRef}
                        value={code}
                        onChange={(e) => {
                          setCode(e.target.value);
                          setDirty(true);
                          setCursor(getCursorLineCol(e.target.value, e.target.selectionStart ?? 0));
                        }}
                        onKeyDown={handleEditorKeyDown}
                        onKeyUp={syncCursor}
                        onClick={syncCursor}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoComplete="off"
                        autoCorrect="off"
                        wrap="off"
                        aria-label="Pine Script v5 or v6 indicator code editor"
                        style={{
                          fontSize: '12.5px',
                          lineHeight: `${LINE_HEIGHT_PX}px`,
                          paddingTop: `${EDITOR_PAD_TOP_PX}px`,
                          paddingBottom: '24px',
                        }}
                        className="col-start-1 row-start-1 m-0 px-3 font-pine-code whitespace-pre bg-transparent text-transparent caret-[#e6edf3] selection:bg-[#2962ff]/35 border-0 outline-none resize-none overflow-hidden z-10 min-w-full min-h-full"
                      />
                    </div>
                  </div>
                </div>

                {/* Collapsible Console Output Drawer */}
                {consoleOpen && (
                  <div className="h-28 border-t border-[#262c36] bg-[#131722] flex flex-col shrink-0">
                    <div className="h-7 px-3 border-b border-[#262c36] flex items-center justify-between shrink-0">
                      <div className="flex items-center gap-2 text-[11px] font-medium text-[#c9d1d9]">
                        <Terminal className="w-3 h-3 text-[#8b949e]" aria-hidden="true" />
                        <span>Console</span>
                        <span className="font-pine-code text-[10px] text-[#6e7681]">
                          {consoleLogs.length}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {consoleLogs.length > 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => setConsoleLogs([])}
                            className="h-5 px-1.5 text-[10px] text-[#8b949e] hover:text-[#e6edf3] cursor-pointer"
                          >
                            Clear
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => setConsoleOpen(false)}
                          aria-label="Collapse console"
                          className="h-5 w-5 text-[#8b949e] hover:text-[#e6edf3] cursor-pointer"
                        >
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <ScrollArea className="flex-1">
                      <div className="px-3 py-1.5 space-y-1 font-pine-code text-[11px]">
                        {consoleLogs.length === 0 ? (
                          <div className="text-[#6e7681] py-2">
                            Click &ldquo;Add to chart&rdquo; or press Ctrl+Enter to compile and view execution output.
                          </div>
                        ) : (
                          consoleLogs.map((log) => (
                            <div
                              key={log.id}
                              onClick={() => {
                                if (log.line) jumpToLineCol(log.line, log.column ?? 1);
                              }}
                              className={`flex items-start gap-2 leading-snug ${
                                log.line ? 'cursor-pointer hover:bg-white/[0.04] rounded px-1 -mx-1' : ''
                              }`}
                            >
                              <span className="text-[#6e7681] shrink-0 tabular-nums">{log.time}</span>
                              <span
                                className={
                                  log.kind === 'error'
                                    ? 'text-[#f87171]'
                                    : log.kind === 'success'
                                      ? 'text-[#3fb950]'
                                      : log.kind === 'warning'
                                        ? 'text-[#fbbf24]'
                                        : 'text-[#8b949e]'
                                }
                              >
                                {log.text}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </ScrollArea>
                  </div>
                )}
              </TabsContent>

              {/* PROBLEMS / DIAGNOSTICS VIEW */}
              <TabsContent value="problems" className="flex-1 flex flex-col m-0 min-h-0 overflow-hidden bg-[#0d1117] data-[hidden]:hidden">
                <div className="px-3 py-2 border-b border-[#262c36] bg-[#131722] flex items-center justify-between text-xs shrink-0">
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className={errorCount > 0 ? 'text-[#f87171] font-medium' : 'text-[#8b949e]'}>
                      {errorCount} {errorCount === 1 ? 'error' : 'errors'}
                    </span>
                    <span className="text-[#3d444d]">·</span>
                    <span className={warningCount > 0 ? 'text-[#fbbf24] font-medium' : 'text-[#8b949e]'}>
                      {warningCount} {warningCount === 1 ? 'warning' : 'warnings'}
                    </span>
                  </div>
                  <span className="text-[11px] text-[#6e7681]">
                    Click any diagnostic to jump to line
                  </span>
                </div>
                <ScrollArea className="flex-1">
                  {liveDiagnostics.length === 0 ? (
                    <div className="px-4 py-10 text-center space-y-1.5">
                      <CheckCircle2 className="w-5 h-5 text-[#089981] mx-auto" aria-hidden="true" />
                      <div className="text-xs font-medium text-[#e6edf3]">No problems detected</div>
                      <div className="text-[11px] text-[#6e7681]">
                        Syntax checks and sandbox validation passed.
                        {lastPlottedCount !== null ? ` Last evaluation produced ${lastPlottedCount} bars.` : ''}
                      </div>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#1f242d]">
                      {liveDiagnostics.map((d, idx) => (
                        <button
                          key={`${d.line}-${d.column}-${idx}`}
                          type="button"
                          onClick={() => jumpToLineCol(d.line, d.column)}
                          className="w-full px-3.5 py-2.5 flex items-start gap-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                        >
                          {d.severity === 'error' ? (
                            <AlertCircle className="w-3.5 h-3.5 text-[#f23645] shrink-0 mt-0.5" aria-hidden="true" />
                          ) : d.severity === 'warning' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#f59e0b] shrink-0 mt-0.5" aria-hidden="true" />
                          ) : (
                            <Info className="w-3.5 h-3.5 text-[#58a6ff] shrink-0 mt-0.5" aria-hidden="true" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="text-xs text-[#e6edf3] leading-snug">{d.message}</div>
                            <div className="font-pine-code text-[11px] text-[#6e7681] mt-0.5 tabular-nums">
                              Line {d.line}, Col {d.column}
                              {d.code ? ` · ${d.code}` : ''}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </ScrollArea>
              </TabsContent>

              {/* PINE API REFERENCE VIEW */}
              <TabsContent value="reference" className="flex-1 flex flex-col m-0 min-h-0 overflow-hidden bg-[#0d1117] data-[hidden]:hidden">
                <div className="px-3 py-2 border-b border-[#262c36] bg-[#131722] flex flex-wrap items-center gap-2 shrink-0">
                  <div className="relative flex-1 min-w-[160px] max-w-xs">
                    <Search className="w-3 h-3 text-[#6e7681] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                    <Input
                      type="text"
                      value={refFilter}
                      onChange={(e) => setRefFilter(e.target.value)}
                      placeholder="Search Pine functions..."
                      aria-label="Search Pine API reference"
                      className="h-7 pl-6 text-xs bg-[#0d1117] border-[#262c36] text-[#e6edf3] placeholder:text-[#6e7681] focus-visible:ring-[#2962ff]"
                    />
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    {(['all', 'ta', 'input', 'plot', 'color', 'math'] as const).map((ns) => (
                      <button
                        key={ns}
                        type="button"
                        onClick={() => setRefNamespace(ns)}
                        className={`h-6 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                          refNamespace === ns
                            ? 'bg-[#21262d] text-[#f0f6fc]'
                            : 'text-[#8b949e] hover:text-[#e6edf3] hover:bg-white/[0.04]'
                        }`}
                      >
                        {ns === 'all' ? 'All' : ns}
                      </button>
                    ))}
                  </div>
                </div>
                <ScrollArea className="flex-1">
                  <div className="p-3 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                    {filteredRef.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-md border border-[#262c36] bg-[#131722] flex flex-col justify-between gap-2"
                      >
                        <div>
                          <div className="font-pine-code text-xs font-medium text-[#dcdcaa] truncate">
                            {item.signature}
                          </div>
                          <p className="text-[11px] text-[#8b949e] mt-1 leading-snug">
                            {item.description}
                          </p>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-[#1f242d]">
                          <span className="font-pine-code text-[10px] text-[#6e7681]">
                            {item.namespace}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleInsertSnippet(item.snippet)}
                            className="text-[11px] font-medium text-[#58a6ff] hover:text-[#79c0ff] cursor-pointer"
                          >
                            Insert
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </TabsContent>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>

        {/* Real status bar — live diagnostics, cursor position, console toggle */}
        <div className="h-6 px-3 border-t border-[#262c36] bg-[#131722] flex items-center justify-between gap-3 text-[11px] text-[#8b949e] shrink-0 overflow-hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveView('problems')}
              className="flex items-center gap-1.5 hover:text-[#e6edf3] transition-colors whitespace-nowrap cursor-pointer"
            >
              {errorCount > 0 ? (
                <AlertCircle className="w-3 h-3 text-[#f23645]" aria-hidden="true" />
              ) : warningCount > 0 ? (
                <AlertTriangle className="w-3 h-3 text-[#f59e0b]" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3 h-3 text-[#089981]" aria-hidden="true" />
              )}
              <span className="font-pine-code tabular-nums">
                {errorCount} {errorCount === 1 ? 'error' : 'errors'} · {warningCount} {warningCount === 1 ? 'warning' : 'warnings'}
              </span>
            </button>

            <Separator orientation="vertical" className="h-3 bg-[#262c36]" />

            <button
              type="button"
              onClick={() => {
                setActiveView('editor');
                setConsoleOpen((v) => !v);
              }}
              className="flex items-center gap-1 hover:text-[#e6edf3] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Terminal className="w-3 h-3" aria-hidden="true" />
              <span>Console</span>
              {consoleOpen ? (
                <ChevronDown className="w-3 h-3" aria-hidden="true" />
              ) : (
                <ChevronUp className="w-3 h-3" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-3 shrink-0 font-pine-code text-[11px] tabular-nums whitespace-nowrap">
            {lastPlottedCount !== null && (
              <span className="hidden sm:inline text-[#6e7681]">
                {lastPlottedCount} bars
              </span>
            )}
            <span>
              Ln {cursor.line}, Col {cursor.col}
            </span>
            <span className="hidden sm:inline text-[#6e7681]">Spaces: 2</span>
            <span className="hidden md:inline text-[#6e7681]">Ctrl+Enter to plot</span>
          </div>
        </div>
      </Tabs>
    </div>
  );
}
