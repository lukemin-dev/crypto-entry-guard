export function calcGridSuitability(params) {
  const { ind15m, ind1h, currentPrice, longScore, shortScore, entry, atr15m, candles15m, pivotHigh, pivotLow, support, resistance } = params;

  const warnings = [];

  // 기본 반환 객체 구조
  const result = {
    score: 50, // 기본 점수
    status: '애매함',
    lowerRange: null,
    upperRange: null,
    invalidation: '명확한 지지/저항 이탈 시',
    reasons: [],
    warnings: []
  };

  if (typeof longScore !== 'number' || typeof shortScore !== 'number') {
    result.warnings.push('방향성 점수가 없어 기본 점수로 시작합니다.');
  } else {
    // 1. 롱/숏 점수 차이 (작을수록 박스권)
    const scoreDiff = Math.abs(longScore - shortScore);
    if (scoreDiff <= 20) {
      result.score += 20;
      result.reasons.push('상대적 힘 균형 (박스권 가능성)');
    } else if (scoreDiff >= 50) {
      result.score -= 20;
      result.reasons.push('강한 일방향 추세 감지 (-)');
    }
  }

  // 2. EMA 정렬 상태 (15m, 1h)
  if (ind15m && ind15m.emaAlignment) {
    if (ind15m.emaAlignment === 'bullish' || ind15m.emaAlignment === 'bearish') {
      result.score -= 10;
      result.reasons.push('15m 단기 추세 형성 (-)');
    } else {
      result.score += 10;
      result.reasons.push('15m 단기 추세 혼조 (+)');
    }
  } else {
    result.warnings.push('15m 단기 추세 데이터가 없습니다.');
  }

  if (ind1h && ind1h.emaAlignment) {
    if (ind1h.emaAlignment === 'bullish' || ind1h.emaAlignment === 'bearish') {
      result.score -= 10;
      result.reasons.push('1h 중기 추세 형성 (-)');
    } else {
      result.score += 15;
      result.reasons.push('1h 중기 횡보 가능성 (+)');
    }
  }

  // 3. 진입 상태 (추격 금지면 감점)
  if (entry === 'wait' || entry === 'CHASE_RISK' || entry === 'BLOCKED') {
    result.score -= 15;
    result.reasons.push('현재 가격대 단기 과열 (-)');
  }

  // 4. 변동성 (너무 높거나 낮으면 감점)
  if (atr15m && currentPrice) {
    const atrPct = (atr15m / currentPrice) * 100;
    if (atrPct < 0.1) {
      result.score -= 10;
      result.reasons.push('변동성 과소 (수익률 저하)');
    } else if (atrPct > 1.5) {
      result.score -= 10;
      result.reasons.push('변동성 과다 (그리드 이탈 리스크)');
    } else {
      result.score += 10;
      result.reasons.push('적절한 단기 변동성 (+)');
    }
  } else {
    result.warnings.push('변동성(ATR) 데이터 부족');
  }

  // 점수 범위 0~100 보정
  result.score = Math.max(0, Math.min(100, result.score));

  if (result.score >= 80) {
    result.status = '그리드 적합 높음';
  } else if (result.score >= 60) {
    result.status = '그리드 가능성 있음';
  } else if (result.score >= 40) {
    result.status = '애매함';
  } else {
    result.status = '그리드 부적합';
  }

  // 5. 박스 범위 (lowerRange, upperRange) 계산
  let finalUpper = pivotHigh || resistance;
  let finalLower = pivotLow || support;

  // Pivot, Support/Resistance가 없으면 50 캔들 고점/저점 Fallback 계산
  if ((!finalUpper || !finalLower) && candles15m && candles15m.length > 0) {
    const recentCandles = candles15m.slice(-50);
    let highest = -Infinity;
    let lowest = Infinity;
    recentCandles.forEach(c => {
      if (c.high > highest) highest = c.high;
      if (c.low < lowest) lowest = c.low;
    });
    if (!finalUpper) finalUpper = highest;
    if (!finalLower) finalLower = lowest;
  }

  if (finalUpper && finalLower) {
    result.upperRange = finalUpper;
    result.lowerRange = finalLower;
    result.invalidation = `가격이 ${finalLower} 이탈 또는 ${finalUpper} 돌파 시 중단 고려`;
  } else if (currentPrice && atr15m) {
    // 캔들 데이터도 없을 경우 최후의 수단: ATR 3배수 가설
    result.upperRange = currentPrice + (atr15m * 3);
    result.lowerRange = currentPrice - (atr15m * 3);
    result.invalidation = `가격이 ${result.lowerRange.toFixed(4)} 이탈 또는 ${result.upperRange.toFixed(4)} 돌파 시 중단 고려`;
  } else {
    result.invalidation = '범위 데이터 부족';
    result.warnings.push('상하단 박스 범위를 추정할 수 없습니다.');
  }

  return result;
}

export function getStrategyPriority({ longScore, shortScore, entry, gridScore, pressure }) {
  if (typeof longScore !== 'number' || typeof shortScore !== 'number') return { priority: '계산 대기 중', color: 'gray', reason: '' };

  const diff = Math.abs(longScore - shortScore);

  if (entry === 'forbidden') {
    return { priority: '관망 (리스크 회피)', color: 'red', reason: '리스크 또는 진입 금지 조건 발생' };
  }

  if (diff >= 40 && (entry === 'enter_long' || entry === 'enter_short')) {
    return { priority: '직접 매매 후보 (추세 편승)', color: 'green', reason: '명확한 방향성과 진입 가능 상태' };
  }

  if (gridScore >= 70) {
    return { priority: '그리드 가능 (박스권)', color: 'blue', reason: '추세가 뚜렷하지 않고 횡보/진동 중' };
  }

  return { priority: '관망', color: 'gray', reason: '확실한 방향성이나 박스권 징후가 부족함' };
}
