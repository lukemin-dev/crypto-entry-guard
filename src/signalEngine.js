/**
 * Crypto Entry Guard — Signal Engine
 * 진입 검증 및 리스크 확인 도구. 투자 조언 아님.
 * 롱/숏 점수 계산 + 최종 판단 로직
 * NaN 방어 처리 포함
 */

import { calcAllIndicators } from './indicators.js';

/**
 * 점수 계산 항목 가중치. 합계가 100이 아니어도 runSignalEngine이 100점 만점으로 바꾼다.
 */
export const TRADITIONAL_WEIGHTS = {
  ema15m:    15,
  ema1h:     15,
  ema4h:     15,
  rsi:       10,
  macd:      10,
  volume:    10,
  btcFilter: 15,
  atr:       10,
};

export const ELDER_WEIGHTS = {
  ema15m:     8,  // 15m (단기): 비중 축소
  ema1h:     12,  // 1h (중기): 비중 유지
  ema4h:     20,  // 4h (장기 추세): 비중 대폭 확대
  rsi:       10,
  macd:      10,
  volume:    10,
  btcFilter: 20,  // BTC 추세 비중 확대
  atr:       10,
};

export const OPTIMIZED_WEIGHTS = {
  ema15m:     7,
  ema1h:     18,
  ema4h:     12,
  rsi:       10,
  macd:      10,
  volume:    10,
  btcFilter: 21,
  atr:       10,
};

export const DEFAULT_WEIGHTS = OPTIMIZED_WEIGHTS;

/** 안전한 숫자 → 0 변환 */
function n(v) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v : 0;
}

/**
 * BTC 시장 필터 분석
 */
function analyzeBtcFilter(btc1h, btc4h) {
  const i1h = (btc1h && btc1h.length >= 50) ? calcAllIndicators(btc1h) : null;
  const i4h = (btc4h && btc4h.length >= 50) ? calcAllIndicators(btc4h) : null;

  return {
    trend1h:   i1h ? i1h.alignment  : 'neutral',
    trend4h:   i4h ? i4h.alignment  : 'neutral',
    ema20_1h:  i1h?.ema20  ?? null,
    ema50_1h:  i1h?.ema50  ?? null,
    ema200_1h: i1h?.ema200 ?? null,
    ema20_4h:  i4h?.ema20  ?? null,
    ema50_4h:  i4h?.ema50  ?? null,
    ema200_4h: i4h?.ema200 ?? null,
    close1h:   i1h?.currentClose ?? null,
    close4h:   i4h?.currentClose ?? null,
  };
}

/**
 * EMA 정렬 점수 계산
 */
function scoreEmaAlignment(alignment, weight) {
  if (alignment === 'bullish') return { long: weight, short: 0 };
  if (alignment === 'bearish') return { long: 0, short: weight };
  return { long: weight * 0.3, short: weight * 0.3 }; // 중립: 낮은 부분 점수
}

/**
 * RSI 점수 계산 (null 안전)
 */
function scoreRsi(rsi, weight) {
  if (rsi === null || rsi === undefined || !Number.isFinite(rsi)) {
    return { long: weight * 0.5, short: weight * 0.5, note: '데이터 부족' };
  }

  if (rsi >= 80) return { long: 0, short: weight, note: `RSI 과매수 (${rsi.toFixed(1)})` };
  if (rsi <= 20) return { long: weight, short: 0,      note: `RSI 과매도 (${rsi.toFixed(1)})` };
  if (rsi >= 70) {
    const r = (80 - rsi) / 10;
    return { long: weight * r * 0.5, short: weight * (1 - r), note: `RSI 경계 (${rsi.toFixed(1)})` };
  }
  if (rsi <= 30) {
    const r = (rsi - 20) / 10;
    return { long: weight * (1 - r), short: weight * r * 0.5, note: `RSI 경계 (${rsi.toFixed(1)})` };
  }
  if (rsi >= 50) {
    const r = (rsi - 50) / 20;
    return { long: weight * (0.5 + r * 0.5), short: weight * (0.5 - r * 0.5), note: `RSI ${rsi.toFixed(1)}` };
  }
  const r = (50 - rsi) / 20;
  return { long: weight * (0.5 - r * 0.5), short: weight * (0.5 + r * 0.5), note: `RSI ${rsi.toFixed(1)}` };
}

/**
 * MACD 점수 계산 (null 안전)
 */
function scoreMacd(macdHist, weight) {
  if (macdHist === null || macdHist === undefined || !Number.isFinite(macdHist)) {
    return { long: weight * 0.5, short: weight * 0.5, note: '계산 대기 중' };
  }
  if (macdHist > 0) return { long: weight, short: 0,      note: `히스토그램 양수 (${macdHist.toFixed(4)})` };
  if (macdHist < 0) return { long: 0,      short: weight, note: `히스토그램 음수 (${macdHist.toFixed(4)})` };
  return { long: weight * 0.5, short: weight * 0.5, note: '히스토그램 0' };
}

/**
 * 거래량 점수 계산 (null 안전)
 */
function scoreVolume(currentVol, volSMA, weight) {
  if (!currentVol || !volSMA || volSMA === 0 ||
      !Number.isFinite(currentVol) || !Number.isFinite(volSMA)) {
    return { long: weight * 0.5, short: weight * 0.5, ratio: null, note: '데이터 부족' };
  }
  const ratio = currentVol / volSMA;
  if (ratio >= 1.5) return { long: weight,      short: weight,      ratio, note: `거래량 급증 (${(ratio*100).toFixed(0)}%)` };
  if (ratio >= 1.0) return { long: weight * 0.8, short: weight * 0.8, ratio, note: `평균 이상 (${(ratio*100).toFixed(0)}%)` };
  if (ratio >= 0.5) return { long: weight * 0.4, short: weight * 0.4, ratio, note: `거래량 부족 (${(ratio*100).toFixed(0)}%)` };
  return { long: 0, short: 0, ratio, note: `거래량 급감 (${(ratio*100).toFixed(0)}%)` };
}

/**
 * BTC 필터 점수 계산
 */
function scoreBtcFilter(btcFilter, weight) {
  const { trend1h, trend4h } = btcFilter;
  let longScore = 0, shortScore = 0;

  if (trend1h === 'bullish') longScore  += weight * 0.5;
  else if (trend1h === 'bearish') shortScore += weight * 0.5;
  else { longScore += weight * 0.15; shortScore += weight * 0.15; } // neutral: 소폭

  if (trend4h === 'bullish') longScore  += weight * 0.5;
  else if (trend4h === 'bearish') shortScore += weight * 0.5;
  else { longScore += weight * 0.15; shortScore += weight * 0.15; }

  return { long: longScore, short: shortScore };
}

/**
 * ATR 기반 변동성 점수 (null 안전)
 */
function scoreAtr(atr, price, weight) {
  if (!atr || !price || !Number.isFinite(atr) || !Number.isFinite(price)) {
    return { long: weight * 0.5, short: weight * 0.5, pct: null, note: '계산 대기 중' };
  }
  const pct = (atr / price) * 100;
  if (pct < 1.0) return { long: weight,       short: weight,       pct, note: `변동성 낮음 (ATR ${pct.toFixed(2)}%)` };
  if (pct < 3.0) return { long: weight * 0.7,  short: weight * 0.7,  pct, note: `변동성 적당 (ATR ${pct.toFixed(2)}%)` };
  if (pct < 5.0) return { long: weight * 0.3,  short: weight * 0.3,  pct, note: `변동성 높음 (ATR ${pct.toFixed(2)}%)` };
  return { long: 0, short: 0, pct, note: `변동성 과도 (ATR ${pct.toFixed(2)}%)` };
}

/**
 * 손절가 계산 (ATR 기반, fallback: 2%)
 */
function calcStopLoss(side, entryPrice, atr) {
  const atrSafe = (atr && Number.isFinite(atr)) ? atr : entryPrice * 0.02;
  const multiplier = 1.5;
  if (side === 'long') return entryPrice - atrSafe * multiplier;
  return entryPrice + atrSafe * multiplier;
}

/**
 * 익절가 계산 (1:2, 1:4)
 */
function calcTakeProfits(side, entryPrice, stopLoss) {
  const risk = Math.abs(entryPrice - stopLoss);
  if (side === 'long') {
    return { tp1: entryPrice + risk * 2, tp2: entryPrice + risk * 4 };
  }
  return { tp1: entryPrice - risk * 2, tp2: entryPrice - risk * 4 };
}

/**
 * 전략 추론
 */
function inferStrategy(ind15m, longScore, shortScore) {
  const dominant = longScore > shortScore ? 'long' : 'short';
  const close = n(ind15m.currentClose);
  const ema20 = n(ind15m.ema20);
  const ema50 = n(ind15m.ema50);
  const hist  = ind15m.macdHist;

  if (dominant === 'long') {
    if (close > ema20 && hist !== null && hist > 0) return 'BREAKOUT';
    if (ema50 > 0 && close > ema50 && close < ema20) return 'PULLBACK';
    return 'BOUNCE';
  } else {
    if (close < ema20 && hist !== null && hist < 0) return 'BREAKOUT';
    if (ema50 > 0 && close < ema50 && close > ema20) return 'PULLBACK';
    return 'BOUNCE';
  }
}

/**
 * 메인 신호 엔진
 * @param {Object} params
 * @returns {Object} 분석 결과 또는 { error: string }
 */
export function runSignalEngine({ candles15m, candles1h, candles4h, btcCandles1h, btcCandles4h, customWeights }) {
  const WEIGHTS = customWeights || DEFAULT_WEIGHTS;
  const MAX_SCORE = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  // ─── 지표 계산 ───────────────────────────────────────────
  const ind15m = calcAllIndicators(candles15m);
  const ind1h  = calcAllIndicators(candles1h);
  const ind4h  = calcAllIndicators(candles4h);

  if (!ind15m) {
    return { error: '15m 데이터 부족 — 최소 50개 캔들 필요' };
  }
  if (!ind1h) {
    return { error: '1h 데이터 부족 — 최소 50개 캔들 필요' };
  }

  const btcFilter = analyzeBtcFilter(btcCandles1h, btcCandles4h);

  // ─── 점수 계산 ───────────────────────────────────────────
  const s_ema15m = scoreEmaAlignment(ind15m.alignment, WEIGHTS.ema15m);
  const s_ema1h  = scoreEmaAlignment(ind1h.alignment,  WEIGHTS.ema1h);
  const s_ema4h  = ind4h
    ? scoreEmaAlignment(ind4h.alignment, WEIGHTS.ema4h)
    : { long: WEIGHTS.ema4h * 0.3, short: WEIGHTS.ema4h * 0.3 };
  const s_rsi  = scoreRsi(ind15m.rsi,      WEIGHTS.rsi);
  const s_macd = scoreMacd(ind15m.macdHist, WEIGHTS.macd);
  const s_vol  = scoreVolume(ind15m.currentVol, ind15m.volSMA, WEIGHTS.volume);
  const s_btc  = scoreBtcFilter(btcFilter, WEIGHTS.btcFilter);
  const s_atr  = scoreAtr(ind15m.atr, ind15m.currentClose, WEIGHTS.atr);

  const longRaw  = n(s_ema15m.long) + n(s_ema1h.long)  + n(s_ema4h.long)  +
                   n(s_rsi.long)  + n(s_macd.long) + n(s_vol.long) +
                   n(s_btc.long)  + n(s_atr.long);
  const shortRaw = n(s_ema15m.short) + n(s_ema1h.short) + n(s_ema4h.short) +
                   n(s_rsi.short) + n(s_macd.short) + n(s_vol.short) +
                   n(s_btc.short) + n(s_atr.short);

  const longScore  = Math.max(0, Math.min(100, Math.round((longRaw  / MAX_SCORE) * 100)));
  const shortScore = Math.max(0, Math.min(100, Math.round((shortRaw / MAX_SCORE) * 100)));
  const scoreDiff  = Math.abs(longScore - shortScore);

  // ─── 방향 판단 ───────────────────────────────────────────
  let direction;
  if      (longScore  > shortScore + 10) direction = 'LONG_DOMINANT';
  else if (shortScore > longScore  + 10) direction = 'SHORT_DOMINANT';
  else direction = 'NEUTRAL';

  const dominant = longScore >= shortScore ? 'long' : 'short';

  // ─── 진입 금지 사유 (Blockers) ───────────────────────────
  const blockers = [];

  // 1. 점수 차 부족 → 방향성 불명확
  if (scoreDiff < 35) {
    blockers.push(`롱/숏 점수 차 ${scoreDiff}점 — 방향성 불명확 (35점 이상 필요)`);
  }

  // 2. RSI 경계
  if (ind15m.rsi !== null && Number.isFinite(ind15m.rsi)) {
    if (ind15m.rsi >= 75 && dominant === 'long') {
      blockers.push(`RSI 과매수 (${ind15m.rsi.toFixed(1)}) — 롱 진입 고위험`);
    }
    if (ind15m.rsi <= 25 && dominant === 'short') {
      blockers.push(`RSI 과매도 (${ind15m.rsi.toFixed(1)}) — 숏 진입 고위험`);
    }
  }

  // 3. 거래량 급감
  if (ind15m.currentVol !== null && ind15m.volSMA !== null &&
      Number.isFinite(ind15m.currentVol) && Number.isFinite(ind15m.volSMA) &&
      ind15m.volSMA > 0 && ind15m.currentVol / ind15m.volSMA < 0.5) {
    blockers.push(`거래량 급감 (평균 대비 ${((ind15m.currentVol / ind15m.volSMA) * 100).toFixed(0)}%) — 신뢰도 낮음`);
  }

  // 4. BTC 역방향 (4h 기준)
  if (btcFilter.trend4h === 'bearish' && dominant === 'long') {
    blockers.push('BTC 4h 하락추세 — 롱 진입 역추세');
  }
  if (btcFilter.trend4h === 'bullish' && dominant === 'short') {
    blockers.push('BTC 4h 상승추세 — 숏 진입 역추세');
  }

  // 5. ATR 변동성 과도
  if (ind15m.atr !== null && ind15m.currentClose !== null &&
      Number.isFinite(ind15m.atr) && Number.isFinite(ind15m.currentClose) &&
      ind15m.currentClose > 0) {
    const atrPct = (ind15m.atr / ind15m.currentClose) * 100;
    if (atrPct >= 5) {
      blockers.push(`변동성 과도 (ATR ${atrPct.toFixed(2)}%) — 손절 범위 과대`);
    }
  }

  // ─── 리스크 관리 ─────────────────────────────────────────
  const entryPrice = n(ind15m.currentClose);
  const stopLoss   = calcStopLoss(dominant, entryPrice, ind15m.atr);
  const { tp1, tp2 } = calcTakeProfits(dominant, entryPrice, stopLoss);
  const risk   = Math.abs(entryPrice - stopLoss);
  const reward = Math.abs(tp1 - entryPrice);
  const rr     = risk > 0 ? reward / risk : 0;

  // 6. 손익비 < 1:2
  if (!Number.isFinite(rr) || rr < 2) {
    blockers.push(`손익비 1:${Number.isFinite(rr) ? rr.toFixed(2) : '?'} — 최소 1:2 미달`);
  }

  // 7. ADX 추세 부재 (횡보장 차단)
  if (ind15m.adx !== null && ind15m.adx < 25) {
    blockers.push(`추세 강도 약함 (ADX ${ind15m.adx.toFixed(1)} < 25) — 횡보장 휩쏘 위험`);
  }

  // ─── Entry 판단 ──────────────────────────────────────────
  let entry;
  if (blockers.length > 0) {
    const onlyMinor = blockers.every(b =>
      b.includes('손익비') || b.includes('점수 차') || b.includes('방향성 불명확')
    );
    entry = onlyMinor ? 'WAIT' : 'BLOCKED';
  } else {
    // 추격 진입 감지
    const ema20 = n(ind15m.ema20);
    if (ema20 > 0) {
      const ema20Dist = Math.abs(entryPrice - ema20) / ema20 * 100;
      entry = ema20Dist > 3 ? 'CHASE_RISK' : 'AVAILABLE';
    } else {
      entry = 'AVAILABLE';
    }
  }

  // ─── 전략 ────────────────────────────────────────────────
  const strategy = scoreDiff < 35 ? 'WATCH' : inferStrategy(ind15m, longScore, shortScore);

  // ─── Preview / Confirmed ─────────────────────────────────
  const lastCandle15m = candles15m && candles15m.length > 0
    ? candles15m[candles15m.length - 1]
    : null;
  const signalType = lastCandle15m?.isClosed === true ? 'CONFIRMED' : 'PREVIEW';
  const msLeft = lastCandle15m ? Math.max(0, lastCandle15m.closeTime - Date.now()) : null;

  // ─── 점수 분해 ───────────────────────────────────────────
  const scoreBreakdown = [
    {
      label: 'EMA 정렬 (15m)',
      long: Math.round(n(s_ema15m.long)), short: Math.round(n(s_ema15m.short)),
      max: WEIGHTS.ema15m,
      note: alignLabel(ind15m.alignment),
    },
    {
      label: 'EMA 정렬 (1h)',
      long: Math.round(n(s_ema1h.long)), short: Math.round(n(s_ema1h.short)),
      max: WEIGHTS.ema1h,
      note: alignLabel(ind1h.alignment),
    },
    {
      label: 'EMA 정렬 (4h)',
      long: Math.round(n(s_ema4h.long)), short: Math.round(n(s_ema4h.short)),
      max: WEIGHTS.ema4h,
      note: ind4h ? alignLabel(ind4h.alignment) : '데이터 부족',
    },
    {
      label: 'RSI (15m)',
      long: Math.round(n(s_rsi.long)), short: Math.round(n(s_rsi.short)),
      max: WEIGHTS.rsi,
      note: s_rsi.note || '—',
    },
    {
      label: 'MACD (15m)',
      long: Math.round(n(s_macd.long)), short: Math.round(n(s_macd.short)),
      max: WEIGHTS.macd,
      note: s_macd.note || '—',
    },
    {
      label: '거래량',
      long: Math.round(n(s_vol.long)), short: Math.round(n(s_vol.short)),
      max: WEIGHTS.volume,
      note: s_vol.note || '—',
    },
    {
      label: 'BTC 시장 필터',
      long: Math.round(n(s_btc.long)), short: Math.round(n(s_btc.short)),
      max: WEIGHTS.btcFilter,
      note: `1h:${alignLabel(btcFilter.trend1h)} / 4h:${alignLabel(btcFilter.trend4h)}`,
    },
    {
      label: 'ATR 변동성',
      long: Math.round(n(s_atr.long)), short: Math.round(n(s_atr.short)),
      max: WEIGHTS.atr,
      note: s_atr.note || '—',
    },
  ];

  // ─── 분할 매도/익절 가이드 ─────────────────────────────
  let holdingTime = '알 수 없음';
  let scaleOut = '알 수 없음';

  if (['AVAILABLE', 'WAIT', 'CHASE_RISK'].includes(entry) && tp1 && tp2 && entryPrice) {
    const isTrend = strategy.includes('TREND');
    holdingTime = isTrend ? '약 2시간 ~ 8시간 (추세 지속)' : '약 1시간 ~ 4시간 (단기 반등/조정)';
    
    if (dominant === 'long') {
      scaleOut = `[1차 매도] ${tp1.toFixed(2)} (물량 50% 익절, 손절선을 본절로 이동)\n[2차 매도] ${tp2.toFixed(2)} (남은 물량 전량 익절)`;
    } else {
      scaleOut = `[1차 숏청산] ${tp1.toFixed(2)} (물량 50% 익절, 손절선을 본절로 이동)\n[2차 숏청산] ${tp2.toFixed(2)} (남은 물량 전량 익절)`;
    }
  }

  return {
    longScore,
    shortScore,
    scoreDiff,
    direction,
    entry,
    strategy,
    blockers,
    signalType,
    msLeft,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    rr: Number.isFinite(rr) ? rr : 0,
    risk,
    reward,
    dominant,
    scoreBreakdown,
    btcFilter,
    indicators: { ind15m, ind1h, ind4h },
    tradeGuide: { holdingTime, scaleOut },
  };
}

/** EMA 정렬 한국어 레이블 */
function alignLabel(a) {
  if (a === 'bullish') return '상승정렬';
  if (a === 'bearish') return '하락정렬';
  return '혼조';
}
