/**
 * Crypto Entry Guard — Binance WebSocket Manager
 * 실시간 가격 및 캔들 업데이트 수신
 *
 * 구독 스트림:
 *   - 선택 심볼: 15m kline + markPrice (1초 간격)
 *   - BTC 필터용: btcusdt 1h/4h kline (선택 심볼이 BTC가 아닐 때만)
 *
 * 주의: 1h/4h kline은 REST로 초기 로드 후
 *       WebSocket으로는 15m만 실시간 업데이트함.
 *       BTC 1h/4h는 방향 필터용으로 별도 스트림 구독.
 */

const WS_BASE = 'wss://fstream.binance.com/stream?streams=';

export class BinanceWsManager {
  constructor() {
    this.ws = null;
    this.status = 'disconnected'; // 'connected' | 'disconnected' | 'reconnecting'
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.reconnectDelay = 3000;

    this.symbol = null;

    // 콜백
    this.onStatusChange = null;   // (status: string) => void
    this.onKlineUpdate  = null;   // (symbol: string, interval: string, kline: Object) => void
    this.onMarkPrice    = null;   // (symbol: string, price: number) => void

    // 내부 로그용 연결 URL
    this._lastUrl = '';
  }

  /**
   * 심볼 구독 시작
   */
  subscribe(symbol) {
    if (!symbol) return;
    this.symbol = symbol.toUpperCase();
    this._closeWs();
    this._connect();
  }

  /**
   * 구독 해제 및 연결 종료
   */
  unsubscribe() {
    this._closeWs();
    this.symbol = null;
    this._setStatus('disconnected');
  }

  /**
   * 스트림 목록 구성
   * v0.1 설계: 선택 심볼 15m kline + markPrice@1s 만 구독
   * BTC 1h/4h 시장 필터는 REST 초기 로드 전용 — WS 구독 제외
   */
  _buildStreams() {
    const sym = this.symbol.toLowerCase();
    const streams = [
      `${sym}@kline_15m`,    // 15m 캔들 실시간 업데이트
      `${sym}@markPrice@1s`, // 현재가 (Mark Price, 1초 간격)
    ];
    return streams.join('/');
  }

  _connect() {
    if (!this.symbol) return;
    const streams = this._buildStreams();
    const url = `${WS_BASE}${streams}`;
    this._lastUrl = url;

    console.log('[WS] 연결 시도:', url);

    try {
      this.ws = new WebSocket(url);
    } catch (e) {
      console.error('[WS] WebSocket 생성 실패:', e.message);
      this._scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      console.log('[WS] 연결됨 ✅:', this._lastUrl);
      this.reconnectAttempts = 0;
      this._setStatus('connected');
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        this._handleMessage(msg);
      } catch (e) {
        // 파싱 실패는 무시 (ping 메시지 등)
      }
    };

    this.ws.onerror = (err) => {
      // WebSocket error event에는 상세 정보 없음
      console.error('[WS] 오류 발생 (상세 정보는 onclose에서 확인)');
    };

    this.ws.onclose = (event) => {
      const reason = event.reason ? ` reason=${event.reason}` : '';
      console.warn(`[WS] 연결 종료: code=${event.code}${reason}`);
      if (this.symbol) {
        this._scheduleReconnect();
      }
    };
  }

  _handleMessage(msg) {
    // 결합 스트림 포맷: { stream: "...", data: { ... } }
    if (!msg || !msg.data || !msg.stream) return;
    const data   = msg.data;
    const stream = msg.stream;

    if (stream.includes('@kline_')) {
      const k = data.k;
      if (!k) return;
      const kline = {
        openTime:  Number(k.t),
        open:      parseFloat(k.o),
        high:      parseFloat(k.h),
        low:       parseFloat(k.l),
        close:     parseFloat(k.c),
        volume:    parseFloat(k.v),
        closeTime: Number(k.T),
        isClosed:  Boolean(k.x), // true = 마감된 봉
      };
      // NaN 방어
      if (!Number.isFinite(kline.close)) return;
      if (this.onKlineUpdate) {
        this.onKlineUpdate(k.s, k.i, kline);
      }
    } else if (stream.includes('@markPrice')) {
      const price = parseFloat(data.p);
      if (!Number.isFinite(price)) return;
      if (this.onMarkPrice) {
        this.onMarkPrice(data.s, price);
      }
    }
  }

  _scheduleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.error('[WS] 재연결 한도 초과 — 수동으로 분석을 다시 시작해주세요.');
      this._setStatus('disconnected');
      return;
    }
    this._setStatus('reconnecting');
    this.reconnectAttempts++;
    // 지수 백오프: 3s → 6s → 9s → 12s → 15s (최대)
    const delay = this.reconnectDelay * Math.min(this.reconnectAttempts, 5);
    console.log(`[WS] ${delay}ms 후 재연결 (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
    this.reconnectTimer = setTimeout(() => {
      if (this.symbol) this._connect();
    }, delay);
  }

  _closeWs() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      // onclose를 null로 설정해 재연결 루프 방지
      this.ws.onclose = null;
      this.ws.onerror = null;
      try { this.ws.close(1000, 'unsubscribe'); } catch (_) {}
      this.ws = null;
    }
  }

  _setStatus(status) {
    this.status = status;
    if (this.onStatusChange) this.onStatusChange(status);
  }

  /** 현재 WebSocket 연결 URL 반환 (디버그용) */
  getUrl() { return this._lastUrl; }
}
