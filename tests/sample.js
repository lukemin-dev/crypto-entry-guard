/**
 * 테스트용 고정 캔들. 거래소에 연결하지 않고, 같은 인자를 주면 항상 같은 값이 나온다.
 */

const MINUTE = 60 * 1000;
const FIRST_OPEN = Date.UTC(2026, 0, 1);

function candle(i, minutes, open, close, wickUp, wickDown, volume) {
  const openTime = FIRST_OPEN + i * minutes * MINUTE;
  return {
    openTime,
    open,
    high: Math.max(open, close) + wickUp,
    low: Math.min(open, close) - wickDown,
    close,
    volume,
    closeTime: openTime + minutes * MINUTE - 1,
    isClosed: true,
  };
}

/**
 * moves 순서대로 오르내리기를 되풀이하는 캔들. [1, 1, -1]이면 두 번 오르고 한 번 내린다.
 * 시가가 앞 캔들의 종가와 같아서 모든 캔들의 True Range가 step + wick * 2로 같다.
 */
export function stepCandles(moves, { count = 200, start = 100, step = 0.1, wick = 0.05, minutes = 15, volume = 100 } = {}) {
  const candles = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    const close = price + moves[i % moves.length] * step;
    candles.push(candle(i, minutes, price, close, wick, wick, volume));
    price = close;
  }
  return candles;
}

/** 크기가 다른 파동을 겹쳐 불규칙하게 움직이는 캔들. 지표를 다른 라이브러리와 비교할 때 쓴다. */
export function waveCandles(count = 200) {
  const candles = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    const close = 100 + 6 * Math.sin(i / 17) + 2.5 * Math.sin(i / 5) + 1.2 * Math.cos(i / 2) + i * 0.02;
    candles.push(candle(i, 15, price, close, 0.3 + 0.2 * Math.abs(Math.sin(i)), 0.3 + 0.2 * Math.abs(Math.cos(i * 1.7)), 100 + (i % 7) * 10));
    price = close;
  }
  return candles;
}
