import type { BybitKline } from '../../shared/types.ts';
import {
  computeEMA,
  computeSMA,
  computeRSI,
  computeVWAP,
  computeATR,
  computeBollingerBands,
  computeMACD,
  type TimeValuePoint,
  type CustomIndicatorOutput,
} from '../chart/indicators.ts';

export const DEFAULT_PINE_V6_SCRIPT = `//@version=6
indicator("EMA 9/21 Ribbon", overlay=true)

// Inputs
fastLen = input.int(9, title="Fast EMA Length")
slowLen = input.int(21, title="Slow EMA Length")
src = close

// Moving averages & cross signal
fastEma = ta.ema(src, fastLen)
slowEma = ta.ema(src, slowLen)
isCross = ta.crossover(fastEma, slowEma)

// Plot series onto the chart
plot(fastEma, color="#2962ff", title="Fast EMA", linewidth=2)
plot(slowEma, color="#f23645", title="Slow EMA", linewidth=2)
`;

export const DEFAULT_PINE_V5_SCRIPT = `//@version=5
indicator("ATR Channel Bands", overlay=true)

// Inputs
len = input.int(20, title="Basis Length")
mult = input.float(2.0, title="ATR Multiplier")

// Band math (series-aware arithmetic)
basis = ta.sma(close, len)
dev = mult * ta.atr(len)
upper = basis + dev
lower = basis - dev

plot(basis, color="#2962ff", title="Basis SMA", linewidth=2)
plot(upper, color="#089981", title="Upper Band", linewidth=1)
plot(lower, color="#f23645", title="Lower Band", linewidth=1)
`;

export const DEFAULT_PINE_RSI_SCRIPT = `//@version=6
indicator("RSI 14 Momentum", overlay=false)

// Oscillator inputs
rsiLen = input.int(14, title="RSI Length")
maLen = input.int(9, title="Signal EMA")

rsiVal = ta.rsi(close, rsiLen)
rsiSig = ta.ema(rsiVal, maLen)

plot(rsiVal, color="#ab47bc", title="RSI 14", linewidth=2)
plot(rsiSig, color="#ff9800", title="RSI EMA", linewidth=1)
`;

export const DEFAULT_VELA_JS_SCRIPT = `// Vela JS Indicator — pure candle math
const fast = ema(candles, 9);
const slow = ema(candles, 21);
const slowMap = new Map(slow.map(p => [p.time, p.value]));

const midline = fast
  .filter(p => slowMap.has(p.time))
  .map(p => ({ time: p.time, value: (p.value + slowMap.get(p.time)) / 2 }));

return {
  name: "EMA 9/21 Midline",
  color: "#2962ff",
  data: midline,
};
`;

const MAX_PINE_SCRIPT_LENGTH = 30_000;

const FORBIDDEN_PATTERNS =
  /\b(window|document|globalThis|global|self|importScripts|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|cookie|eval|Function|import|require|process|constructor|prototype|__proto__|Reflect|Proxy)\b/;

export type PineDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface PineDiagnostic {
  severity: PineDiagnosticSeverity;
  line: number;
  column: number;
  endColumn?: number;
  message: string;
  code?: string;
}

export interface PineTranspileResult {
  output: CustomIndicatorOutput | null;
  plots: CustomIndicatorOutput[];
  error: string | null;
  diagnostics: PineDiagnostic[];
  mode: 'pine-v6' | 'pine-v5' | 'js';
  transpiledJs?: string;
}

export interface PineApiSnippet {
  id: string;
  namespace: 'ta' | 'input' | 'plot' | 'series' | 'math' | 'color';
  signature: string;
  description: string;
  snippet: string;
}

export const PINE_API_REFERENCE: PineApiSnippet[] = [
  {
    id: 'ta.ema',
    namespace: 'ta',
    signature: 'ta.ema(source, length)',
    description: 'Exponential moving average weighted toward recent bars.',
    snippet: 'emaVal = ta.ema(close, 14)\nplot(emaVal, color="#2962ff", title="EMA 14")',
  },
  {
    id: 'ta.sma',
    namespace: 'ta',
    signature: 'ta.sma(source, length)',
    description: 'Simple arithmetic moving average over the last length bars.',
    snippet: 'smaVal = ta.sma(close, 20)\nplot(smaVal, color="#ff9800", title="SMA 20")',
  },
  {
    id: 'ta.wma',
    namespace: 'ta',
    signature: 'ta.wma(source, length)',
    description: 'Linearly weighted moving average giving newest bars higher weight.',
    snippet: 'wmaVal = ta.wma(close, 20)\nplot(wmaVal, color="#26c6da", title="WMA 20")',
  },
  {
    id: 'ta.rsi',
    namespace: 'ta',
    signature: 'ta.rsi(source, length)',
    description: 'Wilder Relative Strength Index momentum oscillator (0 to 100).',
    snippet: 'rsiVal = ta.rsi(close, 14)\nplot(rsiVal, color="#ab47bc", title="RSI 14")',
  },
  {
    id: 'ta.atr',
    namespace: 'ta',
    signature: 'ta.atr(length)',
    description: 'Average True Range volatility measure using high, low, and close.',
    snippet: 'atrVal = ta.atr(14)\nupper = ta.sma(close, 20) + atrVal * 2\nplot(upper, color="#089981", title="Upper")',
  },
  {
    id: 'ta.macd',
    namespace: 'ta',
    signature: 'ta.macd(fast, slow, signal)',
    description: 'MACD line series computed from fast and slow EMAs.',
    snippet: 'macdLine = ta.macd(12, 26, 9)\nplot(macdLine, color="#2962ff", title="MACD")',
  },
  {
    id: 'ta.vwap',
    namespace: 'ta',
    signature: 'ta.vwap()',
    description: 'UTC session-anchored volume-weighted average price.',
    snippet: 'vwapLine = ta.vwap()\nplot(vwapLine, color="#f59e0b", title="VWAP")',
  },
  {
    id: 'ta.crossover',
    namespace: 'ta',
    signature: 'ta.crossover(seriesA, seriesB)',
    description: 'Emits 1 on bars where seriesA crosses above seriesB, else 0.',
    snippet: 'crossUp = ta.crossover(ta.ema(close, 9), ta.ema(close, 21))',
  },
  {
    id: 'ta.crossunder',
    namespace: 'ta',
    signature: 'ta.crossunder(seriesA, seriesB)',
    description: 'Emits 1 on bars where seriesA crosses below seriesB, else 0.',
    snippet: 'crossDn = ta.crossunder(ta.ema(close, 9), ta.ema(close, 21))',
  },
  {
    id: 'ta.highest',
    namespace: 'ta',
    signature: 'ta.highest(source, length)',
    description: 'Highest numeric value over the lookback window.',
    snippet: 'hh = ta.highest(high, 20)\nplot(hh, color="#089981", title="20 High")',
  },
  {
    id: 'ta.lowest',
    namespace: 'ta',
    signature: 'ta.lowest(source, length)',
    description: 'Lowest numeric value over the lookback window.',
    snippet: 'll = ta.lowest(low, 20)\nplot(ll, color="#f23645", title="20 Low")',
  },
  {
    id: 'input.int',
    namespace: 'input',
    signature: 'input.int(defval, title="...")',
    description: 'Declares an integer parameter for indicator tuning.',
    snippet: 'length = input.int(14, title="Length")',
  },
  {
    id: 'input.float',
    namespace: 'input',
    signature: 'input.float(defval, title="...")',
    description: 'Declares a floating-point multiplier or threshold parameter.',
    snippet: 'mult = input.float(2.0, title="Multiplier")',
  },
  {
    id: 'plot',
    namespace: 'plot',
    signature: 'plot(series, color="...", title="...", linewidth=2)',
    description: 'Plots a numeric series directly on the chart canvas.',
    snippet: 'plot(close, color="#2962ff", title="Close", linewidth=2)',
  },
  {
    id: 'color.new',
    namespace: 'color',
    signature: 'color.new(baseColor, transp)',
    description: 'Returns a color token usable inside plot() calls.',
    snippet: 'col = color.new(color.blue, 20)',
  },
  {
    id: 'math.abs',
    namespace: 'math',
    signature: 'math.abs(x) / math.max(a, b) / math.min(a, b)',
    description: 'Standard numeric math utilities mapped to safe Math helpers.',
    snippet: 'spread = math.abs(close - open)',
  },
];

export function detectScriptMode(sourceCode: string): 'pine-v6' | 'pine-v5' | 'js' {
  if (/\/\/\s*@version\s*=\s*6\b/.test(sourceCode)) return 'pine-v6';
  if (/\/\/\s*@version\s*=\s*5\b/.test(sourceCode)) return 'pine-v5';
  const trimmed = sourceCode.trim();
  if (
    trimmed.includes('indicator(') ||
    trimmed.includes('study(') ||
    trimmed.includes('strategy(') ||
    /\bta\.\w+\s*\(/.test(sourceCode) ||
    /\bplot\s*\(/.test(sourceCode)
  ) {
    return 'pine-v5';
  }
  return 'js';
}

function isPineSyntax(sourceCode: string): boolean {
  const trimmed = sourceCode.trim();
  return (
    /\/\/\s*@version\s*=/.test(trimmed) ||
    /\b(?:indicator|study|strategy)\s*\(/.test(sourceCode) ||
    /\bta\.\w+\s*\(/.test(sourceCode) ||
    /\bplot\s*\(/.test(sourceCode)
  );
}

/**
 * Splits a line into code and trailing single-line comment while respecting string quotes.
 */
function splitLineComment(line: string): { code: string; comment: string } {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '/' && line[i + 1] === '/') {
        return { code: line.slice(0, i), comment: line.slice(i) };
      }
    }
  }
  return { code: line, comment: '' };
}

/**
 * Fast, zero-execution static analyzer returning exact line/column diagnostics.
 */
export function analyzePineScript(sourceCode: string): PineDiagnostic[] {
  const diagnostics: PineDiagnostic[] = [];
  if (!sourceCode.trim()) {
    diagnostics.push({
      severity: 'warning',
      line: 1,
      column: 1,
      message: 'Editor is empty. Start with //@version=6 and an indicator() declaration, or load a template.',
      code: 'EMPTY_SCRIPT',
    });
    return diagnostics;
  }

  if (sourceCode.length > MAX_PINE_SCRIPT_LENGTH) {
    diagnostics.push({
      severity: 'error',
      line: 1,
      column: 1,
      message: `Script exceeds max length of ${MAX_PINE_SCRIPT_LENGTH.toLocaleString()} characters.`,
      code: 'MAX_LENGTH',
    });
  }

  const lines = sourceCode.split('\n');
  const pine = isPineSyntax(sourceCode);
  let hasPlotOrReturn = false;
  let hasVersion = false;
  let hasDeclaration = false;

  const bracketStack: Array<{ ch: string; line: number; col: number }> = [];
  const matching: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closing: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    if (/^\s*\/\/\s*@version\s*=\s*[56]\b/.test(rawLine)) {
      hasVersion = true;
    }
    if (/^\s*\/\/\s*@version\s*=\s*([1-4]|[7-9]|\d{2,})\b/.test(rawLine)) {
      diagnostics.push({
        severity: 'warning',
        line: lineNum,
        column: 1,
        endColumn: rawLine.length + 1,
        message: 'Only Pine Script v5 and v6 directives are supported in Vela Pine Studio.',
        code: 'UNSUPPORTED_VERSION',
      });
    }

    const { code } = splitLineComment(rawLine);
    if (!code.trim()) continue;

    if (/\b(?:indicator|study|strategy)\s*\(/.test(code)) hasDeclaration = true;
    if (/\bplot\s*\(/.test(code) || /\breturn\b/.test(code)) hasPlotOrReturn = true;

    // Check restricted identifiers outside strings and comments
    const withoutStrings = code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) => ' '.repeat(m.length));
    const forbiddenRe = new RegExp(FORBIDDEN_PATTERNS.source, 'g');
    let fMatch: RegExpExecArray | null;
    while ((fMatch = forbiddenRe.exec(withoutStrings)) !== null) {
      diagnostics.push({
        severity: 'error',
        line: lineNum,
        column: fMatch.index + 1,
        endColumn: fMatch.index + fMatch[0].length + 1,
        message: `Restricted identifier "${fMatch[0]}". Pine scripts must contain pure chart math only.`,
        code: 'RESTRICTED_ID',
      });
    }

    if (pine && /\brequest\.security\s*\(/.test(withoutStrings)) {
      const col = withoutStrings.indexOf('request.security') + 1;
      diagnostics.push({
        severity: 'warning',
        line: lineNum,
        column: col,
        endColumn: col + 16,
        message: 'request.security() is not evaluated in the local single-timeframe engine.',
        code: 'UNSUPPORTED_CALL',
      });
    }

    if (pine && /\bplot\s*\(\s*\)/.test(withoutStrings)) {
      const col = withoutStrings.indexOf('plot') + 1;
      diagnostics.push({
        severity: 'error',
        line: lineNum,
        column: col,
        endColumn: col + 6,
        message: 'plot() requires at least a series expression argument.',
        code: 'EMPTY_PLOT',
      });
    }

    // Track unclosed quotes and mismatched brackets per line (quotes) / whole file (brackets)
    let quote: '"' | "'" | null = null;
    let quoteCol = 1;
    for (let c = 0; c < code.length; c += 1) {
      const ch = code[c];
      if (quote) {
        if (ch === '\\') {
          c += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        quoteCol = c + 1;
      } else if (matching[ch]) {
        bracketStack.push({ ch, line: lineNum, col: c + 1 });
      } else if (closing[ch]) {
        const last = bracketStack[bracketStack.length - 1];
        if (!last || last.ch !== closing[ch]) {
          diagnostics.push({
            severity: 'error',
            line: lineNum,
            column: c + 1,
            endColumn: c + 2,
            message: `Unmatched closing "${ch}".`,
            code: 'SYNTAX_BRACKET',
          });
        } else {
          bracketStack.pop();
        }
      }
    }
    if (quote) {
      diagnostics.push({
        severity: 'error',
        line: lineNum,
        column: quoteCol,
        endColumn: code.length + 1,
        message: `Unterminated string literal (${quote}).`,
        code: 'SYNTAX_STRING',
      });
    }
  }

  for (const unclosed of bracketStack) {
    diagnostics.push({
      severity: 'error',
      line: unclosed.line,
      column: unclosed.col,
      endColumn: unclosed.col + 1,
      message: `Unclosed "${unclosed.ch}" bracket.`,
      code: 'SYNTAX_BRACKET',
    });
  }

  if (pine && !hasVersion) {
    diagnostics.push({
      severity: 'info',
      line: 1,
      column: 1,
      message: 'Consider adding //@version=6 at line 1 for explicit Pine Script version clarity.',
      code: 'MISSING_VERSION',
    });
  }

  if (pine && !hasDeclaration) {
    diagnostics.push({
      severity: 'info',
      line: 1,
      column: 1,
      message: 'Tip: Declare indicator("Title", overlay=true) so the chart label matches your script.',
      code: 'MISSING_DECLARATION',
    });
  }

  if (!hasPlotOrReturn) {
    diagnostics.push({
      severity: 'warning',
      line: lines.length,
      column: 1,
      message: pine
        ? 'No plot() statement found. Add plot(series, color="#2962ff", title="...") to display on chart.'
        : 'No return statement found. Return { name, color, data } to render on chart.',
      code: 'NO_OUTPUT',
    });
  }

  return diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
}

/**
 * Splits top-level comma-separated function call arguments, respecting nesting & quotes.
 */
function splitTopLevelArgs(argText: string): string[] {
  const args: string[] = [];
  let current = '';
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < argText.length; i += 1) {
    const ch = argText[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < argText.length) {
        current += argText[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

/**
 * Finds the matching closing paren index for '(' at openIdx, or -1.
 */
function findMatchingParen(src: string, openIdx: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = openIdx; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Rewrites Pine named arguments in plot(...) and input.*(...) into valid JS calls.
 */
function rewritePineCalls(line: string): string {
  // Rewrite plot(series, named or positional args...) -> _plot(series, { ... })
  let out = line;
  const plotRe = /\bplot\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = plotRe.exec(out)) !== null) {
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingParen(out, openIdx);
    if (closeIdx === -1) break;
    const inner = out.slice(openIdx + 1, closeIdx);
    const args = splitTopLevelArgs(inner);
    if (args.length === 0) break;
    const seriesExpr = args[0];
    const optsParts: string[] = [];
    const positionalMap = ['title', 'color', 'linewidth'];
    let posIdx = 0;
    for (let k = 1; k < args.length; k += 1) {
      const arg = args[k];
      const eqMatch = arg.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
      if (eqMatch) {
        optsParts.push(`${eqMatch[1]}: ${eqMatch[2]}`);
      } else if (posIdx < positionalMap.length) {
        optsParts.push(`${positionalMap[posIdx]}: ${arg}`);
        posIdx += 1;
      }
    }
    const replacement = `_plot(${seriesExpr}, { ${optsParts.join(', ')} })`;
    out = out.slice(0, match.index) + replacement + out.slice(closeIdx + 1);
    plotRe.lastIndex = match.index + replacement.length;
  }

  // Rewrite input.int/float/bool/source/string(defval, title="...") -> input.type(defval)
  const inputRe = /\binput\.(int|float|bool|source|string)\s*\(/g;
  while ((match = inputRe.exec(out)) !== null) {
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingParen(out, openIdx);
    if (closeIdx === -1) break;
    const inner = out.slice(openIdx + 1, closeIdx);
    const args = splitTopLevelArgs(inner);
    const defArg = args.find((a) => !/^[A-Za-z_]\w*\s*=/.test(a))
      ?? args.find((a) => /^defval\s*=/.test(a))?.replace(/^defval\s*=\s*/, '')
      ?? '0';
    const replacement = `input.${match[1]}(${defArg})`;
    out = out.slice(0, match.index) + replacement + out.slice(closeIdx + 1);
    inputRe.lastIndex = match.index + replacement.length;
  }

  return out;
}

/**
 * Rewrites simple binary series arithmetic (`a + b`, `a - b`, `a * b`, `a / b`)
 * on right-hand side expressions so Pine series math works natively.
 */
function rewritePineRhsArithmetic(rhs: string): string {
  // Replace bare Pine binary ops outside strings only when expression contains identifiers/calls
  const trimmed = rhs.trim();
  if (!/[+\-*/]/.test(trimmed)) return trimmed;
  // Don't rewrite string literals or single negative literals
  if (/^["'].*["']$/.test(trimmed)) return trimmed;
  if (/^-\d+(\.\d+)?$/.test(trimmed)) return trimmed;

  // Handle simple top-level `+` or `-` first (lowest precedence)
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === quote && trimmed[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ')') depth += 1;
    else if (ch === '(') depth -= 1;
    else if (depth === 0 && (ch === '+' || ch === '-') && i > 0) {
      const prev = trimmed.slice(0, i).trim();
      const next = trimmed.slice(i + 1).trim();
      if (prev && next && !/[+\-*/=(,]$/.test(prev)) {
        const op = ch === '+' ? '_add' : '_sub';
        return `${op}(${rewritePineRhsArithmetic(prev)}, ${rewritePineRhsArithmetic(next)})`;
      }
    }
  }

  // Handle top-level `*` or `/`
  depth = 0;
  quote = null;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === quote && trimmed[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ')') depth += 1;
    else if (ch === '(') depth -= 1;
    else if (depth === 0 && (ch === '*' || ch === '/') && i > 0) {
      const prev = trimmed.slice(0, i).trim();
      const next = trimmed.slice(i + 1).trim();
      if (prev && next && !/[+\-*/=(,]$/.test(prev)) {
        const op = ch === '*' ? '_mul' : '_div';
        return `${op}(${rewritePineRhsArithmetic(prev)}, ${rewritePineRhsArithmetic(next)})`;
      }
    }
  }

  return trimmed;
}

function buildPinePreamble(): string[] {
  return [
    '"use strict";',
    'const _toArr = (v) => {',
    '  if (Array.isArray(v)) {',
    '    return v.map((x, idx) => typeof x === "number" ? x : (x && typeof x === "object" && Number.isFinite(x.value) ? x.value : NaN));',
    '  }',
    '  return null;',
    '};',
    'const _alignSeries = (v) => {',
    '  if (Array.isArray(v) && v.length > 0 && v[0] && typeof v[0] === "object" && "time" in v[0]) {',
    '    const m = new Map(v.map((p) => [p.time, p.value]));',
    '    return candles.map((c) => (m.has(c.time) ? m.get(c.time) : NaN));',
    '  }',
    '  if (Array.isArray(v)) return v.map((x) => Number(x));',
    '  return null;',
    '};',
    'const _binOp = (a, b, fn) => {',
    '  const arrA = _alignSeries(a);',
    '  const arrB = _alignSeries(b);',
    '  if (!arrA && !arrB) return fn(Number(a), Number(b));',
    '  return candles.map((c, i) => {',
    '    const av = arrA ? arrA[i] : Number(a);',
    '    const bv = arrB ? arrB[i] : Number(b);',
    '    const val = Number.isFinite(av) && Number.isFinite(bv) ? fn(av, bv) : NaN;',
    '    return { time: c.time, value: val };',
    '  });',
    '};',
    'const _add = (a, b) => _binOp(a, b, (x, y) => x + y);',
    'const _sub = (a, b) => _binOp(a, b, (x, y) => x - y);',
    'const _mul = (a, b) => _binOp(a, b, (x, y) => x * y);',
    'const _div = (a, b) => _binOp(a, b, (x, y) => (y === 0 ? NaN : x / y));',
    'const _seriesToKlines = (src) => {',
    '  const arr = _alignSeries(src);',
    '  if (!arr) return candles;',
    '  const out = [];',
    '  for (let i = 0; i < candles.length; i += 1) {',
    '    if (Number.isFinite(arr[i])) out.push({ ...candles[i], close: arr[i] });',
    '  }',
    '  return out;',
    '};',
    'const close = candles.map((c) => ({ time: c.time, value: c.close }));',
    'const open = candles.map((c) => ({ time: c.time, value: c.open }));',
    'const high = candles.map((c) => ({ time: c.time, value: c.high }));',
    'const low = candles.map((c) => ({ time: c.time, value: c.low }));',
    'const hl2 = candles.map((c) => ({ time: c.time, value: (c.high + c.low) / 2 }));',
    'const hlc3 = candles.map((c) => ({ time: c.time, value: (c.high + c.low + c.close) / 3 }));',
    'const ohlc4 = candles.map((c) => ({ time: c.time, value: (c.open + c.high + c.low + c.close) / 4 }));',
    'const volume = candles.map((c) => ({ time: c.time, value: c.volume }));',
    'const time = candles.map((c) => c.time);',
    'const bar_index = candles.map((_, i) => i);',
    'const na = NaN;',
    'const color = {',
    '  blue: "#2962ff", teal: "#089981", green: "#089981", lime: "#22c55e",',
    '  red: "#f23645", orange: "#ff9800", yellow: "#f2cc60", purple: "#ab47bc",',
    '  fuchsia: "#e040fb", aqua: "#26c6da", pink: "#f472b6", white: "#f8fafc",',
    '  gray: "#787b86", silver: "#b2b5be", black: "#131722", navy: "#1e3a8a",',
    '  new: (base) => (typeof base === "string" ? base : "#2962ff"),',
    '  rgb: (r, g, b) => "#" + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join(""),',
    '};',
    'const math = Math;',
    'const _windowFn = (src, len, pick) => {',
    '  const arr = _alignSeries(src) || candles.map((c) => c.close);',
    '  const n = Math.max(1, Math.round(len || 14));',
    '  const out = [];',
    '  for (let i = n - 1; i < candles.length; i += 1) {',
    '    const slice = arr.slice(i - n + 1, i + 1).filter(Number.isFinite);',
    '    if (slice.length > 0) out.push({ time: candles[i].time, value: pick(slice) });',
    '  }',
    '  return out;',
    '};',
    'const ta = {',
    '  ema: (src, len) => ema(_seriesToKlines(src), Math.max(1, Math.round(len || 14))),',
    '  sma: (src, len) => sma(_seriesToKlines(src), Math.max(1, Math.round(len || 14))),',
    '  wma: (src, len) => {',
    '    const arr = _alignSeries(src) || candles.map((c) => c.close);',
    '    const n = Math.max(1, Math.round(len || 14));',
    '    const denom = (n * (n + 1)) / 2;',
    '    const out = [];',
    '    for (let i = n - 1; i < candles.length; i += 1) {',
    '      let sum = 0; let ok = true;',
    '      for (let j = 0; j < n; j += 1) {',
    '        const v = arr[i - n + 1 + j];',
    '        if (!Number.isFinite(v)) { ok = false; break; }',
    '        sum += v * (j + 1);',
    '      }',
    '      if (ok) out.push({ time: candles[i].time, value: sum / denom });',
    '    }',
    '    return out;',
    '  },',
    '  rsi: (src, len) => rsi(_seriesToKlines(src), Math.max(2, Math.round(len || 14))),',
    '  atr: (len) => atr(candles, Math.max(1, Math.round(len || 14))),',
    '  vwap: () => vwap(candles),',
    '  macd: (f, s, sig) => macd(candles, f || 12, s || 26, sig || 9),',
    '  bb: (src, len, mult) => bb(_seriesToKlines(src), len || 20, mult || 2),',
    '  highest: (src, len) => _windowFn(src, len, (s) => Math.max(...s)),',
    '  lowest: (src, len) => _windowFn(src, len, (s) => Math.min(...s)),',
    '  change: (src, len = 1) => {',
    '    const arr = _alignSeries(src) || candles.map((c) => c.close);',
    '    const n = Math.max(1, Math.round(len));',
    '    return candles.slice(n).map((c, idx) => ({ time: c.time, value: arr[idx + n] - arr[idx] }));',
    '  },',
    '  crossover: (a, b) => {',
    '    const aa = _alignSeries(a); const bbArr = _alignSeries(b);',
    '    return candles.slice(1).map((c, idx) => {',
    '      const i = idx + 1;',
    '      const av = aa ? aa[i] : Number(a); const bv = bbArr ? bbArr[i] : Number(b);',
    '      const pa = aa ? aa[i - 1] : Number(a); const pb = bbArr ? bbArr[i - 1] : Number(b);',
    '      return { time: c.time, value: pa <= pb && av > bv ? 1 : 0 };',
    '    });',
    '  },',
    '  crossunder: (a, b) => {',
    '    const aa = _alignSeries(a); const bbArr = _alignSeries(b);',
    '    return candles.slice(1).map((c, idx) => {',
    '      const i = idx + 1;',
    '      const av = aa ? aa[i] : Number(a); const bv = bbArr ? bbArr[i] : Number(b);',
    '      const pa = aa ? aa[i - 1] : Number(a); const pb = bbArr ? bbArr[i - 1] : Number(b);',
    '      return { time: c.time, value: pa >= pb && av < bv ? 1 : 0 };',
    '    });',
    '  },',
    '};',
    'const input = { int: (d) => d, float: (d) => d, bool: (d) => d, source: (d) => d, string: (d) => d };',
    'const _plots = [];',
    'function _plot(series, opts = {}) {',
    '  if (!series) return;',
    '  const data = [];',
    '  if (Array.isArray(series)) {',
    '    for (let i = 0; i < series.length; i += 1) {',
    '      const item = series[i];',
    '      if (item && typeof item === "object" && "time" in item && Number.isFinite(item.value)) {',
    '        data.push({ time: Number(item.time), value: Number(item.value) });',
    '      } else if (typeof item === "number" && Number.isFinite(item) && candles[i]) {',
    '        data.push({ time: candles[i].time, value: item });',
    '      }',
    '    }',
    '  }',
    '  _plots.push({',
    '    name: typeof opts.title === "string" && opts.title ? opts.title : "Plot",',
    '    color: typeof opts.color === "string" ? opts.color : "#2962ff",',
    '    lineWidth: Number.isFinite(Number(opts.linewidth)) ? Math.max(1, Math.min(5, Number(opts.linewidth))) : 2,',
    '    data,',
    '  });',
    '}',
  ];
}

function extractErrorLocation(err: unknown, lineOffset: number, maxLines: number): { line: number; column: number } {
  const fallback = { line: 1, column: 1 };
  if (!(err instanceof Error) || !err.stack) return fallback;
  // Chrome/V8 format: `<anonymous>:LINE:COL`
  const match = err.stack.match(/<anonymous>:(\d+):(\d+)/);
  if (!match) return fallback;
  const rawLine = Number(match[1]);
  const rawCol = Number(match[2]);
  if (!Number.isFinite(rawLine)) return fallback;
  // Function(...) adds 2 wrapper lines (`function anonymous(...){` + `"use strict";`)
  const userLine = Math.max(1, Math.min(maxLines, rawLine - lineOffset));
  const userCol = Number.isFinite(rawCol) ? Math.max(1, rawCol) : 1;
  return { line: userLine, column: userCol };
}

/**
 * Transpiles Pine Script v5 / v6 or executes pure Vela JS script against candles.
 */
export function evaluatePineOrJsScript(
  sourceCode: string,
  klines: BybitKline[]
): PineTranspileResult {
  const mode = detectScriptMode(sourceCode);
  const staticDiagnostics = analyzePineScript(sourceCode);

  if (!sourceCode.trim()) {
    return {
      output: null,
      plots: [],
      error: 'Script source is empty.',
      diagnostics: staticDiagnostics,
      mode,
    };
  }
  if (sourceCode.length > MAX_PINE_SCRIPT_LENGTH) {
    return {
      output: null,
      plots: [],
      error: `Script exceeds max length of ${MAX_PINE_SCRIPT_LENGTH.toLocaleString()} characters.`,
      diagnostics: staticDiagnostics,
      mode,
    };
  }
  if (FORBIDDEN_PATTERNS.test(sourceCode)) {
    const firstForbidden = staticDiagnostics.find((d) => d.code === 'RESTRICTED_ID');
    return {
      output: null,
      plots: [],
      error: firstForbidden?.message ?? 'Restricted identifier detected. Pine scripts must contain pure chart math only.',
      diagnostics: staticDiagnostics,
      mode,
    };
  }

  const lines = sourceCode.split('\n');
  let jsCode = sourceCode;
  let indicatorName = 'Custom Indicator';
  const defaultColor = '#2962ff';
  // Offset accounts for `function anonymous(...) {` + `"use strict";`
  let lineOffset = 2;

  if (mode !== 'js') {
    const titleMatch = sourceCode.match(/(?:indicator|study|strategy)\s*\(\s*["']([^"']+)["']/);
    if (titleMatch && titleMatch[1]) {
      indicatorName = titleMatch[1];
    }

    const preamble = buildPinePreamble();
    // Offset accounts for `function anonymous(...) {` + opening newline in V8 + preamble lines
    lineOffset = preamble.length + 2;

    const declaredVars = new Set<string>([
      'close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume', 'time', 'bar_index',
      'na', 'color', 'math', 'ta', 'input', 'candles',
    ]);
    const bodyLines: string[] = [];

    for (const rawLine of lines) {
      const { code: codePart } = splitLineComment(rawLine);
      const tLine = codePart.trim();

      // Replace stripped directives with blank lines to preserve exact 1-to-1 line numbers!
      if (!tLine || /^(?:indicator|study|strategy)\s*\(/.test(tLine)) {
        bodyLines.push('');
        continue;
      }

      let transformed = rewritePineCalls(codePart);

      // Handle `var foo = expr` / `varip foo = expr`
      const varDeclMatch = transformed.match(/^(\s*)(?:varip|var)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/);
      if (varDeclMatch) {
        const [, indent, varName, rhs] = varDeclMatch;
        declaredVars.add(varName);
        bodyLines.push(`${indent}let ${varName} = ${rewritePineRhsArithmetic(rhs)};`);
        continue;
      }

      // Handle `foo := expr` reassignment
      const reassignMatch = transformed.match(/^(\s*)([A-Za-z_]\w*)\s*:=\s*(.+)$/);
      if (reassignMatch) {
        const [, indent, varName, rhs] = reassignMatch;
        bodyLines.push(`${indent}${varName} = ${rewritePineRhsArithmetic(rhs)};`);
        continue;
      }

      // Handle bare Pine assignment `foo = expr` (exclude `==`, `!=`, `<=`, `>=`)
      const assignMatch = transformed.match(/^(\s*)([A-Za-z_]\w*)\s*=(?!=)\s*(.+)$/);
      if (assignMatch) {
        const [, indent, varName, rhs] = assignMatch;
        const safeRhs = rewritePineRhsArithmetic(rhs);
        if (declaredVars.has(varName)) {
          bodyLines.push(`${indent}${varName} = ${safeRhs};`);
        } else {
          declaredVars.add(varName);
          bodyLines.push(`${indent}let ${varName} = ${safeRhs};`);
        }
        continue;
      }

      bodyLines.push(transformed);
    }

    const safeTitle = JSON.stringify(indicatorName);
    const tail = `return { primary: _plots.length > 0 ? _plots[0] : { name: ${safeTitle}, color: "${defaultColor}", data: [] }, plots: _plots };`;
    jsCode = [...preamble, ...bodyLines, tail].join('\n');
  }

  try {
    const safeCandles = klines.map((c) => Object.freeze({ ...c }));
    const runner = new Function(
      'candles',
      'ema',
      'sma',
      'rsi',
      'vwap',
      'atr',
      'macd',
      'bb',
      mode === 'js' ? `"use strict";\n${jsCode}` : jsCode
    ) as (
      candles: readonly BybitKline[],
      emaFn: (c: BybitKline[], len: number) => TimeValuePoint[],
      smaFn: (c: BybitKline[], len: number) => TimeValuePoint[],
      rsiFn: (c: BybitKline[], len: number) => TimeValuePoint[],
      vwapFn: (c: BybitKline[]) => TimeValuePoint[],
      atrFn: (c: BybitKline[], len: number) => TimeValuePoint[],
      macdFn: (c: BybitKline[], f?: number, s?: number, sig?: number) => TimeValuePoint[],
      bbFn: (c: BybitKline[], p?: number, d?: number) => TimeValuePoint[]
    ) => unknown;

    const raw = runner(
      safeCandles,
      computeEMA,
      computeSMA,
      computeRSI,
      computeVWAP,
      computeATR,
      (c, f, s, sig) => computeMACD(c, f, s, sig).map((m): TimeValuePoint => ({ time: m.time, value: m.macd })),
      (c, p, d) => computeBollingerBands(c, p, d).map((b): TimeValuePoint => ({ time: b.time, value: b.middle }))
    );

    const normalizePlot = (candidate: unknown): CustomIndicatorOutput | null => {
      if (!candidate || typeof candidate !== 'object') return null;
      const obj = candidate as Record<string, unknown>;
      const rawData = Array.isArray(obj.data) ? obj.data : [];
      const data: TimeValuePoint[] = [];
      for (const pt of rawData) {
        if (!pt || typeof pt !== 'object') continue;
        const t = Number((pt as Record<string, unknown>).time);
        const v = Number((pt as Record<string, unknown>).value);
        if (Number.isFinite(t) && Number.isFinite(v)) {
          data.push({ time: t, value: v });
        }
      }
      const color =
        typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
          ? obj.color
          : defaultColor;
      const lineWidth = Number.isFinite(Number(obj.lineWidth))
        ? Math.max(1, Math.min(5, Number(obj.lineWidth)))
        : 2;
      return {
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : indicatorName,
        color,
        lineWidth,
        data,
      };
    };

    if (!raw || typeof raw !== 'object') {
      const msg = 'Script did not return a valid plot series.';
      return {
        output: null,
        plots: [],
        error: msg,
        diagnostics: [...staticDiagnostics, { severity: 'error', line: lines.length, column: 1, message: msg }],
        mode,
        transpiledJs: jsCode,
      };
    }

    let plots: CustomIndicatorOutput[] = [];
    let primary: CustomIndicatorOutput | null = null;
    const rawObj = raw as Record<string, unknown>;
    if (Array.isArray(rawObj.plots) && 'primary' in rawObj) {
      plots = rawObj.plots.map(normalizePlot).filter((p): p is CustomIndicatorOutput => p !== null);
      primary = plots[0] ?? normalizePlot(rawObj.primary);
    } else {
      primary = normalizePlot(rawObj);
      if (primary) plots = [primary];
    }

    if (!primary) {
      const msg = 'Script did not produce any plottable output.';
      return {
        output: null,
        plots: [],
        error: msg,
        diagnostics: [...staticDiagnostics, { severity: 'error', line: lines.length, column: 1, message: msg }],
        mode,
        transpiledJs: jsCode,
      };
    }

    return {
      output: primary,
      plots,
      error: null,
      diagnostics: staticDiagnostics,
      mode,
      transpiledJs: jsCode,
    };
  } catch (err) {
    const loc = extractErrorLocation(err, lineOffset, lines.length);
    const msg = err instanceof Error ? err.message : 'Script execution runtime error';
    const hasExistingSameLine = staticDiagnostics.some(
      (d) => d.severity === 'error' && d.line === loc.line
    );
    const diagnostics: PineDiagnostic[] = hasExistingSameLine
      ? staticDiagnostics
      : [...staticDiagnostics, { severity: 'error', line: loc.line, column: loc.column, message: msg, code: 'RUNTIME_ERROR' }];
    return {
      output: null,
      plots: [],
      error: `Line ${loc.line}: ${msg}`,
      diagnostics: diagnostics.sort((a, b) => a.line - b.line || a.column - b.column),
      mode,
      transpiledJs: jsCode,
    };
  }
}
