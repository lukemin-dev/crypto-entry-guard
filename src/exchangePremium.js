/**
 * 국내-해외 거래소 간 가격차 및 김치프리미엄 계산 모듈
 */

export function calcPremium(upbitKrw, bithumbKrw, binanceUsdt, usdtKrwRate) {
  const result = {
    binanceKrwBase: null,
    upbitKrw: upbitKrw,
    upbitPremium: null,
    bithumbKrw: bithumbKrw,
    bithumbPremium: null,
    upbitBithumbGap: null,
    usdtKrwRate: usdtKrwRate,
    status: '데이터 부족',
    color: 'gray',
    interpretation: '필요한 데이터가 부족하여 가격차를 계산할 수 없습니다.'
  };

  if (!binanceUsdt || !usdtKrwRate) {
    return result;
  }

  // 바이낸스 환산가
  result.binanceKrwBase = binanceUsdt * usdtKrwRate;

  // 업비트 프리미엄
  if (upbitKrw) {
    result.upbitPremium = ((upbitKrw - result.binanceKrwBase) / result.binanceKrwBase) * 100;
  }

  // 빗썸 프리미엄
  if (bithumbKrw) {
    result.bithumbPremium = ((bithumbKrw - result.binanceKrwBase) / result.binanceKrwBase) * 100;
  }

  // 업비트-빗썸 괴리율
  if (upbitKrw && bithumbKrw) {
    result.upbitBithumbGap = ((upbitKrw - bithumbKrw) / bithumbKrw) * 100;
  }

  // 김치프리미엄 상태 평가 (업비트 기준 우선, 없으면 빗썸 기준)
  const mainPremium = result.upbitPremium !== null ? result.upbitPremium : result.bithumbPremium;

  if (mainPremium !== null) {
    if (mainPremium >= 5) {
      result.status = '국내 프리미엄 높음';
      result.color = 'red';
      result.interpretation = '국내 가격이 해외보다 매우 높습니다.';
    } else if (mainPremium >= 2) {
      result.status = '국내 프리미엄 있음';
      result.color = 'orange';
      result.interpretation = '국내 가격이 해외보다 약간 높습니다.';
    } else if (mainPremium >= -2) {
      result.status = '국내외 가격차 보통';
      result.color = 'green';
      result.interpretation = '국내외 가격차가 거의 없습니다.';
    } else {
      result.status = '국내 디스카운트';
      result.color = 'blue';
      result.interpretation = '국내 가격이 해외보다 낮습니다.';
    }
  }

  // 거래소 간 괴리율 추가 멘트
  if (result.upbitBithumbGap !== null && Math.abs(result.upbitBithumbGap) >= 2) {
    result.interpretation += ' (업비트-빗썸 가격차 큼)';
  }

  return result;
}
