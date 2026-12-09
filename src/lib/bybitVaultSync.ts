import {
  normalizeBybitAccountSlot,
  type BybitAccountSlot,
  type BybitTradeStatus,
} from '../../shared/types';
import { saveTradeCredentials } from './api';
import type { BybitVaultCredentials } from './bybitVaultCrypto';
import {
  deleteFirebaseBybitVault,
  loadFirebaseBybitVault,
  saveFirebaseBybitVault,
} from './firebaseSync';

const inFlightRestoreByKey = new Map<string, Promise<BybitTradeStatus | null>>();

/**
 * Restores encrypted Bybit API credentials from the signed-in user's owner-only Firestore
 * vault (`/users/{uid}/private/bybit_vault` or `bybit_vault_2`) into the current backend
 * container so deploys or container restarts never drop Bybit API keys.
 *
 * Concurrent callers for the same UID + account slot share a single in-flight restore promise.
 */
export async function restoreBybitCredentialsFromFirebaseVault(
  uid: string | null | undefined,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<BybitTradeStatus | null> {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return null;
  const slot = normalizeBybitAccountSlot(accountSlot);
  const key = `${cleanUid}:${slot}`;

  const existing = inFlightRestoreByKey.get(key);
  if (existing) {
    return existing;
  }

  const job = (async (): Promise<BybitTradeStatus | null> => {
    try {
      const creds = await loadFirebaseBybitVault(cleanUid, slot);
      if (!creds) return null;
      const status = await saveTradeCredentials({
        apiKey: creds.apiKey,
        apiSecret: creds.apiSecret,
        environment: creds.environment,
        testnet: creds.testnet,
        verify: false,
        accountSlot: slot,
      });
      return status.connected ? status : null;
    } catch {
      return null;
    } finally {
      inFlightRestoreByKey.delete(key);
    }
  })();

  inFlightRestoreByKey.set(key, job);
  return job;
}

export async function persistBybitCredentialsToFirebaseVault(
  uid: string | null | undefined,
  creds: BybitVaultCredentials,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<boolean> {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return false;
  const slot = normalizeBybitAccountSlot(accountSlot);
  try {
    const saved = await saveFirebaseBybitVault(cleanUid, creds, slot);
    return Boolean(saved);
  } catch {
    return false;
  }
}

export async function clearBybitCredentialsFromFirebaseVault(
  uid: string | null | undefined,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<void> {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return;
  const slot = normalizeBybitAccountSlot(accountSlot);
  try {
    await deleteFirebaseBybitVault(cleanUid, slot);
  } catch {
    // Non-fatal if vault doc does not exist or offline
  }
}

