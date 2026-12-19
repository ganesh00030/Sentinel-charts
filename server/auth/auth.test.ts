import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  hashPassword,
  isLegacyPasswordHash,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from './authService.ts';

test('hashPassword produces unique salted scrypt hashes and verifies accurately', async () => {
  const hashA = await hashPassword('PerpTrader#2026');
  const hashB = await hashPassword('PerpTrader#2026');

  assert.ok(hashA.startsWith('scrypt$'));
  assert.notEqual(hashA, hashB);
  assert.equal(await verifyPassword('PerpTrader#2026', hashA), true);
  assert.equal(await verifyPassword('WrongPassword!', hashA), false);
  assert.equal(await verifyPassword('PerpTrader#2026', 'invalid-format'), false);
  assert.equal(await verifyPassword('x'.repeat(129), hashA), false);
});

test('verifyPassword supports legacy scrypt:salt:hash format for transparent upgrade', async () => {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync('LegacyPass#1', salt, 64).toString('hex');
  const legacyHash = `scrypt:${salt}:${derived}`;

  assert.equal(isLegacyPasswordHash(legacyHash), true);
  assert.equal(await verifyPassword('LegacyPass#1', legacyHash), true);
  assert.equal(await verifyPassword('WrongPass', legacyHash), false);
});

test('signAccessToken and verifyAccessToken round-trip claims and reject tampered tokens', () => {
  const token = signAccessToken({ id: 'user-123', email: 'desk@perpview.io', tokenVersion: 2 });
  const claims = verifyAccessToken(token);

  assert.deepEqual(claims, { sub: 'user-123', email: 'desk@perpview.io', tv: 2, scope: 'full' });
  assert.equal(verifyAccessToken(`${token}tampered`), null);

  const pollToken = signAccessToken(
    { id: 'user-123', email: 'desk@perpview.io', tokenVersion: 2 },
    'poll'
  );
  assert.equal(verifyAccessToken(pollToken)?.scope, 'poll');
});
