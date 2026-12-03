import type { User as FirebaseUser } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AlertConditionType,
  AlertRuleRecord,
  AnalysisNoteRecord,
  BybitInterval,
  MultiChartLayoutType,
} from '../../shared/types';
import { OperationType, db, handleFirestoreError } from '../firebase';

// Blueprint-synchronized validation constants (matching firebase-blueprint.json & firestore.rules)
const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const SYMBOL_PATTERN = /^[A-Z0-9]+$/;
const VALID_INTERVALS = new Set<BybitInterval>([
  '1',
  '3',
  '5',
  '15',
  '30',
  '60',
  '120',
  '240',
  '360',
  '720',
  'D',
  'W',
  'M',
]);
const VALID_LAYOUTS = new Set<MultiChartLayoutType>(['1x1', '2x1', '1x2', '2x2']);
const VALID_CONDITIONS = new Set<AlertConditionType>([
  'price_above',
  'price_below',
  'rsi_above',
  'rsi_below',
  'ema_cross_bull',
  'ema_cross_bear',
  'candle_close_above',
  'candle_close_below',
  'smc_bos_bull',
  'smc_bos_bear',
  'smc_choch_bull',
  'smc_choch_bear',
  'smc_ob_tap',
]);

const MAX_ID_LENGTH = 128;
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_PHOTO_URL_LENGTH = 512;
const MAX_EMAIL_LENGTH = 160;
const MAX_SYMBOL_LENGTH = 24;
const MAX_SYMBOLS_LIST = 60;
const MAX_NOTE_TITLE_LENGTH = 120;
const MAX_NOTE_BODY_LENGTH = 4000;
const MAX_ALERT_MESSAGE_LENGTH = 240;

export interface FirebaseWorkspaceData {
  activeSymbol: string;
  activeInterval: BybitInterval;
  layoutType: MultiChartLayoutType;
  watchlistSymbols: string[];
  redFlagSymbols: string[];
}

function sanitizeId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, MAX_ID_LENGTH);
  if (cleaned.length >= 1 && ID_PATTERN.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeSymbol(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, MAX_SYMBOL_LENGTH);
  return cleaned.length >= 3 && SYMBOL_PATTERN.test(cleaned) ? cleaned : 'BTCUSDT';
}

function sanitizeInterval(raw: string): BybitInterval {
  return VALID_INTERVALS.has(raw as BybitInterval) ? (raw as BybitInterval) : '15';
}

function sanitizeLayout(raw: string): MultiChartLayoutType {
  return VALID_LAYOUTS.has(raw as MultiChartLayoutType) ? (raw as MultiChartLayoutType) : '1x1';
}

function sanitizeSymbolList(list: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const sym = sanitizeSymbol(raw);
    if (!seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
      if (out.length >= MAX_SYMBOLS_LIST) break;
    }
  }
  return out;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

/**
 * Ensures /users/{uid} (non-PII profile) exists first (Master Gate),
 * then synchronizes isolated PII at /users/{uid}/private/info.
 */
export async function ensureFirebaseUserDocs(fbUser: FirebaseUser): Promise<void> {
  const uid = sanitizeId(fbUser.uid, 'u');
  const displayName = (fbUser.displayName?.trim() || fbUser.email?.split('@')[0] || 'Trader').slice(
    0,
    MAX_DISPLAY_NAME_LENGTH
  );
  const photoURL = fbUser.photoURL?.trim().slice(0, MAX_PHOTO_URL_LENGTH);

  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const existing = await getDoc(userRef);
    if (!existing.exists()) {
      const payload: Record<string, unknown> = {
        uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(userRef, payload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoURL) updatePayload.photoURL = photoURL;
      await updateDoc(userRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const email = fbUser.email?.trim().toLowerCase().slice(0, MAX_EMAIL_LENGTH);
  if (email && email.length >= 3) {
    const privatePath = `users/${uid}/private/info`;
    const privateRef = doc(db, 'users', uid, 'private', 'info');
    try {
      const existingPrivate = await getDoc(privateRef);
      if (!existingPrivate.exists()) {
        await setDoc(privateRef, {
          uid,
          email,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privateRef, {
          email,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }
}

export function subscribeFirebaseWorkspace(
  uid: string,
  onData: (workspace: FirebaseWorkspaceData | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'u');
  const wsPath = `users/${safeUid}/workspaces/default`;
  const wsRef = doc(db, 'users', safeUid, 'workspaces', 'default');

  return onSnapshot(
    wsRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        activeSymbol: typeof d.activeSymbol === 'string' ? sanitizeSymbol(d.activeSymbol) : 'BTCUSDT',
        activeInterval:
          typeof d.activeInterval === 'string' ? sanitizeInterval(d.activeInterval) : '15',
        layoutType: typeof d.layoutType === 'string' ? sanitizeLayout(d.layoutType) : '1x1',
        watchlistSymbols: Array.isArray(d.watchlistSymbols)
          ? sanitizeSymbolList(d.watchlistSymbols.filter((x): x is string => typeof x === 'string'))
          : [],
        redFlagSymbols: Array.isArray(d.redFlagSymbols)
          ? sanitizeSymbolList(d.redFlagSymbols.filter((x): x is string => typeof x === 'string'))
          : [],
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, wsPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveFirebaseWorkspace(
  uid: string,
  workspace: FirebaseWorkspaceData
): Promise<void> {
  const safeUid = sanitizeId(uid, 'u');
  const wsPath = `users/${safeUid}/workspaces/default`;
  const wsRef = doc(db, 'users', safeUid, 'workspaces', 'default');

  const sanitized = {
    activeSymbol: sanitizeSymbol(workspace.activeSymbol),
    activeInterval: sanitizeInterval(workspace.activeInterval),
    layoutType: sanitizeLayout(workspace.layoutType),
    watchlistSymbols: sanitizeSymbolList(workspace.watchlistSymbols),
    redFlagSymbols: sanitizeSymbolList(workspace.redFlagSymbols),
  };

  try {
    const existing = await getDoc(wsRef);
    if (!existing.exists()) {
      await setDoc(wsRef, {
        uid: safeUid,
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(wsRef, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }
}

export function subscribeFirebaseNotes(
  uid: string,
  onData: (notes: AnalysisNoteRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'u');
  const notesPath = `users/${safeUid}/notes`;
  const q = query(collection(db, 'users', safeUid, 'notes'), where('uid', '==', safeUid));

  return onSnapshot(
    q,
    (snap) => {
      const list: AnalysisNoteRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            symbol: typeof d.symbol === 'string' ? sanitizeSymbol(d.symbol) : 'BTCUSDT',
            timeframe: typeof d.timeframe === 'string' ? sanitizeInterval(d.timeframe) : '15',
            title: typeof d.title === 'string' ? d.title : 'Note',
            content: typeof d.body === 'string' ? d.body : '',
            snapshotDataUrl: null,
            createdAt: timestampToIso(d.createdAt),
            updatedAt: timestampToIso(d.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, notesPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveFirebaseNote(
  uid: string,
  note: {
    id?: string;
    symbol: string;
    timeframe: string;
    title: string;
    content: string;
  }
): Promise<string> {
  const safeUid = sanitizeId(uid, 'u');
  const noteId = sanitizeId(
    note.id || `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'note'
  );
  const notePath = `users/${safeUid}/notes/${noteId}`;
  const noteRef = doc(db, 'users', safeUid, 'notes', noteId);

  const title = (note.title.trim() || 'Chart Note').slice(0, MAX_NOTE_TITLE_LENGTH);
  const body = (note.content.trim() || '-').slice(0, MAX_NOTE_BODY_LENGTH);
  const symbol = sanitizeSymbol(note.symbol);
  const timeframe = sanitizeInterval(note.timeframe);

  try {
    const existing = await getDoc(noteRef);
    if (!existing.exists()) {
      await setDoc(noteRef, {
        uid: safeUid,
        symbol,
        timeframe,
        title,
        body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(noteRef, {
        symbol,
        timeframe,
        title,
        body,
        updatedAt: serverTimestamp(),
      });
    }
    return noteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, notePath);
  }
}

export async function deleteFirebaseNote(uid: string, noteId: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'u');
  const safeNoteId = sanitizeId(noteId, 'note');
  const notePath = `users/${safeUid}/notes/${safeNoteId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'notes', safeNoteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, notePath);
  }
}

export function subscribeFirebaseAlerts(
  uid: string,
  onData: (alerts: AlertRuleRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const safeUid = sanitizeId(uid, 'u');
  const alertsPath = `users/${safeUid}/alerts`;
  const q = query(collection(db, 'users', safeUid, 'alerts'), where('uid', '==', safeUid));

  return onSnapshot(
    q,
    (snap) => {
      const list: AlertRuleRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const conditionType = VALID_CONDITIONS.has(d.conditionType as AlertConditionType)
            ? (d.conditionType as AlertConditionType)
            : 'price_above';
          return {
            id: docSnap.id,
            userId: safeUid,
            symbol: typeof d.symbol === 'string' ? sanitizeSymbol(d.symbol) : 'BTCUSDT',
            timeframe: typeof d.interval === 'string' ? sanitizeInterval(d.interval) : '15',
            conditionType,
            thresholdValue: typeof d.targetPrice === 'number' ? d.targetPrice : 0,
            channelsJson: JSON.stringify(['in_app']),
            active: typeof d.active === 'boolean' ? d.active : true,
            triggeredCount: 0,
            lastTriggeredAt: null,
            createdAt: timestampToIso(d.createdAt),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, alertsPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createFirebaseAlert(
  uid: string,
  alert: {
    id?: string;
    symbol: string;
    timeframe: BybitInterval;
    conditionType: AlertConditionType;
    thresholdValue: number;
    message?: string;
  }
): Promise<string> {
  const safeUid = sanitizeId(uid, 'u');
  const alertId = sanitizeId(
    alert.id || `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'alert'
  );
  const alertPath = `users/${safeUid}/alerts/${alertId}`;
  const alertRef = doc(db, 'users', safeUid, 'alerts', alertId);

  const conditionType = VALID_CONDITIONS.has(alert.conditionType)
    ? alert.conditionType
    : 'price_above';
  const symbol = sanitizeSymbol(alert.symbol);
  const interval = sanitizeInterval(alert.timeframe);
  const defaultMsg = `${symbol} ${interval} ${conditionType}`;

  const payload: Record<string, unknown> = {
    uid: safeUid,
    symbol,
    interval,
    conditionType,
    message: (alert.message?.trim() || defaultMsg).slice(0, MAX_ALERT_MESSAGE_LENGTH),
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof alert.thresholdValue === 'number' && Number.isFinite(alert.thresholdValue)) {
    payload.targetPrice = alert.thresholdValue;
  }

  try {
    await setDoc(alertRef, payload);
    return alertId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, alertPath);
  }
}

export async function toggleFirebaseAlert(
  uid: string,
  alertId: string,
  active: boolean
): Promise<void> {
  const safeUid = sanitizeId(uid, 'u');
  const safeAlertId = sanitizeId(alertId, 'alert');
  const alertPath = `users/${safeUid}/alerts/${safeAlertId}`;
  try {
    await updateDoc(doc(db, 'users', safeUid, 'alerts', safeAlertId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, alertPath);
  }
}

export async function deleteFirebaseAlert(uid: string, alertId: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'u');
  const safeAlertId = sanitizeId(alertId, 'alert');
  const alertPath = `users/${safeUid}/alerts/${safeAlertId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'alerts', safeAlertId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, alertPath);
  }
}
