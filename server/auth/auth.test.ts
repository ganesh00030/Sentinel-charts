import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, signAccessToken, verifyAccessToken, verifyPassword } from './authService.ts';

test('hashPassword produces unique salted scrypt hashes and verifies accurately', () => {
  const hashA = hashPassword('PerpTrader#2026');
  const hashB = hashPassword('PerpTrader#2026');

  assert.notEqual(hashA, hashB);
  assert.equal(verifyPassword('PerpTrader#2026', hashA), true);
  assert.equal(verifyPassword('WrongPassword!', hashA), false);
  assert.equal(verifyPassword('PerpTrader#2026', 'invalid-format'), false);
});

test('signAccessToken and verifyAccessToken round-trip claims and reject tampered tokens', () => {
  const token = signAccessToken({ id: 'user-123', email: 'desk@perpview.io' });
  const claims = verifyAccessToken(token);

  assert.deepEqual(claims, { sub: 'user-123', email: 'desk@perpview.io' });
  assert.equal(verifyAccessToken(`${token}tampered`), null);
});
