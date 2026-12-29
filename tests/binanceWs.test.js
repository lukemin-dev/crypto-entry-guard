import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BinanceWsManager } from '../src/binanceWs.js';

/** 연결할 때마다 바로 끊기는 가짜 WebSocket */
function brokenNetwork(t) {
  const addresses = [];
  const before = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor(address) {
      addresses.push(address);
      queueMicrotask(() => this.onclose?.({ code: 1006, reason: '' }));
    }
    close() {}
  };
  t.after(() => { globalThis.WebSocket = before; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'log', () => {});
  return addresses;
}

async function waitForRetries(t) {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
    t.mock.timers.tick(15_000);
  }
}

test('처음 연결이 실패해도 열 번까지 다시 연결하고, 분석을 다시 누르면 새로 센다', async (t) => {
  const addresses = brokenNetwork(t);
  const ws = new BinanceWsManager();
  ws.subscribe('BTCUSDT');
  await waitForRetries(t);
  assert.equal(addresses.length, 11); // 처음 한 번 + 다시 열 번
  assert.equal(ws.status, 'disconnected');

  ws.subscribe('BTCUSDT');
  await waitForRetries(t);
  assert.equal(addresses.length, 22);
});

test('연결을 끊으면 다시 연결하지 않는다', async (t) => {
  const addresses = brokenNetwork(t);
  const ws = new BinanceWsManager();
  ws.subscribe('BTCUSDT');
  ws.unsubscribe();
  await waitForRetries(t);
  assert.equal(addresses.length, 1);
});

test('15분 캔들과 현재가를 /market 주소에서 받는다', (t) => {
  const addresses = brokenNetwork(t);
  new BinanceWsManager().subscribe('ethusdt');
  assert.equal(addresses[0], 'wss://fstream.binance.com/market/stream?streams=ethusdt@kline_15m/ethusdt@markPrice@1s');
});
