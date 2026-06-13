export function analyzeFundingRate(fundingRate) {
  if (typeof fundingRate !== 'number' || isNaN(fundingRate)) {
    return { status: '데이터 부족', color: 'gray', pct: '—', interpretation: '데이터를 불러올 수 없습니다.' };
  }

  const val = fundingRate * 100;
  const pct = val.toFixed(4) + '%';
  let status = '중립';
  let color = 'gray';
  let interpretation = '시장 심리가 한쪽으로 치우치지 않았습니다.';

  if (val >= 0.03) {
    status = '롱 과열';
    color = 'red';
    interpretation = '롱 포지션이 많아 조정 가능성에 주의하세요.';
  } else if (val >= 0.01) {
    status = '롱 우세';
    color = 'light-red';
    interpretation = '롱 포지션이 우세한 상태입니다.';
  } else if (val <= -0.03) {
    status = '숏 과열';
    color = 'green';
    interpretation = '숏 포지션이 많아 반등 가능성에 주의하세요.';
  } else if (val <= -0.01) {
    status = '숏 우세';
    color = 'light-green';
    interpretation = '숏 포지션이 우세한 상태입니다.';
  }

  return { status, color, pct, interpretation };
}

export function analyzeOI(currentOI, oiChangeRate, priceChangePct) {
  if (typeof currentOI !== 'number' || isNaN(currentOI)) {
    return { 
      value: '계산 대기 중', 
      changeRate: '—', 
      interpretation: '현재 미결제약정 데이터를 불러올 수 없습니다.',
      color: 'gray'
    };
  }

  const formattedOI = fmtOI(currentOI);
  
  if (typeof oiChangeRate !== 'number' || isNaN(oiChangeRate) || typeof priceChangePct !== 'number' || isNaN(priceChangePct)) {
    return {
      value: formattedOI,
      changeRate: '—',
      interpretation: '최근 변화를 파악하기 위한 이전 데이터가 부족합니다.',
      color: 'gray'
    };
  }

  const changeRateStr = (oiChangeRate > 0 ? '+' : '') + oiChangeRate.toFixed(2) + '%';
  let interpretation = '변동이 작아 중립적입니다.';
  let color = 'gray';

  const oiThreshold = 0.5; // 0.5% 변동 이상을 유의미하게 판단
  const priceThreshold = 0.1; // 0.1% 가격 변동 이상

  if (Math.abs(oiChangeRate) < oiThreshold) {
    interpretation = '최근 미결제약정 변동이 크지 않아 중립적입니다.';
  } else if (priceChangePct >= priceThreshold && oiChangeRate >= oiThreshold) {
    interpretation = '가격 상승과 OI 증가: 신규 롱 유입 가능성이 있습니다.';
    color = 'green';
  } else if (priceChangePct >= priceThreshold && oiChangeRate <= -oiThreshold) {
    interpretation = '가격 상승과 OI 감소: 기존 숏 포지션의 청산 가능성이 높습니다.';
    color = 'light-green';
  } else if (priceChangePct <= -priceThreshold && oiChangeRate >= oiThreshold) {
    interpretation = '가격 하락과 OI 증가: 신규 숏 유입 가능성이 있습니다.';
    color = 'red';
  } else if (priceChangePct <= -priceThreshold && oiChangeRate <= -oiThreshold) {
    interpretation = '가격 하락과 OI 감소: 기존 롱 포지션의 청산 가능성이 높습니다.';
    color = 'light-red';
  }

  return {
    value: formattedOI,
    changeRate: changeRateStr,
    interpretation,
    color
  };
}

function fmtOI(value) {
  if (value >= 1e9) return (value / 1e9).toFixed(2) + 'B';
  if (value >= 1e6) return (value / 1e6).toFixed(2) + 'M';
  if (value >= 1e3) return (value / 1e3).toFixed(2) + 'K';
  return value.toFixed(2);
}
