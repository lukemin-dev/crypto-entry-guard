/**
 * Upbit API를 사용한 실시간 USDT/KRW 환율 조회
 */

export async function fetchUsdtKrwRate() {
  try {
    const res = await fetch('https://api.upbit.com/v1/ticker?markets=KRW-USDT');
    if (!res.ok) throw new Error(`Upbit HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.length > 0 && data[0].trade_price) {
      return data[0].trade_price;
    }
    throw new Error('Invalid data format');
  } catch (err) {
    console.warn('[exchangeRate] 환율 조회 실패:', err.message);
    return null;
  }
}
