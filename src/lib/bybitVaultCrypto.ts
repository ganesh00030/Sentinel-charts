import type { BybitAccountEnvironment } from '../../shared/types';

export interface BybitVaultCredentials {
  apiKey: string;
  apiSecret: string;
  environment: BybitAccountEnvironment;
  testnet: boolean;
}

export interface EncryptedBybitVaultPayload {
  version: 1;
  environment: BybitAccountEnvironment;
  testnet: boolean;
  apiKeyMask: string;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAtMs: number;
}

const VAULT_CONTEXT = 'sentinel-bybit-cloud-vault-v1';
const PBKDF2_ITERATIONS = 120_000;

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getSubtleCrypto(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  return cryptoObj.subtle;
}

function sanitizeVaultCredential(raw: string): string {
  return raw.replace(/\s+/g, '');
}

export function maskVaultApiKey(apiKey: string): string {
  const clean = sanitizeVaultCredential(apiKey);
  if (clean.length <= 6) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function normalizeVaultEnvironment(
  environment?: unknown,
  testnet?: boolean
): BybitAccountEnvironment {
  if (environment === 'mainnet' || environment === 'demo' || environment === 'testnet') {
    return environment;
  }
  return testnet ? 'testnet' : 'mainnet';
}

async function deriveVaultAesKey(
  uid: string,
  salt: Uint8Array,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    enc.encode(`${uid}:${VAULT_CONTEXT}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

/**
 * Encrypts Bybit API credentials using AES-256-GCM bound to the authenticated Firebase UID
 * so plaintext API keys/secrets are never written to Firestore.
 */
export async function encryptBybitVaultCredentials(
  uid: string,
  creds: BybitVaultCredentials
): Promise<EncryptedBybitVaultPayload> {
  const cleanUid = uid.trim();
  const apiKey = sanitizeVaultCredential(creds.apiKey);
  const apiSecret = sanitizeVaultCredential(creds.apiSecret);
  if (!cleanUid || apiKey.length < 8 || apiSecret.length < 12) {
    throw new Error('Invalid credentials or user ID for Bybit cloud vault encryption.');
  }
  const environment = normalizeVaultEnvironment(creds.environment, creds.testnet);
  const testnet = environment === 'testnet';

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const aesKey = await deriveVaultAesKey(cleanUid, salt, 'encrypt');
  const enc = new TextEncoder();
  const aad = enc.encode(`${VAULT_CONTEXT}:${cleanUid}`);
  const plaintext = enc.encode(
    JSON.stringify({
      apiKey,
      apiSecret,
      environment,
      testnet,
    })
  );

  const cipherBuf = await getSubtleCrypto().encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
      additionalData: aad as unknown as BufferSource,
    },
    aesKey,
    plaintext
  );

  return {
    version: 1,
    environment,
    testnet,
    apiKeyMask: maskVaultApiKey(apiKey),
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAtMs: Date.now(),
  };
}

/**
 * Decrypts a Firebase Bybit vault envelope strictly for the matching owner UID.
 * Returns null if the payload is malformed, tampered with, or belongs to a different UID.
 */
export async function decryptBybitVaultCredentials(
  uid: string,
  payload: Partial<EncryptedBybitVaultPayload> | null | undefined
): Promise<BybitVaultCredentials | null> {
  const cleanUid = uid.trim();
  if (
    !cleanUid ||
    !payload ||
    payload.version !== 1 ||
    typeof payload.saltB64 !== 'string' ||
    typeof payload.ivB64 !== 'string' ||
    typeof payload.ciphertextB64 !== 'string'
  ) {
    return null;
  }

  try {
    const salt = base64ToBytes(payload.saltB64);
    const iv = base64ToBytes(payload.ivB64);
    const ciphertext = base64ToBytes(payload.ciphertextB64);
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 17) {
      return null;
    }

    const aesKey = await deriveVaultAesKey(cleanUid, salt, 'decrypt');
    const enc = new TextEncoder();
    const aad = enc.encode(`${VAULT_CONTEXT}:${cleanUid}`);
    const plainBuf = await getSubtleCrypto().decrypt(
      {
        name: 'AES-GCM',
        iv: iv as unknown as BufferSource,
        additionalData: aad as unknown as BufferSource,
      },
      aesKey,
      ciphertext as unknown as BufferSource
    );

    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Record<string, unknown>;
    const apiKey = typeof parsed.apiKey === 'string' ? sanitizeVaultCredential(parsed.apiKey) : '';
    const apiSecret =
      typeof parsed.apiSecret === 'string' ? sanitizeVaultCredential(parsed.apiSecret) : '';
    if (
      apiKey.length < 8 ||
      apiKey.length > 128 ||
      apiSecret.length < 12 ||
      apiSecret.length > 256
    ) {
      return null;
    }

    const environment = normalizeVaultEnvironment(
      parsed.environment ?? payload.environment,
      Boolean(parsed.testnet ?? payload.testnet)
    );
    return {
      apiKey,
      apiSecret,
      environment,
      testnet: environment === 'testnet',
    };
  } catch {
    return null;
  }
}
