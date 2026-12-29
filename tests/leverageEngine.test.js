import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcLeverageRisk } from '../src/leverageEngine.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} (기대값 ${expected})`);

test('권장 최대 배율은 변동성과 손절 폭 중 더 넓은 쪽으로 정한다', () => {
  // ATR 1%의 2.5배 = 2.5%, 손절 1.5%의 1.2배 = 1.8%  -> 100 / 2.5 = 40배
  assert.equal(calcLeverageRisk(100, 1, 98.5, [], 100, 103, 106, 'LONG_DOMINANT').recommendedMaxLeverage, 40);
  // ATR 0.1%의 2.5배 = 0.25%, 손절 4%의 1.2배 = 4.8%  -> 100 / 4.8 = 20.8, 내려서 20배
  assert.equal(calcLeverageRisk(100, 0.1, 96, [], 100, 108, 116, 'LONG_DOMINANT').recommendedMaxLeverage, 20);
});

test('손익은 가격 변화에 배율을 곱한 값이고, 숏은 부호가 반대다', () => {
  const long = calcLeverageRisk(100, 1, 98.5, [], 100, 103, 106, 'LONG_DOMINANT').expectedPnL.tiers;
  near(long.x10.sl, -15);
  near(long.x10.tp1, 30);
  near(long.x20.tp2, 120);

  const short = calcLeverageRisk(100, 1, 101.5, [], 100, 97, 94, 'SHORT_DOMINANT').expectedPnL.tiers;
  near(short.x10.sl, -15);
  near(short.x10.tp1, 30);
  near(short.x20.tp2, 120);
});

test('배율마다 청산까지의 거리와 위험을 매긴다', () => {
  const levels = calcLeverageRisk(100, 1, 98.5, [], 100, 103, 106, 'LONG_DOMINANT').riskLevels;
  // 거리는 100 / 배율이다. 10배는 거리가 넉넉하지만 손절 때 15%를 잃어서 주의,
  // 20배는 30%를 잃고 50배는 75%를 잃어서 위험이다.
  assert.deepEqual(levels.map(l => [l.leverage, l.liquidationDistancePercent, l.status]), [
    [10, 10, 'caution'],
    [20, 5, 'danger'],
    [50, 2, 'danger'],
  ]);
});

test('ATR이 없으면 최근 캔들의 변동 폭으로 대신하고 그렇게 했다고 알린다', () => {
  // 두 번째 캔들의 변동 폭 2, 첫 번째는 1 -> 평균 1.5%, 2.5배 = 3.75%  -> 100 / 3.75 = 26.6, 내려서 26배
  const candles = [{ high: 100, low: 99, close: 99.5 }, { high: 101, low: 99, close: 100 }];
  const r = calcLeverageRisk(100, null, 98.5, candles, 100, 103, 106, 'LONG_DOMINANT');
  assert.equal(r.status, 'partial');
  assert.equal(r.recommendedMaxLeverage, 26);
  assert.match(r.warnings.join(), /최근 캔들 범위로 대체/);

  assert.equal(calcLeverageRisk(100, 1, 98.5, candles, 100, 103, 106, 'LONG_DOMINANT').status, 'ok');
});

test('현재가가 없으면 계산하지 않는다', () => {
  const r = calcLeverageRisk(null, 1, 98.5, [], 100, 103, 106, 'LONG_DOMINANT');
  assert.equal(r.status, 'insufficient');
  assert.equal(r.recommendedMaxLeverage, null);
});
