/**
 * Crypto Entry Guard — Backtest Engine
 * 과거 데이터로 signal engine 정확도를 검증
 */

import { TRADITIONAL_WEIGHTS, ELDER_WEIGHTS, runSignalEngine } from './signalEngine.js';

const WINDOW = 200;       // signal engine에 넣는 캔들 수
const LOOKAHEAD = 96;     // 진입 후 최대 96봉(24시간) 이내 판정

/**
 * 그 시각까지 마감된 1h/4h 캔들만 가져온다.
 * 진행 중이던 캔들을 넣으면 그때는 몰랐을 종가를 미리 보게 된다.
 * @param {Array} candles - 전체 1h/4h 캔들
 * @param {number} time - 신호를 계산하는 시각 (15m 캔들이 마감된 시각)
 * @param {number} count - 가져올 캔들 수
 */
export function closedCandles(candles, time, count) {
  return candles.filter(c => c.closeTime <= time).slice(-count);
}

/**
 * 진입 후 TP1/SL 도달 여부 확인
 * @param {number} entryIdx - 진입한 캔들. 이 캔들의 종가에 들어갔다고 보고 다음 캔들부터 확인한다.
 * @returns {{ result: 'WIN'|'LOSS'|'EXPIRED', barsHeld: number, exitPrice: number, pnlPct: number }}
 */
export function checkOutcome(candles15m, entryIdx, signal) {
  const entry = signal.entryPrice;
  const tp1   = signal.tp1;
  const sl    = signal.stopLoss;
  const isLong = signal.dominant === 'long';

  if (!entry || !tp1 || !sl) {
    return { result: 'EXPIRED', barsHeld: 0, exitPrice: entry, pnlPct: 0 };
  }

  for (let j = entryIdx + 1; j < Math.min(entryIdx + LOOKAHEAD + 1, candles15m.length); j++) {
    const c = candles15m[j];
    const barsHeld = j - entryIdx;

    if (isLong) {
      // LONG: low가 SL, high가 TP. 한 캔들이 둘 다 닿으면 SL로 센다.
      if (c.low <= sl) {
        const pnl = ((sl - entry) / entry) * 100;
        return { result: 'LOSS', barsHeld, exitPrice: sl, pnlPct: pnl };
      }
      if (c.high >= tp1) {
        const pnl = ((tp1 - entry) / entry) * 100;
        return { result: 'WIN', barsHeld, exitPrice: tp1, pnlPct: pnl };
      }
    } else {
      // SHORT
      if (c.high >= sl) {
        const pnl = ((entry - sl) / entry) * 100;
        return { result: 'LOSS', barsHeld, exitPrice: sl, pnlPct: pnl };
      }
      if (c.low <= tp1) {
        const pnl = ((entry - tp1) / entry) * 100;
        return { result: 'WIN', barsHeld, exitPrice: tp1, pnlPct: pnl };
      }
    }
  }

  // EXPIRED (Time limit reached)
  const exitPrice = candles15m[Math.min(entryIdx + LOOKAHEAD, candles15m.length - 1)].close;
  const pnl = isLong ? ((exitPrice - entry) / entry) * 100 : ((entry - exitPrice) / entry) * 100;
  return { result: pnl > 0 ? 'WIN' : 'LOSS', barsHeld: LOOKAHEAD, exitPrice, pnlPct: pnl };
}

/**
 * 통계 집계
 */
export function computeStats(trades) {
  if (trades.length === 0) {
    return {
      totalSignals: 0, wins: 0, losses: 0, winRate: 0,
      avgPnl: 0, totalPnl: 0, maxLoss: 0, maxWin: 0,
      avgBarsHeld: 0, maxConsecutiveLoss: 0,
      profitFactor: 0, trades: [],
    };
  }

  const wins = trades.filter(t => t.outcome.result === 'WIN');
  const losses = trades.filter(t => t.outcome.result === 'LOSS');
  const pnls = trades.map(t => t.outcome.pnlPct);
  const totalPnl = pnls.reduce((a, b) => a + b, 0);
  const avgPnl = totalPnl / trades.length;
  const avgBarsHeld = trades.reduce((a, t) => a + t.outcome.barsHeld, 0) / trades.length;

  // Max consecutive loss
  let maxConsecLoss = 0, curConsecLoss = 0;
  for (const t of trades) {
    if (t.outcome.result === 'LOSS') {
      curConsecLoss++;
      maxConsecLoss = Math.max(maxConsecLoss, curConsecLoss);
    } else {
      curConsecLoss = 0;
    }
  }

  // Profit factor
  const grossProfit = wins.reduce((a, t) => a + Math.abs(t.outcome.pnlPct), 0);
  const grossLoss = losses.reduce((a, t) => a + Math.abs(t.outcome.pnlPct), 0);
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;

  return {
    totalSignals: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: Math.round((wins.length / trades.length) * 100),
    avgPnl: avgPnl,
    totalPnl,
    maxLoss: Math.min(...pnls),
    maxWin: Math.max(...pnls),
    avgBarsHeld: Math.round(avgBarsHeld * 10) / 10,
    maxConsecutiveLoss: maxConsecLoss,
    profitFactor: Math.round(profitFactor * 100) / 100,
    trades: trades.slice(-20), // 최근 20건만 보관 (메모리 절약)
  };
}

function runSimulation(sym, candles15m, candles1h, candles4h, btc1h, btc4h, weights, onProgress, startPct, endPct) {
  const trades = [];
  const totalSteps = candles15m.length - WINDOW - LOOKAHEAD;
  let lastEntryIdx = -999;

  for (let i = WINDOW; i < candles15m.length - LOOKAHEAD; i++) {
    if (onProgress && (i - WINDOW) % 20 === 0) {
      const p = startPct + Math.round(((i - WINDOW) / totalSteps) * (endPct - startPct));
      onProgress(p);
    }

    if (i - lastEntryIdx < 5) continue;

    const slice15m = candles15m.slice(i - WINDOW, i);
    const signalTime = candles15m[i - 1].closeTime;

    const slice1h  = closedCandles(candles1h, signalTime, WINDOW);
    const slice4h  = closedCandles(candles4h, signalTime, WINDOW);
    const sliceBtc1h = closedCandles(btc1h, signalTime, WINDOW);
    const sliceBtc4h = closedCandles(btc4h, signalTime, WINDOW);

    if (slice1h.length < 50 || slice4h.length < 50) continue;

    let result;
    try {
      result = runSignalEngine({
        candles15m:   slice15m,
        candles1h:    slice1h,
        candles4h:    slice4h,
        btcCandles1h: sliceBtc1h,
        btcCandles4h: sliceBtc4h,
        customWeights: weights
      });
    } catch {
      continue;
    }

    if (result.error || result.entry !== 'AVAILABLE') continue;

    const outcome = checkOutcome(candles15m, i - 1, result);
    trades.push({
      idx: i,
      time: candles15m[i].openTime,
      symbol: sym,
      direction: result.dominant === 'long' ? 'LONG' : 'SHORT',
      entryPrice: result.entryPrice,
      stopLoss: result.stopLoss,
      tp1: result.tp1,
      longScore: result.longScore,
      shortScore: result.shortScore,
      strategy: result.strategy,
      outcome,
    });

    lastEntryIdx = i;
  }
  return computeStats(trades);
}

// 데이터를 페이지네이션으로 가져오는 헬퍼 함수
async function fetchAllKlines(sym, interval, total) {
  let allCandles = [];
  let endTime = Date.now();
  
  while (allCandles.length < total) {
    const limit = Math.min(1500, total - allCandles.length);
    const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=${limit}&endTime=${endTime}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${sym} ${interval} 캔들을 받지 못했습니다 (HTTP ${res.status})`);
    const data = await res.json();
    if (!data || data.length === 0) break;
    
    const formatted = data.map(k => ({
      openTime: k[0],
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
      volume: parseFloat(k[5]),
      closeTime: k[6]
    }));
    
    allCandles = [...formatted, ...allCandles];
    endTime = formatted[0].openTime - 1; 
  }
  return allCandles;
}

/**
 * 백테스트 실행
 * @param {string} symbol - 심볼 (예: BTCUSDT)
 * @param {Function} onProgress - 진행률 콜백 (0~100)
 * @returns {Promise<Object>} 백테스트 결과 { traditional, elder, optimized, period }
 */
export async function runBacktest(symbol, onProgress) {
  if (!symbol) throw new Error('심볼이 필요합니다');
  const sym = symbol.toUpperCase();

  if (onProgress) onProgress(5);

  // 1. 과거 데이터 두 달 치(60일) 로드 
  // 15m: 5760봉, 1h: 1440봉, 4h: 360봉
  const [candles15m, candles1h, candles4h, btc1h, btc4h] = await Promise.all([
    fetchAllKlines(sym, '15m', 5760),
    fetchAllKlines(sym, '1h',  1440),
    fetchAllKlines(sym, '4h',  360),
    sym !== 'BTCUSDT' ? fetchAllKlines('BTCUSDT', '1h', 1440) : fetchAllKlines(sym, '1h', 1440),
    sym !== 'BTCUSDT' ? fetchAllKlines('BTCUSDT', '4h', 360) : fetchAllKlines(sym, '4h', 360),
  ]);

  if (onProgress) onProgress(30);

  if (candles15m.length < WINDOW + LOOKAHEAD + 10) {
    throw new Error(`데이터 부족: 15m 캔들 ${candles15m.length}개 (최소 ${WINDOW + LOOKAHEAD + 10}개 필요)`);
  }

  // 2. 기존(Traditional) 로직 테스트
  const statsTrad = runSimulation(sym, candles15m, candles1h, candles4h, btc1h, btc4h, TRADITIONAL_WEIGHTS, onProgress, 30, 45);

  // 3. 개선(Elder) 로직 테스트
  const statsElder = runSimulation(sym, candles15m, candles1h, candles4h, btc1h, btc4h, ELDER_WEIGHTS, onProgress, 45, 60);

  // 4. 비중을 바꿔 가며 같은 기간에서 총 수익이 가장 큰 조합 찾기
  let bestStats = null;
  let bestWeights = null;
  
  // 정해 둔 5가지 + 무작위 100가지
  const candidates = [
    { ema15m: 25, ema1h: 10, ema4h: 5, rsi: 15, macd: 10, volume: 10, btcFilter: 15, atr: 10 }, // 단기 집중
    { ema15m: 20, ema1h: 15, ema4h: 5, rsi: 10, macd: 10, volume: 10, btcFilter: 20, atr: 10 }, // 15m/1h 집중
    { ema15m: 5, ema1h: 15, ema4h: 25, rsi: 5, macd: 10, volume: 10, btcFilter: 20, atr: 10 },  // 장기 집중
    { ema15m: 10, ema1h: 10, ema4h: 10, rsi: 20, macd: 20, volume: 10, btcFilter: 10, atr: 10 },// 모멘텀 집중
    { ema15m: 15, ema1h: 10, ema4h: 15, rsi: 10, macd: 10, volume: 15, btcFilter: 10, atr: 15 },// 밸런스형
  ];

  for (let i = 0; i < 100; i++) {
    candidates.push({
      ema15m: Math.floor(Math.random() * 30),
      ema1h:  Math.floor(Math.random() * 30),
      ema4h:  Math.floor(Math.random() * 30),
      rsi:    Math.floor(Math.random() * 20),
      macd:   Math.floor(Math.random() * 20),
      volume: Math.floor(Math.random() * 20),
      btcFilter: Math.floor(Math.random() * 30),
      atr:    Math.floor(Math.random() * 20)
    });
  }

  for (let i = 0; i < candidates.length; i++) {
    // UI 진행률 업데이트 (60% ~ 95% 사이)
    if (onProgress) onProgress(60 + Math.floor((i / candidates.length) * 35));
    
    // 비동기 양보로 브라우저 멈춤 방지
    await new Promise(r => setTimeout(r, 0));

    const cw = candidates[i];
    const s = runSimulation(sym, candles15m, candles1h, candles4h, btc1h, btc4h, cw, null, 0, 0);
    
    // 평가 기준: 총 수익률(totalPnl) 최우선, 동률시 승률
    if (!bestStats || s.totalPnl > bestStats.totalPnl || (s.totalPnl === bestStats.totalPnl && s.winRate > bestStats.winRate)) {
      bestStats = s;
      bestWeights = cw;
    }
  }

  // 최고 가중치 기록
  bestStats.weights = bestWeights;

  if (onProgress) onProgress(100);

  return {
    traditional: statsTrad,
    elder: statsElder,
    optimized: bestStats,
    period: {
      start: new Date(candles15m[0].openTime).toISOString(),
      end: new Date(candles15m[candles15m.length - 1].openTime).toISOString(),
      totalBars: candles15m.length,
    }
  };
}
