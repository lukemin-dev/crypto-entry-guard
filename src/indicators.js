/**
 * Crypto Entry Guard — Technical Indicators Module
 * EMA, RSI, MACD, ATR, Volume SMA 계산
 * NaN 방어 처리 포함
 */

/** 안전한 숫자 변환 — 값이 없거나 NaN이면 null 반환 */
function safeNum(v) {
  if (v === null || v === undefined) return null; // Number(null)은 0이라서 따로 거른다
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * EMA (지수이동평균) 계산
 * @param {number[]} closes
 * @param {number} period
 * @returns {number[]}
 */
export function calcEMA(closes, period) {
  if (!closes || closes.length < period) return [];
  const k = 2 / (period + 1);
  const result = [];
  // 첫 EMA는 SMA로 시작
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  if (!Number.isFinite(ema)) return [];
  result.push(ema);
  for (let i = period; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    result.push(ema);
  }
  return result;
}

/**
 * RSI (상대강도지수) 계산
 * @param {number[]} closes
 * @param {number} period
 * @returns {number[]}
 */
export function calcRSI(closes, period = 14) {
  if (!closes || closes.length < period + 1) return [];
  const deltas = [];
  for (let i = 1; i < closes.length; i++) {
    deltas.push(closes[i] - closes[i - 1]);
  }

  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (deltas[i] > 0) avgGain += deltas[i];
    else avgLoss += Math.abs(deltas[i]);
  }
  avgGain /= period;
  avgLoss /= period;

  const result = [];
  if (avgLoss === 0) {
    result.push(100);
  } else {
    result.push(100 - 100 / (1 + avgGain / avgLoss));
  }

  for (let i = period; i < deltas.length; i++) {
    const gain = deltas[i] > 0 ? deltas[i] : 0;
    const loss = deltas[i] < 0 ? Math.abs(deltas[i]) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      result.push(100);
    } else {
      result.push(100 - 100 / (1 + avgGain / avgLoss));
    }
  }

  return result;
}

/**
 * RMA (Wilder's Smoothing) 계산
 */
export function calcRMA(data, period) {
  if (!data || data.length < period) return [];
  const res = new Array(data.length).fill(null);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += data[i];
  res[period - 1] = sum / period;
  for (let i = period; i < data.length; i++) {
    res[i] = (res[i - 1] * (period - 1) + data[i]) / period;
  }
  return res;
}

/**
 * ADX (Average Directional Index) 계산 (기본 14주기)
 */
export function calcADX(candles, period = 14) {
  if (!candles || candles.length < period * 2) return [];
  const tr = new Array(candles.length).fill(0);
  const plusDM = new Array(candles.length).fill(0);
  const minusDM = new Array(candles.length).fill(0);

  for (let i = 1; i < candles.length; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevHigh = candles[i - 1].high;
    const prevLow = candles[i - 1].low;
    const prevClose = candles[i - 1].close;

    tr[i] = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    
    const upMove = high - prevHigh;
    const downMove = prevLow - low;
    
    if (upMove > downMove && upMove > 0) plusDM[i] = upMove;
    if (downMove > upMove && downMove > 0) minusDM[i] = downMove;
  }

  const smoothedTR = calcRMA(tr.slice(1), period);
  const smoothedPlusDM = calcRMA(plusDM.slice(1), period);
  const smoothedMinusDM = calcRMA(minusDM.slice(1), period);

  const dx = new Array(smoothedTR.length).fill(null);
  for (let i = 0; i < smoothedTR.length; i++) {
    if (smoothedTR[i] === null) continue;
    dx[i] = 0; // 움직임이나 방향이 전혀 없으면 0
    if (smoothedTR[i] === 0) continue;
    const plusDI = (smoothedPlusDM[i] / smoothedTR[i]) * 100;
    const minusDI = (smoothedMinusDM[i] / smoothedTR[i]) * 100;
    const diSum = plusDI + minusDI;
    if (diSum > 0) {
      dx[i] = (Math.abs(plusDI - minusDI) / diSum) * 100;
    }
  }

  const adxArr = calcRMA(dx.filter(x => x !== null), period);
  
  // 패딩을 맞춰 원본 길이와 동일하게 반환
  const res = new Array(candles.length).fill(null);
  let adxIdx = adxArr.length - 1;
  for (let i = candles.length - 1; i >= 0 && adxIdx >= 0; i--) {
    if (dx[i - 1] !== null) { // dx 계산된 위치에 매핑
      res[i] = adxArr[adxIdx--];
    }
  }
  return res;
}

/**
 * MACD 계산 (12, 26, 9)
 * 수정: histogram 인덱싱 버그 수정
 * @param {number[]} closes
 * @returns {{ macd: number[], signal: number[], histogram: number[] }}
 */
export function calcMACD(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  if (!closes || closes.length < slowPeriod + signalPeriod) {
    return { macd: [], signal: [], histogram: [] };
  }

  const ema12 = calcEMA(closes, fastPeriod);
  const ema26 = calcEMA(closes, slowPeriod);

  if (!ema12.length || !ema26.length) {
    return { macd: [], signal: [], histogram: [] };
  }

  // ema12 길이 = closes.length - fastPeriod + 1
  // ema26 길이 = closes.length - slowPeriod + 1
  // ema26[0]은 ema12[slowPeriod - fastPeriod]에 대응
  const offset = slowPeriod - fastPeriod; // 14
  const macdLine = ema26.map((v, i) => ema12[i + offset] - v);

  const signalLine = calcEMA(macdLine, signalPeriod);

  if (!signalLine.length) {
    return { macd: macdLine, signal: [], histogram: [] };
  }

  // signal[0]은 macdLine[signalPeriod - 1]에 대응
  const sigOffset = signalPeriod - 1;
  const histogram = signalLine.map((v, i) => macdLine[i + sigOffset] - v);

  return { macd: macdLine, signal: signalLine, histogram };
}

/**
 * ATR (평균진실범위) 계산
 * @param {number[]} highs
 * @param {number[]} lows
 * @param {number[]} closes
 * @param {number} period
 * @returns {number[]}
 */
export function calcATR(highs, lows, closes, period = 14) {
  if (!highs || highs.length < period + 1) return [];
  const trueRanges = [];
  for (let i = 1; i < highs.length; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
    if (Number.isFinite(tr)) trueRanges.push(tr);
  }

  if (trueRanges.length < period) return [];

  // 첫 ATR은 SMA
  let atr = trueRanges.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const result = [atr];
  for (let i = period; i < trueRanges.length; i++) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
    result.push(atr);
  }
  return result;
}

/**
 * 거래량 단순이동평균
 * @param {number[]} volumes
 * @param {number} period
 * @returns {number}  마지막 SMA 값, 계산 불가 시 null
 */
export function calcVolumeSMA(volumes, period = 20) {
  if (!volumes || volumes.length === 0) return null;
  const arr = volumes.filter(v => Number.isFinite(v));
  if (arr.length === 0) return null;
  const slice = arr.length >= period ? arr.slice(-period) : arr;
  const sum = slice.reduce((a, b) => a + b, 0);
  return sum / slice.length;
}

/**
 * EMA 정렬 상태 판별
 * @param {number} ema20
 * @param {number} ema50
 * @param {number} ema200
 * @returns {'bullish' | 'bearish' | 'neutral'}
 */
export function emaAlignment(ema20, ema50, ema200) {
  if (!Number.isFinite(ema20) || !Number.isFinite(ema50) || !Number.isFinite(ema200)) return 'neutral';
  if (ema20 > ema50 && ema50 > ema200) return 'bullish';
  if (ema20 < ema50 && ema50 < ema200) return 'bearish';
  return 'neutral';
}

/**
 * 배열의 마지막 유효한 값 반환
 */
function lastValid(arr) {
  if (!arr || arr.length === 0) return null;
  const v = arr[arr.length - 1];
  return Number.isFinite(v) ? v : null;
}

/**
 * 캔들 배열에서 지표를 한번에 계산
 * @param {Array} candles
 * @returns {Object|null} 지표 계산 결과 (데이터 부족 시 null)
 */
export function calcAllIndicators(candles) {
  if (!candles || candles.length < 50) return null;

  const closes  = candles.map(c => c.close).filter(Number.isFinite);
  const highs   = candles.map(c => c.high).filter(Number.isFinite);
  const lows    = candles.map(c => c.low).filter(Number.isFinite);
  const volumes = candles.map(c => c.volume).filter(Number.isFinite);

  if (closes.length < 50) return null;

  const ema20arr  = calcEMA(closes, 20);
  const ema50arr  = calcEMA(closes, 50);
  const ema200arr = calcEMA(closes, 200);
  const rsiArr    = calcRSI(closes, 14);
  const macdData  = calcMACD(closes, 12, 26, 9);
  const atrArr    = calcATR(highs, lows, closes, 14);
  const adxArr    = calcADX(candles, 14);

  // 최신 값 추출 (없으면 null)
  const ema20  = lastValid(ema20arr);
  const ema50  = lastValid(ema50arr);
  const ema200 = lastValid(ema200arr);
  const rsi    = lastValid(rsiArr);
  const macdHist   = lastValid(macdData.histogram);
  const macdLine   = lastValid(macdData.macd);
  const signalLine = lastValid(macdData.signal);
  const atr        = lastValid(atrArr);
  const adx        = lastValid(adxArr);

  const currentVol = volumes.length > 0 ? volumes[volumes.length - 1] : null;
  // 현재봉 제외한 20봉 평균
  const volSMA = calcVolumeSMA(volumes.slice(0, -1), 20);

  const alignment = emaAlignment(ema20, ema50, ema200);
  const currentClose = closes.length > 0 ? closes[closes.length - 1] : null;

  return {
    ema20:  safeNum(ema20),
    ema50:  safeNum(ema50),
    ema200: safeNum(ema200),
    rsi:    safeNum(rsi),
    macdHist:   safeNum(macdHist),
    macdLine:   safeNum(macdLine),
    signalLine: safeNum(signalLine),
    atr:        safeNum(atr),
    adx:        safeNum(adx),
    currentVol: safeNum(currentVol),
    volSMA:     safeNum(volSMA),
    alignment,
    currentClose: safeNum(currentClose),
  };
}
