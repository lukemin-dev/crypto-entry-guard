/**
 * 레버리지 청산 위험도(Liquidation Risk) 계산 엔진
 */

function calculateFallbackAtr(candles) {
  if (!candles || !Array.isArray(candles) || candles.length < 2) return null;
  // ATR 14 approximation or simple average of high-low
  const limit = Math.min(20, candles.length);
  let trSum = 0;
  let count = 0;
  for (let i = candles.length - limit; i < candles.length; i++) {
    const c = candles[i];
    const prevC = i > 0 ? candles[i - 1] : c;
    
    const h = parseFloat(c.high ?? c.h ?? c[2]);
    const l = parseFloat(c.low ?? c.l ?? c[3]);
    const prevC_C = parseFloat(prevC.close ?? prevC.c ?? prevC[4] ?? c.open ?? c.o ?? c[1]);
    
    if (isNaN(h) || isNaN(l) || isNaN(prevC_C)) continue;
    
    const tr = Math.max(
      h - l,
      Math.abs(h - prevC_C),
      Math.abs(l - prevC_C)
    );
    trSum += tr;
    count++;
  }
  return count > 0 ? trSum / count : null;
}

export function calcLeverageRisk(currentPrice, atr, stopLossPrice, candles, entryPrice, tp1Price, tp2Price, direction) {
  const result = {
    status: 'insufficient',
    recommendedMaxLeverage: null,
    riskLevels: [
      { leverage: 10, status: 'unknown', label: '데이터 부족', liquidationDistancePercent: null, holdingTime: '' },
      { leverage: 20, status: 'unknown', label: '데이터 부족', liquidationDistancePercent: null, holdingTime: '' },
      { leverage: 50, status: 'unknown', label: '데이터 부족', liquidationDistancePercent: null, holdingTime: '' }
    ],
    expectedPnL: {
      valid: false,
      tiers: {
        x10: { sl: null, tp1: null, tp2: null, slRisk: 'normal' },
        x20: { sl: null, tp1: null, tp2: null, slRisk: 'normal' },
        x50: { sl: null, tp1: null, tp2: null, slRisk: 'normal' }
      }
    },
    reasons: [],
    warnings: []
  };

  if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
    result.reasons.push('현재가 데이터가 유효하지 않습니다.');
    return result;
  }

  // 1. ATR Fallback
  let finalAtr = Number.isFinite(atr) ? atr : null;
  if (!finalAtr) {
    finalAtr = calculateFallbackAtr(candles);
    if (finalAtr) {
      result.status = 'partial';
      result.warnings.push('변동성은 최근 캔들 범위로 대체했습니다.');
    }
  }

  if (!finalAtr) {
    // 4순위: 현재가 기준 임시 변동성 0.8%
    finalAtr = currentPrice * 0.008;
    result.status = 'partial';
    result.warnings.push('ATR 데이터 부족으로 보수 계산했습니다. 참고용으로만 보세요.');
  }

  // 2. StopLoss Fallback
  let slPct = 0;
  if (Number.isFinite(stopLossPrice) && stopLossPrice > 0) {
    slPct = (Math.abs(currentPrice - stopLossPrice) / currentPrice) * 100;
  } else {
    result.status = 'partial';
    result.warnings.push('권장 손절가가 없어 변동성(ATR) 기준으로만 계산했습니다.');
  }

  if (result.status !== 'partial') {
    result.status = 'ok';
  }

  const noisePct = (finalAtr / currentPrice) * 100;
  
  // 3. 안전 청산 거리 (Safe Liquidation Distance) 요구치 산정
  const requiredDistByNoise = noisePct * 2.5;
  const requiredDistBySL = slPct * 1.2;
  const safeLiqDist = Math.max(requiredDistByNoise, requiredDistBySL, 0.5); 

  // 권장 최대 레버리지 = 100 / 안전 청산 거리
  let maxLev = Math.floor(100 / safeLiqDist);
  if (!Number.isFinite(maxLev)) maxLev = 1;
  if (maxLev > 100) maxLev = 100;
  if (maxLev < 1) maxLev = 1;
  
  result.recommendedMaxLeverage = maxLev;

  // 4. 예상 손익 (Expected PnL) 계산
  let pnlBase = { sl: null, tp1: null, tp2: null };
  let dirMultiplier = 1;
  
  if (direction === 'SHORT_DOMINANT' || direction === 'SHORT') {
    dirMultiplier = -1;
  } else if (direction === 'LONG_DOMINANT' || direction === 'LONG') {
    dirMultiplier = 1;
  }

  if (Number.isFinite(entryPrice) && entryPrice > 0) {
    result.expectedPnL.valid = true;
    if (Number.isFinite(stopLossPrice)) {
      pnlBase.sl = ((stopLossPrice - entryPrice) / entryPrice) * 100 * dirMultiplier;
    }
    if (Number.isFinite(tp1Price)) {
      pnlBase.tp1 = ((tp1Price - entryPrice) / entryPrice) * 100 * dirMultiplier;
    }
    if (Number.isFinite(tp2Price)) {
      pnlBase.tp2 = ((tp2Price - entryPrice) / entryPrice) * 100 * dirMultiplier;
    }
  }

  const getSlRiskLevel = (slPctVal) => {
    if (slPctVal === null) return 'normal';
    if (slPctVal >= -5) return 'normal';
    if (slPctVal >= -15) return 'warning';
    if (slPctVal >= -30) return 'danger';
    return 'very-danger';
  };

  [10, 20, 50].forEach(lev => {
    const key = `x${lev}`;
    result.expectedPnL.tiers[key].sl = pnlBase.sl !== null ? pnlBase.sl * lev : null;
    result.expectedPnL.tiers[key].tp1 = pnlBase.tp1 !== null ? pnlBase.tp1 * lev : null;
    result.expectedPnL.tiers[key].tp2 = pnlBase.tp2 !== null ? pnlBase.tp2 * lev : null;
    result.expectedPnL.tiers[key].slRisk = getSlRiskLevel(result.expectedPnL.tiers[key].sl);
  });

  // 5. 유지 시간 계산 및 티어 평가
  const getHoldingTime = (leverage, liqDist) => {
    let estMins = 9999;
    if (noisePct > 0) {
      estMins = (liqDist / noisePct) * 15;
    }
    
    // cap based on lev
    let maxLabel = '6시간+';
    if (leverage >= 100) maxLabel = '30분 미만';
    else if (leverage >= 75) maxLabel = '30~60분';
    else if (leverage >= 50) maxLabel = '1~3시간';
    else if (leverage >= 20) maxLabel = '3~6시간';
    
    const timeLabels = [
      { maxMins: 30, label: '30분 미만' },
      { maxMins: 60, label: '30~60분' },
      { maxMins: 180, label: '1~3시간' },
      { maxMins: 360, label: '3~6시간' },
      { maxMins: Infinity, label: '6시간+' }
    ];
    
    let rawLabel = '6시간+';
    for (let t of timeLabels) {
      if (estMins < t.maxMins) {
        rawLabel = t.label;
        break;
      }
    }
    
    const rank = { '30분 미만': 1, '30~60분': 2, '1~3시간': 3, '3~6시간': 4, '6시간+': 5 };
    if (rank[rawLabel] > rank[maxLabel]) {
      return maxLabel;
    }
    return rawLabel;
  };

  const evaluateTier = (leverage) => {
    const liqDist = 100 / leverage; 
    let st = 'danger';
    let lb = '위험';

    if (liqDist >= safeLiqDist) {
      st = 'safe';
      lb = '여유 있음';
    } else if (liqDist >= noisePct * 1.5 && (!slPct || liqDist > slPct)) {
      st = 'caution';
      lb = '주의';
    }

    // 50x Hard Rule
    if (leverage >= 50 && st === 'safe') {
      st = 'caution';
      lb = '주의';
    }
    if (leverage >= 75) {
      st = 'danger';
      lb = '위험';
    }

    // SL Risk override
    const slRisk = result.expectedPnL.tiers[`x${leverage}`].slRisk;
    if (slRisk === 'very-danger' || slRisk === 'danger') {
      st = 'danger';
      lb = '위험';
    } else if (slRisk === 'warning' && st === 'safe') {
      st = 'caution';
      lb = '주의';
    }

    const holdingTime = getHoldingTime(leverage, liqDist);

    return {
      leverage,
      status: st,
      label: lb,
      liquidationDistancePercent: liqDist,
      holdingTime
    };
  };

  result.riskLevels[0] = evaluateTier(10);
  result.riskLevels[1] = evaluateTier(20);
  result.riskLevels[2] = evaluateTier(50);

  // 6. 종합 메시지 생성
  if (result.riskLevels[2].status === 'danger') {
    result.reasons.push(`현재 변동성 기준 50x는 매우 취약합니다.`);
  } else if (result.riskLevels[1].status === 'caution') {
    result.reasons.push(`현재 변동성 기준 20x 이상 사용 시 주의하세요.`);
  } else {
    result.reasons.push(`비교적 안정적이나 고배율 사용을 주의하세요.`);
  }

  if (slPct > 0 && (100 / maxLev) <= slPct) {
    result.warnings.push(`청산가가 손절가보다 가깝습니다. 배율을 낮추세요.`);
  }

  return result;
}
