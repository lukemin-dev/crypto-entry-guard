/**
 * Crypto Entry Guard — Binance REST API Module
 * 실제 주문 기능 없음. 공개 API만 사용.
 */

const FAPI_BASE = 'https://fapi.binance.com';

/**
 * 선물 캔들 데이터 조회
 * @param {string} symbol - e.g. 'BTCUSDT'
 * @param {string} interval - e.g. '15m', '1h', '4h'
 * @param {number} limit - 최대 500
 * @returns {Promise<Array>} OHLCV 캔들 배열
 */
export async function fetchKlines(symbol, interval, limit = 200) {
  const url = `${FAPI_BASE}/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`fetchKlines(${symbol} ${interval}) 실패: HTTP ${res.status} — ${text.slice(0, 100)}`);
  }
  const raw = await res.json();
  if (!Array.isArray(raw)) throw new Error(`fetchKlines: 응답 형식 오류`);

  const now = Date.now();
  return raw.map((k, idx) => {
    const closeTime = Number(k[6]);
    return {
      openTime:  Number(k[0]),
      open:      parseFloat(k[1]),
      high:      parseFloat(k[2]),
      low:       parseFloat(k[3]),
      close:     parseFloat(k[4]),
      volume:    parseFloat(k[5]),
      closeTime,
      // REST로 받은 마지막 캔들은 현재 진행 중인 캔들 → isClosed=false
      // 나머지는 마감된 캔들 → isClosed=true
      isClosed:  idx < raw.length - 1 ? true : now > closeTime,
    };
  });
}

/**
 * 현재가 및 펀딩비 조회 (Premium Index)
 * @param {string} symbol
 * @returns {Promise<{price: number, fundingRate: number, time: number}>}
 */
export async function fetchMarkPrice(symbol) {
  const url = `${FAPI_BASE}/fapi/v1/premiumIndex?symbol=${symbol}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetchMarkPrice(${symbol}) 실패: HTTP ${res.status}`);
  const data = await res.json();
  if (!data.markPrice) throw new Error(`fetchMarkPrice: markPrice 필드 없음`);
  return {
    price: parseFloat(data.markPrice),
    fundingRate: parseFloat(data.lastFundingRate),
    time:  Number(data.time),
  };
}

/**
 * 미결제약정 (Open Interest) 현재값 조회
 */
export async function getOpenInterest(symbol) {
  const url = `${FAPI_BASE}/fapi/v1/openInterest?symbol=${symbol}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`getOpenInterest HTTP ${res.status}`);
  const data = await res.json();
  return parseFloat(data.openInterest);
}

/**
 * 호가창 데이터 (Order Book Depth) 조회
 */
export async function getOrderBook(symbol, limit = 20) {
  const url = `${FAPI_BASE}/fapi/v1/depth?symbol=${symbol}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`getOrderBook HTTP ${res.status}`);
  const data = await res.json();
  return data;
}

/**
 * 심볼 목록 조회 (USDT 영구 선물만 필터)
 * @returns {Promise<string[]>}
 */
export async function fetchUsdtPerpSymbols() {
  const url = `${FAPI_BASE}/fapi/v1/exchangeInfo`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetchExchangeInfo 실패: HTTP ${res.status}`);
  const data = await res.json();
  if (!data.symbols) throw new Error(`exchangeInfo: symbols 필드 없음`);
  return data.symbols
    .filter(s => s.quoteAsset === 'USDT' && s.contractType === 'PERPETUAL' && s.status === 'TRADING')
    .map(s => s.symbol)
    .sort();
}
