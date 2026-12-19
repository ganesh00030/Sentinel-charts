import type { User as FirebaseUser } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  deleteField,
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
import {
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  normalizeBybitAccountSlot,
  normalizeTrendlineGeometry,
  sanitizeBybitAccountName,
  type AlertConditionType,
  type AlertRuleRecord,
  type AlertTriggerFrequency,
  type AnalysisNoteRecord,
  type BybitAccountSlot,
  type BybitInterval,
  type MultiChartLayoutType,
  type TrendlineAlertGeometry,
} from '../../shared/types';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  decryptBybitVaultCredentials,
  encryptBybitVaultCredentials,
  type BybitVaultCredentials,
  type EncryptedBybitVaultPayload,
} from './bybitVaultCrypto';
import {
  MAX_UI_STATE_JSON_LENGTH,
  buildBoundedDrawingsJson,
  buildBoundedDrawingsPayload,
  buildBoundedUiStateJson,
  buildCanonicalDrawingsSig,
  buildCanonicalDrawingsSyncSig,
  buildCanonicalWorkspaceSig,
  normalizeDesktopTabsForSync,
  normalizeHiddenIndicatorKeys,
  normalizeScopedChartViewportState,
  normalizeWorkspacePanesForSync,
  parseFirebaseUiStateJson,
  reconcileCrossDeviceDrawingsMaps,
  resolveScopedWorkspaceChartUpdate,
  sanitizeId,
  sanitizeInterval,
  sanitizeLayout,
  sanitizeSymbol,
  sanitizeSymbolList,
  type ScopedChartViewportState,
  type SyncDrawingEntryLike,
  type WorkspaceDeviceKind,
} from './firebaseSyncHelpers';
import {
  sanitizeStoredFirebaseUsername,
  validateFirebaseUsername,
} from './firebaseUsername';

export {
  buildBoundedDrawingsJson,
  buildBoundedDrawingsPayload,
  buildBoundedUiStateJson,
  buildCanonicalDrawingsSig,
  buildCanonicalDrawingsSyncSig,
  buildCanonicalWorkspaceSig,
  normalizeDesktopTabsForSync,
  normalizeHiddenIndicatorKeys,
  normalizeScopedChartViewportState,
  normalizeWorkspacePanesForSync,
  parseFirebaseUiStateJson,
  reconcileCrossDeviceDrawingsMaps,
  resolveScopedWorkspaceChartUpdate,
  type ScopedChartViewportState,
  type SyncDrawingEntryLike,
  type WorkspaceDeviceKind,
};

// Blueprint-synchronized validation constants (matching firebase-blueprint.json & firestore.rules)
const VALID_CONDITIONS = new Set<AlertConditionType>([
  'price_above',
  'price_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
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

const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_PHOTO_URL_LENGTH = 512;
const MAX_EMAIL_LENGTH = 160;
const MAX_NOTE_TITLE_LENGTH = 120;
const MAX_NOTE_BODY_LENGTH = 4000;
const MAX_ALERT_MESSAGE_LENGTH = 240;

export interface FirebaseWorkspaceData {
  activeSymbol: string;
  activeInterval: BybitInterval;
  layoutType: MultiChartLayoutType;
  watchlistSymbols: string[];
  redFlagSymbols: string[];
  /** Serialized rich UI state (panes, indicators, chartSettings, watchlists, presets, paperAccount, smcRules) */
  uiStateJson?: string;
  /** Origin tab/device ID to suppress echo loops while syncing live across Desktop & Mobile */
  sourceClientId?: string;
  updatedAtMs?: number;
}

export interface FirebaseDrawingsSnapshot {
  drawingsBySymbolJson: string;
  sourceClientId?: string;
  updatedAtMs?: number;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export interface FirebaseUserProfileData {
  uid: string;
  displayName: string;
  username: string | null;
}

/**
 * Ensures /users/{uid} (non-PII profile) exists first (Master Gate),
 * then synchronizes isolated PII at /users/{uid}/private/info.
 */
export async function ensureFirebaseUserDocs(fbUser: FirebaseUser): Promise<void> {
  if (!db) return;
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
      const existingData = existing.data() ?? {};
      const updatePayload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (typeof existingData.displayName !== 'string' || !existingData.displayName.trim()) {
        updatePayload.displayName = displayName;
      }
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

export function subscribeFirebaseUserProfile(
  uid: string,
  onProfile: (profile: FirebaseUserProfileData | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db) return () => {};
  const safeUid = sanitizeId(uid, 'u');
  const userPath = `users/${safeUid}`;
  const userRef = doc(db, 'users', safeUid);

  return onSnapshot(
    userRef,
    (snap) => {
      if (!snap.exists()) {
        onProfile(null);
        return;
      }
      const data = snap.data() ?? {};
      onProfile({
        uid: safeUid,
        displayName:
          typeof data.displayName === 'string' && data.displayName.trim()
            ? data.displayName.trim()
            : 'Trader',
        username: sanitizeStoredFirebaseUsername(data.username),
      });
    },
    (err) => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.GET, userPath);
    }
  );
}

export async function saveFirebaseUsername(
  uid: string,
  rawUsername: string | null
): Promise<string | null> {
  if (!db) {
    throw new Error('Firebase Firestore is not configured in this build.');
  }
  const safeUid = sanitizeId(uid, 'u');
  const userPath = `users/${safeUid}`;
  const userRef = doc(db, 'users', safeUid);

  if (rawUsername === null || !rawUsername.trim()) {
    try {
      await setDoc(
        userRef,
        {
          uid: safeUid,
          username: deleteField(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      return null;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
  }

  const check = validateFirebaseUsername(rawUsername);
  if (!check.ok) {
    throw new Error(check.error);
  }

  try {
    await setDoc(
      userRef,
      {
        uid: safeUid,
        username: check.username,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return check.username;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export function subscribeFirebaseWorkspace(
  uid: string,
  onData: (workspace: FirebaseWorkspaceData | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db) return () => {};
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
        uiStateJson: typeof d.uiStateJson === 'string' ? d.uiStateJson : undefined,
        sourceClientId: typeof d.sourceClientId === 'string' ? d.sourceClientId : undefined,
        updatedAtMs: typeof d.updatedAtMs === 'number' && Number.isFinite(d.updatedAtMs) ? d.updatedAtMs : undefined,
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
  if (!db) return;
  const safeUid = sanitizeId(uid, 'u');
  const wsPath = `users/${safeUid}/workspaces/default`;
  const wsRef = doc(db, 'users', safeUid, 'workspaces', 'default');

  const payload: Record<string, unknown> = {
    uid: safeUid,
    activeSymbol: sanitizeSymbol(workspace.activeSymbol),
    activeInterval: sanitizeInterval(workspace.activeInterval),
    layoutType: sanitizeLayout(workspace.layoutType),
    watchlistSymbols: sanitizeSymbolList(workspace.watchlistSymbols),
    redFlagSymbols: sanitizeSymbolList(workspace.redFlagSymbols),
    updatedAtMs:
      typeof workspace.updatedAtMs === 'number' && Number.isFinite(workspace.updatedAtMs)
        ? workspace.updatedAtMs
        : Date.now(),
    updatedAt: serverTimestamp(),
  };

  if (typeof workspace.sourceClientId === 'string' && workspace.sourceClientId.trim()) {
    payload.sourceClientId = workspace.sourceClientId.trim().slice(0, 80);
  }
  if (typeof workspace.uiStateJson === 'string' && workspace.uiStateJson.length > 0) {
    const boundedUiState = buildBoundedUiStateJson(workspace.uiStateJson, MAX_UI_STATE_JSON_LENGTH);
    if (boundedUiState) {
      payload.uiStateJson = boundedUiState;
    }
  }

  try {
    await setDoc(wsRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }
}

export function subscribeFirebaseDrawings(
  uid: string,
  onData: (snapshot: FirebaseDrawingsSnapshot | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db) return () => {};
  const safeUid = sanitizeId(uid, 'u');
  const drawPath = `users/${safeUid}/workspaces/drawings`;
  const drawRef = doc(db, 'users', safeUid, 'workspaces', 'drawings');

  return onSnapshot(
    drawRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        drawingsBySymbolJson:
          typeof d.drawingsBySymbolJson === 'string' ? d.drawingsBySymbolJson : '{}',
        sourceClientId: typeof d.sourceClientId === 'string' ? d.sourceClientId : undefined,
        updatedAtMs: typeof d.updatedAtMs === 'number' && Number.isFinite(d.updatedAtMs) ? d.updatedAtMs : undefined,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, drawPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveFirebaseDrawings(
  uid: string,
  drawingsBySymbol: Record<string, unknown>,
  sourceClientId?: string,
  updatedAtMs?: number
): Promise<{ includedSymbols: string[]; updatedAtMs: number; json: string }> {
  const safeTs =
    typeof updatedAtMs === 'number' && Number.isFinite(updatedAtMs) && updatedAtMs > 0
      ? Math.round(updatedAtMs)
      : Date.now();
  const bounded = buildBoundedDrawingsPayload(drawingsBySymbol);
  if (!db) {
    return { includedSymbols: [], updatedAtMs: safeTs, json: bounded.json };
  }
  const safeUid = sanitizeId(uid, 'u');
  const drawPath = `users/${safeUid}/workspaces/drawings`;
  const drawRef = doc(db, 'users', safeUid, 'workspaces', 'drawings');

  const payload: Record<string, unknown> = {
    uid: safeUid,
    drawingsBySymbolJson: bounded.json,
    updatedAtMs: safeTs,
    updatedAt: serverTimestamp(),
  };
  if (sourceClientId && sourceClientId.trim()) {
    payload.sourceClientId = sourceClientId.trim().slice(0, 80);
  }

  try {
    await setDoc(drawRef, payload, { merge: true });
    return { includedSymbols: bounded.includedSymbols, updatedAtMs: safeTs, json: bounded.json };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, drawPath);
  }
}

export function subscribeFirebaseNotes(
  uid: string,
  onData: (notes: AnalysisNoteRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db) return () => {};
  const safeUid = sanitizeId(uid, 'u');
  const notesPath = `users/${safeUid}/notes`;
  const q = query(collection(db, 'users', safeUid, 'notes'), where('uid', '==', safeUid));

  return onSnapshot(
    q,
    (snap) => {
      const list: AnalysisNoteRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const rawSnap =
            typeof d.snapshotDataUrl === 'string' && d.snapshotDataUrl.startsWith('data:image/')
              ? d.snapshotDataUrl
              : null;
          return {
            id: docSnap.id,
            symbol: typeof d.symbol === 'string' ? sanitizeSymbol(d.symbol) : 'BTCUSDT',
            timeframe: typeof d.timeframe === 'string' ? sanitizeInterval(d.timeframe) : '15',
            title: typeof d.title === 'string' ? d.title : 'Note',
            content: typeof d.body === 'string' ? d.body : '',
            snapshotDataUrl: rawSnap,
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

const MAX_FIREBASE_NOTE_SNAPSHOT_CHARS = 480_000;

export async function saveFirebaseNote(
  uid: string,
  note: {
    id?: string;
    symbol: string;
    timeframe: string;
    title: string;
    content: string;
    snapshotDataUrl?: string | null;
  }
): Promise<string> {
  const safeUid = sanitizeId(uid, 'u');
  const noteId = sanitizeId(
    note.id || `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'note'
  );
  if (!db) return noteId;
  const notePath = `users/${safeUid}/notes/${noteId}`;
  const noteRef = doc(db, 'users', safeUid, 'notes', noteId);

  const title = (note.title.trim() || 'Chart Note').slice(0, MAX_NOTE_TITLE_LENGTH);
  const body = (note.content.trim() || '-').slice(0, MAX_NOTE_BODY_LENGTH);
  const symbol = sanitizeSymbol(note.symbol);
  const timeframe = sanitizeInterval(note.timeframe);
  const snapshotDataUrl =
    typeof note.snapshotDataUrl === 'string' &&
    note.snapshotDataUrl.startsWith('data:image/') &&
    note.snapshotDataUrl.length <= MAX_FIREBASE_NOTE_SNAPSHOT_CHARS
      ? note.snapshotDataUrl
      : null;

  try {
    const existing = await getDoc(noteRef);
    if (!existing.exists()) {
      await setDoc(noteRef, {
        uid: safeUid,
        symbol,
        timeframe,
        title,
        body,
        snapshotDataUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(noteRef, {
        symbol,
        timeframe,
        title,
        body,
        snapshotDataUrl,
        updatedAt: serverTimestamp(),
      });
    }
    return noteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, notePath);
  }
}

export async function deleteFirebaseNote(uid: string, noteId: string): Promise<void> {
  if (!db) return;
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
  if (!db) return () => {};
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
          const rawChannels = Array.isArray(d.channels)
            ? d.channels.filter(
                (c): c is string => c === 'in_app' || c === 'telegram' || c === 'fcm'
              )
            : [];
          const effectiveChannels =
            rawChannels.length > 0 ? rawChannels : ['in_app', 'telegram', 'fcm'];
          const upperPrice =
            typeof d.targetPriceUpper === 'number' &&
            Number.isFinite(d.targetPriceUpper) &&
            d.targetPriceUpper > 0
              ? d.targetPriceUpper
              : null;
          const trendline = normalizeTrendlineGeometry(d.trendline);
          return {
            id: docSnap.id,
            userId: safeUid,
            symbol: typeof d.symbol === 'string' ? sanitizeSymbol(d.symbol) : 'BTCUSDT',
            timeframe: typeof d.interval === 'string' ? sanitizeInterval(d.interval) : '15',
            conditionType,
            thresholdValue: typeof d.targetPrice === 'number' ? d.targetPrice : 0,
            thresholdUpper: upperPrice,
            trendline,
            channelsJson: JSON.stringify(effectiveChannels),
            frequency: (d.frequency === 'once' ? 'once' : 'every_time') as AlertTriggerFrequency,
            note: typeof d.note === 'string' && d.note.trim() ? d.note.trim() : null,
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
    thresholdUpper?: number | null;
    trendline?: TrendlineAlertGeometry | null;
    channels?: string[];
    message?: string;
    note?: string;
    frequency?: AlertTriggerFrequency;
  }
): Promise<string> {
  const safeUid = sanitizeId(uid, 'u');
  const alertId = sanitizeId(
    alert.id || `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'alert'
  );
  if (!db) return alertId;
  const alertPath = `users/${safeUid}/alerts/${alertId}`;
  const alertRef = doc(db, 'users', safeUid, 'alerts', alertId);

  const conditionType = VALID_CONDITIONS.has(alert.conditionType)
    ? alert.conditionType
    : 'price_above';
  const symbol = sanitizeSymbol(alert.symbol);
  const interval = sanitizeInterval(alert.timeframe);
  const defaultMsg = `${symbol} ${interval} ${conditionType}`;
  const frequency: AlertTriggerFrequency = alert.frequency === 'once' ? 'once' : 'every_time';
  const cleanNote =
    typeof alert.note === 'string' ? alert.note.trim().slice(0, MAX_ALERT_MESSAGE_LENGTH) : '';
  const cleanChannels = Array.isArray(alert.channels)
    ? Array.from(
        new Set(
          alert.channels.filter((c) => c === 'in_app' || c === 'telegram' || c === 'fcm')
        )
      )
    : [];
  const effectiveChannels =
    cleanChannels.length > 0 ? cleanChannels : ['in_app', 'telegram', 'fcm'];

  const payload: Record<string, unknown> = {
    uid: safeUid,
    symbol,
    interval,
    conditionType,
    frequency,
    channels: effectiveChannels,
    message: (alert.message?.trim() || defaultMsg).slice(0, MAX_ALERT_MESSAGE_LENGTH),
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanNote) {
    payload.note = cleanNote;
  }
  if (typeof alert.thresholdValue === 'number' && Number.isFinite(alert.thresholdValue)) {
    payload.targetPrice = alert.thresholdValue;
  }
  if (
    typeof alert.thresholdUpper === 'number' &&
    Number.isFinite(alert.thresholdUpper) &&
    alert.thresholdUpper > 0
  ) {
    payload.targetPriceUpper = alert.thresholdUpper;
  }
  const normalizedTrendline = normalizeTrendlineGeometry(alert.trendline);
  if (normalizedTrendline) {
    payload.trendline = normalizedTrendline;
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
  if (!db) return;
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
  if (!db) return;
  const safeUid = sanitizeId(uid, 'u');
  const safeAlertId = sanitizeId(alertId, 'alert');
  const alertPath = `users/${safeUid}/alerts/${safeAlertId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'alerts', safeAlertId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, alertPath);
  }
}

function getBybitVaultDocId(accountSlot: BybitAccountSlot = 'bybit_1'): string {
  return normalizeBybitAccountSlot(accountSlot) === 'bybit_2' ? 'bybit_vault_2' : 'bybit_vault';
}

export async function saveFirebaseBybitVault(
  uid: string,
  creds: BybitVaultCredentials,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<EncryptedBybitVaultPayload | null> {
  if (!db) return null;
  const safeUid = sanitizeId(uid, 'u');
  const docId = getBybitVaultDocId(accountSlot);
  const vaultPath = `users/${safeUid}/private/${docId}`;
  const vaultRef = doc(db, 'users', safeUid, 'private', docId);
  const encrypted = await encryptBybitVaultCredentials(safeUid, creds);
  try {
    await setDoc(vaultRef, {
      uid: safeUid,
      accountSlot: normalizeBybitAccountSlot(accountSlot),
      version: encrypted.version,
      environment: encrypted.environment,
      testnet: encrypted.testnet,
      apiKeyMask: encrypted.apiKeyMask,
      saltB64: encrypted.saltB64,
      ivB64: encrypted.ivB64,
      ciphertextB64: encrypted.ciphertextB64,
      updatedAtMs: encrypted.updatedAtMs,
      updatedAt: serverTimestamp(),
    });
    return encrypted;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, vaultPath);
  }
}

export async function loadFirebaseBybitVault(
  uid: string,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<BybitVaultCredentials | null> {
  if (!db) return null;
  const safeUid = sanitizeId(uid, 'u');
  const docId = getBybitVaultDocId(accountSlot);
  const vaultPath = `users/${safeUid}/private/${docId}`;
  const vaultRef = doc(db, 'users', safeUid, 'private', docId);
  try {
    const snap = await getDoc(vaultRef);
    if (!snap.exists()) return null;
    const d = snap.data();
    if (typeof d.uid === 'string' && d.uid !== safeUid) return null;
    return await decryptBybitVaultCredentials(safeUid, {
      version: d.version === 1 ? 1 : undefined,
      environment:
        d.environment === 'mainnet' || d.environment === 'demo' || d.environment === 'testnet'
          ? d.environment
          : undefined,
      testnet: typeof d.testnet === 'boolean' ? d.testnet : undefined,
      apiKeyMask: typeof d.apiKeyMask === 'string' ? d.apiKeyMask : undefined,
      saltB64: typeof d.saltB64 === 'string' ? d.saltB64 : undefined,
      ivB64: typeof d.ivB64 === 'string' ? d.ivB64 : undefined,
      ciphertextB64: typeof d.ciphertextB64 === 'string' ? d.ciphertextB64 : undefined,
      updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : undefined,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, vaultPath);
  }
}

export async function deleteFirebaseBybitVault(
  uid: string,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<void> {
  if (!db) return;
  const safeUid = sanitizeId(uid, 'u');
  const docId = getBybitVaultDocId(accountSlot);
  const vaultPath = `users/${safeUid}/private/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'private', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, vaultPath);
  }
}

export async function saveFirebaseBybitAccountNames(
  uid: string,
  names: Record<BybitAccountSlot, string>
): Promise<void> {
  if (!db) return;
  const safeUid = sanitizeId(uid, 'u');
  const docPath = `users/${safeUid}/private/bybit_account_names`;
  const docRef = doc(db, 'users', safeUid, 'private', 'bybit_account_names');
  try {
    await setDoc(
      docRef,
      {
        uid: safeUid,
        bybit_1: sanitizeBybitAccountName(names.bybit_1, 'bybit_1'),
        bybit_2: sanitizeBybitAccountName(names.bybit_2, 'bybit_2'),
        updatedAtMs: Date.now(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadFirebaseBybitAccountNames(
  uid: string
): Promise<Record<BybitAccountSlot, string> | null> {
  if (!db) return null;
  const safeUid = sanitizeId(uid, 'u');
  const docPath = `users/${safeUid}/private/bybit_account_names`;
  const docRef = doc(db, 'users', safeUid, 'private', 'bybit_account_names');
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) return null;
    const d = snap.data();
    if (typeof d.uid === 'string' && d.uid !== safeUid) return null;
    return {
      bybit_1: sanitizeBybitAccountName(
        typeof d.bybit_1 === 'string' ? d.bybit_1 : DEFAULT_BYBIT_ACCOUNT_NAMES.bybit_1,
        'bybit_1'
      ),
      bybit_2: sanitizeBybitAccountName(
        typeof d.bybit_2 === 'string' ? d.bybit_2 : DEFAULT_BYBIT_ACCOUNT_NAMES.bybit_2,
        'bybit_2'
      ),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}


