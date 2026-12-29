import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveSignalSnapshot, settleOpenRecords, getTrackStats } from '../src/trackRecord.js';

function fakeStorage(t, trackRecords = []) {
  const store = { trackRecords };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(store), set: async v => { Object.assign(store, structuredClone(v)); } } } };
  t.after(() => { delete globalThis.chrome; });
  t.mock.method(console, 'log', () => {});
}

const LONG = { entry: 'AVAILABLE', direction: 'LONG_DOMINANT', dominant: 'long', entryPrice: 100, stopLoss: 98, tp1: 104 };
const SHORT = { entry: 'AVAILABLE', direction: 'SHORT_DOMINANT', dominant: 'short', entryPrice: 100, stopLoss: 102, tp1: 96 };

test('롱은 익절가까지 올라야 적중이다', async (t) => {
  for (const [price, want] of [[100, null], [103, null], [104, 'WIN'], [98, 'LOSS']]) {
    fakeStorage(t);
    await saveSignalSnapshot(LONG, 'ETHUSDT', 100);
    await settleOpenRecords('ETHUSDT', price);
    const [record] = (await getTrackStats()).recent;
    assert.deepEqual([record.direction, record.result], ['LONG', want], `가격 ${price}`);
  }
});

test('숏은 익절가까지 내려야 적중이다', async (t) => {
  for (const [price, want] of [[100, null], [96, 'WIN'], [102, 'LOSS']]) {
    fakeStorage(t);
    await saveSignalSnapshot(SHORT, 'ETHUSDT', 100);
    await settleOpenRecords('ETHUSDT', price);
    const [record] = (await getTrackStats()).recent;
    assert.deepEqual([record.direction, record.result], ['SHORT', want], `가격 ${price}`);
  }
});

test('방향을 잘못 저장하던 예전 기록은 적중률에 넣지 않는다', async (t) => {
  fakeStorage(t, [
    { symbol: 'ETHUSDT', direction: 'LONG_DOMINANT', result: 'WIN', createdAt: 1, settledAt: 2 },
    { symbol: 'ETHUSDT', direction: 'LONG', result: 'LOSS', createdAt: 3, settledAt: 4 },
  ]);
  const stats = await getTrackStats();
  assert.deepEqual([stats.total, stats.winRate], [1, 0]);
});
