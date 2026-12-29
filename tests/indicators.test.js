import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcEMA, calcRSI, calcMACD, calcATR, calcADX, calcAllIndicators } from '../src/indicators.js';
import { stepCandles, waveCandles } from './sample.js';

/** 소수 계산 오차만 넘어간다. */
function near(actual, expected, tolerance = 1e-9) {
  assert.equal(actual.length, expected.length);
  expected.forEach((want, i) => {
    if (want === null) assert.equal(actual[i], null);
    else assert.ok(Math.abs(actual[i] - want) < tolerance, `${i}번째: ${actual[i]} (기대값 ${want})`);
  });
}

test('EMA: 첫 값은 단순 평균이고, 다음부터 새 종가에 2 / (기간 + 1)만큼 무게를 준다', () => {
  // 평균(2, 4, 6) = 4, 무게 = 2 / 4 = 0.5
  // 8 * 0.5 + 4 * 0.5 = 6, 12 * 0.5 + 6 * 0.5 = 9, 14 * 0.5 + 9 * 0.5 = 11.5
  near(calcEMA([2, 4, 6, 8, 12, 14], 3), [4, 6, 9, 11.5]);
});

test('RSI: 오른 폭과 내린 폭의 평균으로 구한다', () => {
  // 변화: +1, +2, -1, 0, +3
  // 처음 세 개: 상승 평균 1, 하락 평균 1/3         -> 1 / (1 + 1/3) = 75%
  // 0을 더하면: 상승 평균 2/3, 하락 평균 2/9       -> 비율이 같아서 그대로 75%
  // +3을 더하면: 상승 평균 13/9, 하락 평균 4/27    -> 39 / (39 + 4) = 90.69...%
  near(calcRSI([10, 11, 13, 12, 12, 15], 3), [75, 75, (39 / 43) * 100]);
});

test('RSI: 오르기만 하면 100, 내리기만 하면 0', () => {
  assert.equal(calcRSI([1, 2, 3, 4, 5], 3).at(-1), 100);
  assert.equal(calcRSI([5, 4, 3, 2, 1], 3).at(-1), 0);
});

test('MACD: 빠른 EMA에서 느린 EMA를 빼고, 그 값의 EMA와 비교한다', () => {
  // EMA2 = (3/2), 5/2, 25/6, 121/18   EMA3 = 2, 7/2, 23/4
  // 차이 = 1/2, 2/3, 35/36            차이의 EMA2 = 7/12, 91/108
  const { macd, signal, histogram } = calcMACD([1, 2, 3, 5, 8], 2, 3, 2);
  near(macd, [1 / 2, 2 / 3, 35 / 36]);
  near(signal, [7 / 12, 91 / 108]);
  near(histogram, [2 / 3 - 7 / 12, 35 / 36 - 91 / 108]);
});

test('ATR: 앞 캔들의 종가에서 벌어진 폭도 변동으로 센다', () => {
  // 두 번째: 고가 11 - 저가 9 = 2
  // 세 번째: 위로 벌어졌으므로 고가 15 - 앞 종가 10 = 5
  // 네 번째: 아래로 벌어졌으므로 앞 종가 14 - 저가 8 = 6
  // 평균(2, 5) = 3.5, 그다음 (3.5 + 6) / 2 = 4.75
  near(calcATR([10, 11, 15, 11], [8, 9, 13, 8], [9, 10, 14, 9], 2), [3.5, 4.75]);
});

test('ADX: 오르는 힘과 내리는 힘의 차이로 구한다', () => {
  // 고가와 저가 중 앞 캔들보다 더 많이 벗어난 쪽만 센다: 상승 2, 0, 2, 0   하락 0, 1, 0, 2
  // 두 개씩 평균: 상승 1, 3/2, 3/4   하락 1/2, 1/4, 9/8
  // DX = |상승 - 하락| / (상승 + 하락) = 1/3, 5/7, 1/5
  // ADX = 평균(1/3, 5/7) = 11/21, 그다음 (11/21 + 1/5) / 2 = 38/105
  const candles = [[10, 8, 9], [12, 9, 11], [12, 8, 9], [14, 9, 13], [13, 7, 8]]
    .map(([high, low, close]) => ({ high, low, close }));
  near(calcADX(candles, 2), [null, null, null, (11 / 21) * 100, (38 / 105) * 100]);
});

test('ADX: 같은 자리에서 오르내리기만 하면 0', () => {
  const candles = stepCandles([1, -1]);
  assert.equal(calcADX(candles).at(-1), 0);
  assert.equal(calcAllIndicators(candles).adx, 0);
});

test('같은 캔들을 TA-Lib으로 계산한 값과 같다', () => {
  // TA-Lib 0.8.4의 EMA, RSI, ATR, ADX, MACD 함수에 waveCandles()를 넣어 얻은 마지막 값
  const talib = {
    ema20: 99.590812,
    ema50: 100.50868,
    ema200: 102.249665,
    rsi: 70.215461,
    atr: 1.339192,
    adx: 29.906486,
    macdLine: 0.415021,
    signalLine: -0.245918,
    macdHist: 0.660939,
  };
  const ours = calcAllIndicators(waveCandles());
  for (const [name, want] of Object.entries(talib)) {
    // ADX와 MACD는 첫 값을 잡는 방법이 조금 달라서 200개 뒤에도 아주 작은 차이가 남는다.
    assert.ok(Math.abs(ours[name] - want) < 1e-4, `${name}: ${ours[name]} (TA-Lib ${want})`);
  }
});

test('캔들이 200개보다 적으면 EMA200은 0이 아니라 비어 있다', () => {
  const ind = calcAllIndicators(waveCandles(120));
  assert.equal(ind.ema200, null);
  assert.equal(ind.alignment, 'neutral');
});
