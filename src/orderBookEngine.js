export function analyzeOrderBook(depthData) {
  if (!depthData || !depthData.bids || !depthData.asks || depthData.bids.length === 0 || depthData.asks.length === 0) {
    return {
      bidTotal: 0,
      askTotal: 0,
      imbalance: 50,
      pressure: '데이터 부족',
      spread: '—',
      topBidWall: '—',
      topAskWall: '—',
      interpretation: '호가창 데이터를 불러올 수 없습니다.'
    };
  }

  let bidTotalQty = 0;
  let askTotalQty = 0;

  let maxBidQty = 0;
  let maxBidPrice = 0;
  
  let maxAskQty = 0;
  let maxAskPrice = 0;

  // bid: [price, qty]
  depthData.bids.forEach(b => {
    const p = parseFloat(b[0]);
    const q = parseFloat(b[1]);
    bidTotalQty += q;
    if (q > maxBidQty) {
      maxBidQty = q;
      maxBidPrice = p;
    }
  });

  depthData.asks.forEach(a => {
    const p = parseFloat(a[0]);
    const q = parseFloat(a[1]);
    askTotalQty += q;
    if (q > maxAskQty) {
      maxAskQty = q;
      maxAskPrice = p;
    }
  });

  const totalQty = bidTotalQty + askTotalQty;
  const imbalance = totalQty === 0 ? 50 : (bidTotalQty / totalQty) * 100;

  const topBidPriceStr = depthData.bids[0][0];
  const topAskPriceStr = depthData.asks[0][0];
  const spreadValue = parseFloat(topAskPriceStr) - parseFloat(topBidPriceStr);
  const spreadPct = (spreadValue / parseFloat(topBidPriceStr)) * 100;

  let pressure = '균형';
  let interpretation = '매수와 매도 물량이 팽팽합니다.';
  
  if (bidTotalQty > askTotalQty * 1.5) {
    pressure = '매수 우세';
    interpretation = '하단 매수 물량이 많아 지지력이 강합니다.';
  } else if (askTotalQty > bidTotalQty * 1.5) {
    pressure = '매도 우세';
    interpretation = '상단 매도 물량이 많아 돌파에 주의가 필요합니다.';
  } else if (totalQty < 10) {
    pressure = '유동성 부족';
    interpretation = '호가창 물량이 적어 변동성이 큽니다.';
  }

  return {
    bidTotal: bidTotalQty,
    askTotal: askTotalQty,
    imbalance, // 0~100 (%)
    pressure,
    spread: spreadPct.toFixed(4) + '%',
    topBidWall: maxBidPrice.toFixed(4) + ` (수량: ${maxBidQty.toFixed(2)})`,
    topAskWall: maxAskPrice.toFixed(4) + ` (수량: ${maxAskQty.toFixed(2)})`,
    interpretation
  };
}

export function pressureLabel(pressure) {
  return pressure;
}
