import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from './database.ts';
import { DEFAULT_WATCHLIST_SYMBOLS } from '../../shared/types.ts';

test('AppDatabase initializes default watchlist and enforces per-user isolation', () => {
  const db = new AppDatabase(':memory:');
  try {
    const alice = db.createUser('alice@example.com', 'Alice Desk', 'scrypt:salt:hash');
    const bob = db.createUser('bob@example.com', 'Bob Desk', 'scrypt:salt:hash');

    assert.deepEqual(db.getWatchlist(alice.id).symbols, [...DEFAULT_WATCHLIST_SYMBOLS]);

    db.saveWatchlist(alice.id, ['BTCUSDT', 'SUIUSDT', 'BTCUSDT']);
    assert.deepEqual(db.getWatchlist(alice.id).symbols, ['BTCUSDT', 'SUIUSDT']);
    assert.deepEqual(db.getWatchlist(bob.id).symbols, [...DEFAULT_WATCHLIST_SYMBOLS]);

    const layout = db.upsertLayout(alice.id, {
      name: 'London Open 2x2',
      layoutType: '2x2',
      configJson: JSON.stringify({ panes: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'] }),
    });

    assert.equal(db.listLayouts(alice.id).length, 1);
    assert.equal(db.listLayouts(bob.id).length, 0);

    assert.throws(
      () =>
        db.upsertLayout(bob.id, {
          id: layout.id,
          name: 'Hijack Attempt',
          layoutType: '1x1',
          configJson: '{}',
        }),
      /FORBIDDEN_RESOURCE/
    );
  } finally {
    db.close();
  }
});
