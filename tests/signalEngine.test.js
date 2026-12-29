import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSignalEngine } from '../src/signalEngine.js';
import { strategyLabel } from '../src/utils.js';
import { stepCandles } from './sample.js';

const UP = [1, 1, -1];    // 두 번 오르고 한 번 내린다
const DOWN = [-1, -1, 1]; // 두 번 내리고 한 번 오른다
const SIDEWAYS = [1, -1]; // 같은 자리에서 오르내린다

/** 모든 시간대와 비트코인이 같은 방향인 시세. 일부만 바꿔서 쓴다. */
function market(moves, changes = {}) {
  return {
    candles15m: stepCandles(moves),
    candles1h: stepCandles(moves, { minutes: 60 }),
    candles4h: stepCandles(moves, { minutes: 240 }),
    btcCandles1h: stepCandles(moves, { minutes: 60 }),
    btcCandles4h: stepCandles(moves, { minutes: 240 }),
    ...changes,
  };
}

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} (기대값 ${expected})`);
}

test('점수는 항목별 비중을 더해 100점 만점으로 낸다', () => {
  const customWeights = { ema15m: 10, ema1h: 20, ema4h: 30, rsi: 0, macd: 0, volume: 10, btcFilter: 20, atr: 10 };
  const r = runSignalEngine({ ...market(UP), customWeights });
  // EMA와 비트코인은 모두 상승이라 롱이 10 + 20 + 30 + 20점을 받는다.
  // 거래량은 평균과 같아서 양쪽에 10 * 0.8점, ATR은 1%보다 작아서 양쪽에 10점을 준다.
  assert.equal(r.longScore, 98);
  assert.equal(r.shortScore, 18);

  const doubled = Object.fromEntries(Object.entries(customWeights).map(([k, v]) => [k, v * 2]));
  const same = runSignalEngine({ ...market(UP), customWeights: doubled });
  assert.deepEqual([same.longScore, same.shortScore], [98, 18]);
});

test('손절은 ATR의 1.5배, 익절은 손절 폭의 2배와 4배다', () => {
  // 캔들마다 0.1씩 움직이고 위아래 꼬리가 0.05라서 ATR은 0.2다. 손절 폭은 0.3이 된다.
  const long = runSignalEngine(market(UP));
  closeTo(long.stopLoss, long.entryPrice - 0.3);
  closeTo(long.tp1, long.entryPrice + 0.6);
  closeTo(long.tp2, long.entryPrice + 1.2);

  const short = runSignalEngine(market(DOWN));
  closeTo(short.stopLoss, short.entryPrice + 0.3);
  closeTo(short.tp1, short.entryPrice - 0.6);
  closeTo(short.tp2, short.entryPrice - 1.2);
});

test('모든 조건이 한쪽이면 진입 가능하다', () => {
  const long = runSignalEngine(market(UP));
  assert.deepEqual([long.entry, long.direction, long.blockers], ['AVAILABLE', 'LONG_DOMINANT', []]);

  const short = runSignalEngine(market(DOWN));
  assert.deepEqual([short.entry, short.direction, short.blockers], ['AVAILABLE', 'SHORT_DOMINANT', []]);
});

test('롱과 숏 점수 차이만 작으면 WAIT이다', () => {
  const r = runSignalEngine(market(UP, {
    candles1h: stepCandles(DOWN, { minutes: 60 }),
    candles4h: stepCandles(DOWN, { minutes: 240 }),
    btcCandles1h: stepCandles(SIDEWAYS, { minutes: 60 }),
    btcCandles4h: stepCandles(SIDEWAYS, { minutes: 240 }),
  }));
  assert.ok(r.scoreDiff < 35);
  assert.equal(r.entry, 'WAIT');
});

test('가격이 15분 EMA20에서 3% 넘게 벌어지면 추격으로 본다', () => {
  const r = runSignalEngine(market(UP, { candles15m: stepCandles(UP, { start: 20, step: 1.2, wick: 0.1 }) }));
  assert.ok((r.entryPrice / r.indicators.ind15m.ema20 - 1) * 100 > 3);
  assert.equal(r.entry, 'CHASE_RISK');
});

test('README에 적은 진입 금지 조건에서는 들어가지 않는다', () => {
  const quiet = stepCandles(UP);
  quiet[quiet.length - 1].volume = 40; // 평균 100의 절반보다 적다

  const cases = [
    ['횡보장', { candles15m: stepCandles(SIDEWAYS) }, /추세 강도 약함/],
    ['적은 거래량', { candles15m: quiet }, /거래량 급감/],
    ['큰 변동성', { candles15m: stepCandles(UP, { wick: 3 }) }, /변동성 과도/],
    ['비트코인과 반대', { btcCandles4h: stepCandles(DOWN, { minutes: 240 }) }, /BTC 4h 하락추세/],
    ['RSI 과매수', { candles15m: stepCandles([1]) }, /RSI 과매수/],
  ];
  for (const [name, changes, reason] of cases) {
    const r = runSignalEngine(market(UP, changes));
    assert.equal(r.entry, 'BLOCKED', name);
    assert.ok(r.blockers.some(b => reason.test(b)), `${name}: ${r.blockers}`);
  }
});

test('캔들이 50개보다 적으면 계산하지 않는다', () => {
  assert.match(runSignalEngine(market(UP, { candles15m: stepCandles(UP, { count: 49 }) })).error, /15m 데이터 부족/);
});

test('엔진이 고르는 전략은 화면에 모두 이름이 있다', () => {
  const seen = [market(UP), market(DOWN), market([1, -1, 1]), market([-1, 1, 1]), market(UP, { candles15m: stepCandles(SIDEWAYS) })]
    .map(m => runSignalEngine(m).strategy);
  for (const strategy of new Set([...seen, 'BREAKOUT', 'PULLBACK', 'BOUNCE', 'WATCH'])) {
    assert.notEqual(strategyLabel(strategy), '—', strategy);
  }
});
