import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOutcome, closedCandles, computeStats, runBacktest } from '../src/backtestEngine.js';
import { stepCandles } from './sample.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} (기대값 ${expected})`);

const LONG = { dominant: 'long', entryPrice: 100, stopLoss: 98, tp1: 104 };
const SHORT = { dominant: 'short', entryPrice: 100, stopLoss: 102, tp1: 96 };
const bars = (...rows) => rows.map(([high, low, close]) => ({ high, low, close }));

test('신호를 계산할 때 아직 끝나지 않은 1시간 캔들은 쓰지 않는다', () => {
  const hours = stepCandles([1], { count: 4, minutes: 60 });
  const quarters = stepCandles([1], { count: 16, minutes: 15 });
  // 2시 45분 캔들이 끝나면 3시다. 이때 끝난 1시간 캔들은 0시, 1시, 2시 캔들이다.
  assert.deepEqual(closedCandles(hours, quarters[11].closeTime, 200), hours.slice(0, 3));
  // 3시 15분에는 3시 캔들이 아직 진행 중이다.
  assert.deepEqual(closedCandles(hours, quarters[12].closeTime, 200), hours.slice(0, 3));
  assert.deepEqual(closedCandles(hours, quarters[12].closeTime, 2), hours.slice(1, 3));
});

test('손절가에 먼저 닿으면, 그 뒤에 익절가까지 올라도 손절이다', () => {
  const r = checkOutcome(bars([101, 99, 100], [101, 97, 99], [105, 99, 104]), 0, LONG);
  assert.deepEqual([r.result, r.barsHeld, r.exitPrice, r.pnlPct], ['LOSS', 1, 98, -2]);
});

test('숏은 내리면 익절, 오르면 손절이다', () => {
  assert.deepEqual(checkOutcome(bars([100, 100, 100], [101, 95, 96]), 0, SHORT), { result: 'WIN', barsHeld: 1, exitPrice: 96, pnlPct: 4 });
  assert.deepEqual(checkOutcome(bars([100, 100, 100], [103, 99, 102]), 0, SHORT), { result: 'LOSS', barsHeld: 1, exitPrice: 102, pnlPct: -2 });
});

test('한 캔들이 손절가와 익절가에 모두 닿으면 손절로 센다', () => {
  assert.equal(checkOutcome(bars([100, 100, 100], [105, 97, 101]), 0, LONG).result, 'LOSS');
  assert.equal(checkOutcome(bars([100, 100, 100], [103, 95, 99]), 0, SHORT).result, 'LOSS');
});

test('24시간 안에 어느 쪽에도 닿지 않으면 그때 종가로 정한다', () => {
  const flat = Array.from({ length: 98 }, () => [101, 99, 100]);
  flat[96] = [101, 99, 101]; // 진입 후 96번째 캔들
  const r = checkOutcome(bars(...flat), 0, LONG);
  assert.deepEqual([r.result, r.barsHeld, r.exitPrice, r.pnlPct], ['WIN', 96, 101, 1]);
});

test('승률, 평균 수익, Profit Factor를 구한다', () => {
  const trades = [4, -2, -2, 4, 2].map(pnlPct => ({ outcome: { result: pnlPct > 0 ? 'WIN' : 'LOSS', pnlPct, barsHeld: 10 } }));
  const s = computeStats(trades);
  assert.deepEqual([s.totalSignals, s.wins, s.losses, s.winRate], [5, 3, 2, 60]);
  near(s.totalPnl, 6);
  near(s.avgPnl, 1.2);
  assert.equal(s.profitFactor, 2.5); // 번 돈 10 / 잃은 돈 4
  assert.equal(s.maxConsecutiveLoss, 2);
  assert.deepEqual([s.maxWin, s.maxLoss], [4, -2]);
});

/** 바이낸스 캔들 API 흉내. 요청한 시각까지의 고정 캔들을 돌려준다. */
function stubKlines(t, byInterval) {
  t.mock.method(globalThis, 'fetch', async (address) => {
    const q = new URL(address).searchParams;
    const rows = byInterval[q.get('interval')].filter(c => c.openTime <= Number(q.get('endTime')));
    return Response.json(rows.slice(-Number(q.get('limit'))).map(c => [c.openTime, c.open, c.high, c.low, c.close, c.volume, c.closeTime]));
  });
}

/** 40일 동안 계속 오르는 시세. 15분 캔들은 마지막 330개만 쓴다. */
function risingMarket() {
  const UP = [1, 1, -1];
  const day = 24 * 60;
  return {
    '15m': stepCandles(UP, { count: 40 * day / 15 }).slice(-330),
    '1h': stepCandles(UP, { count: 40 * day / 60, minutes: 60 }),
    '4h': stepCandles(UP, { count: 40 * day / 240, minutes: 240 }),
  };
}

test('전체 실행: 계속 오르는 시세에서는 롱만 나오고 익절가에 닿는다', async (t) => {
  stubKlines(t, risingMarket());
  const progress = [];
  const { traditional, elder, optimized, period } = await runBacktest('btcusdt', p => progress.push(p));

  assert.equal(period.totalBars, 330);
  for (const s of [traditional, elder]) {
    assert.ok(s.totalSignals > 0);
    assert.equal(s.winRate, 100);
    assert.ok(s.trades.every(x => x.direction === 'LONG' && x.symbol === 'BTCUSDT'));
  }
  assert.ok(optimized.totalPnl >= 0 && optimized.weights);
  assert.equal(progress.at(-1), 100);
});

test('전체 실행: 진입 바로 다음 캔들에서 손절가에 닿으면 손절로 센다', async (t) => {
  const klines = risingMarket();
  // 앞의 200개로 첫 신호를 계산하고 200번째 캔들의 종가에 들어간다. 그다음 캔들이 손절가 아래로 내려간다.
  klines['15m'][200].low -= 5;
  stubKlines(t, klines);
  const { traditional } = await runBacktest('BTCUSDT');
  const first = traditional.trades[0];
  assert.equal(first.entryPrice, klines['15m'][199].close);
  assert.deepEqual([first.outcome.result, first.outcome.barsHeld], ['LOSS', 1]);
});

test('거래소가 거절하면 이유를 알리고 멈춘다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0, msg: 'blocked' }, { status: 451 }));
  await assert.rejects(runBacktest('BTCUSDT'), /HTTP 451/);
});
