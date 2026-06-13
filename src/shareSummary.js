export function generateShareText(data) {
  const {
    symbol,
    direction,
    entry,
    strategy,
    longScore,
    shortScore,
    gridScore,
    fundingStatus,
    oiInterpretation,
    obPressure,
    premium,
    leverage,
    rrRatio,
    blockers // array of strings
  } = data;

  let blockersText = '없음';
  if (blockers && blockers.length > 0) {
    blockersText = '\n' + blockers.slice(0, 3).map((b, i) => `${i + 1}. ${b}`).join('\n');
  }

  let premiumText = '데이터 부족';
  if (premium && premium.status !== '데이터 부족') {
    const upStr = premium.upbitPremium !== null ? `Upbit ${premium.upbitPremium > 0 ? '+' : ''}${premium.upbitPremium.toFixed(1)}%` : '';
    const bhStr = premium.bithumbPremium !== null ? `Bithumb ${premium.bithumbPremium > 0 ? '+' : ''}${premium.bithumbPremium.toFixed(1)}%` : '';
    const comma = (upStr && bhStr) ? ', ' : '';
    premiumText = `${upStr}${comma}${bhStr}`;
  }

  let levText = '데이터 부족';
  if (leverage && leverage.recommendedMaxLeverage) {
    levText = `참고 최대치 ${leverage.recommendedMaxLeverage}x`;
    const risk20 = leverage.riskLevels.find(l => l.leverage === 20);
    const risk50 = leverage.riskLevels.find(l => l.leverage === 50);

    if (risk20 && (risk20.status === 'caution' || risk20.status === 'danger')) {
      levText = '20x 이상 주의';
    }
    if (risk50 && risk50.status === 'danger') {
      levText = `20x 이상 주의, 50x 예상 ${risk50.holdingTime}`;
    }
  }

  let pnlText = '';
  if (leverage && leverage.expectedPnL && leverage.expectedPnL.valid) {
    const t10 = leverage.expectedPnL.tiers.x10;
    const fmt = (v) => v !== null ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : '없음';
    pnlText = `\nTP/SL 손익(10x): 손절 ${fmt(t10.sl)} / TP1 ${fmt(t10.tp1)} / TP2 ${fmt(t10.tp2)}`;
  }

  const text = `
[Crypto Entry Guard]
${symbol} / 15m

방향: ${direction}
진입 상태: ${entry}
전략: ${strategy}

롱 ${longScore} / 숏 ${shortScore}
그리드 적합도: ${gridScore}
레버리지 위험: ${levText}${pnlText}
김프: ${premiumText}
호가: ${obPressure}

진입 금지 사유: ${blockersText}

※ 분석 보조 도구이며 투자 조언이 아닙니다.
`.trim();

  return text;
}
