/**
 * 국내 거래소(Upbit, Bithumb) 단일 책임 API 호출 모듈
 */

// 심볼 매핑 (BTCUSDT -> BTC)
export function extractBaseSymbol(symbol) {
  if (symbol && symbol.endsWith('USDT')) {
    return symbol.replace('USDT', '');
  }
  return null;
}

export async function fetchUpbitPrice(baseSymbol) {
  if (!baseSymbol) return null;
  try {
    const res = await fetch(`https://api.upbit.com/v1/ticker?markets=KRW-${baseSymbol}`);
    if (!res.ok) throw new Error(`Upbit HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.length > 0 && data[0].trade_price) {
      return data[0].trade_price;
    }
    return null;
  } catch (err) {
    console.warn(`[exchangeApi] Upbit 조회 실패 (${baseSymbol}):`, err.message);
    return null;
  }
}

export async function fetchBithumbPrice(baseSymbol) {
  if (!baseSymbol) return null;
  try {
    const res = await fetch(`https://api.bithumb.com/public/ticker/${baseSymbol}_KRW`);
    if (!res.ok) throw new Error(`Bithumb HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.status === '0000' && data.data && data.data.closing_price) {
      return parseFloat(data.data.closing_price);
    }
    return null;
  } catch (err) {
    console.warn(`[exchangeApi] Bithumb 조회 실패 (${baseSymbol}):`, err.message);
    return null;
  }
}
