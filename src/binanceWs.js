/**
 * Crypto Entry Guard — Binance WebSocket Manager
 * 실시간 가격 및 캔들 업데이트 수신
 *
 * 구독 스트림:
 *   - 선택 심볼: 15m kline + markPrice (1초 간격)
 *
 * 1h/4h 캔들과 BTC 캔들은 분석을 누를 때 REST로만 받는다.
 */

// kline과 markPrice는 /market 아래에 있다. 바이낸스 공식 커넥터가 쓰는 주소와 같다.
const WS_BASE = 'wss://fstream.binance.com/market/stream?streams=';

export class BinanceWsManager {
  constructor() {
    this.ws = null;
    this.status = 'disconnected'; // 'connected' | 'disconnected' | 'reconnecting'
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.reconnectDelay = 3000; // base delay in ms

    this.symbol = null;

    // callbacks
    this.onStatusChange = null;   // (status: string) => void
    this.onKlineUpdate  = null;   // (symbol: string, interval: string, kline: Object) => void
    this.onMarkPrice    = null;   // (symbol: string, price: number) => void

    // internal state
    this._lastUrl = '';
    this.staleCheckTimer = null;
    this.lastMessageAt = 0;
    this.isManualClose = false;
    this.staleReconnectCount = 0;  // 연속 stale 재연결 횟수 (3회 초과 시 중단)
  }

  /** 심볼 구독 시작 */
  subscribe(symbol) {
    if (!symbol) return;
    this.symbol = symbol.toUpperCase();
    this._closeWs();
    this.reconnectAttempts = 0;
    this.staleReconnectCount = 0;
    this._connect();
  }

  /** 구독 해제 및 연결 종료 */
  unsubscribe() {
    this._closeWs();
    this.symbol = null;
    this._setStatus('disconnected');
  }

  /** 스트림 목록 구성 */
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
    this.isManualClose = false; // 처음 연결이 실패해도 다시 연결하도록 여기서 푼다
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
      this.lastMessageAt = Date.now();
      this._startStaleCheck();
    };

    this.ws.onmessage = (event) => {
      this.lastMessageAt = Date.now();
      this.staleReconnectCount = 0; // 실제 데이터 수신 → stale 카운터 리셋
      try {
        const msg = JSON.parse(event.data);
        this._handleMessage(msg);
      } catch {
        // ignore non‑JSON messages
      }
    };

    this.ws.onerror = () => {
      console.log('[WS] 오류 발생 (상세 정보는 onclose에서 확인)');
    };

    this.ws.onclose = (event) => {
      const reason = event.reason ? ` reason=${event.reason}` : '';
      console.log(`[WS] 연결 종료: code=${event.code}${reason}`);
      this._stopStaleCheck();
      if (!this.isManualClose && event.code !== 1000 && this.symbol) {
        this._scheduleReconnect();
      } else {
        this._setStatus('disconnected');
      }
    };
  }

  _handleMessage(msg) {
    // 결합 스트림 포맷: { stream: "...", data: { ... } }
    if (!msg || !msg.data || !msg.stream) return;
    const data = msg.data;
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
      if (!Number.isFinite(kline.close)) return;
      if (this.onKlineUpdate) this.onKlineUpdate(k.s, k.i, kline);
    } else if (stream.includes('@markPrice')) {
      const price = parseFloat(data.p);
      if (!Number.isFinite(price)) return;
      if (this.onMarkPrice) this.onMarkPrice(data.s, price);
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer) return; // already scheduled
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.log('[WS] 재연결 한도 초과 — 수동으로 분석을 다시 시작해주세요.');
      this._setStatus('disconnected');
      return;
    }
    this._setStatus('reconnecting');
    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.min(this.reconnectAttempts, 5);
    console.log(`[WS] ${delay}ms 후 재연결 (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.symbol) this._connect();
    }, delay);
  }

  _closeWs() {
    this.isManualClose = true;
    this._stopStaleCheck();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.onopen = null;
      try { this.ws.close(1000, 'unsubscribe'); } catch { /* 이미 닫힌 연결 */ }
      this.ws = null;
    }
  }

  // ── Stale connection handling ───────────────────────
  _startStaleCheck() {
    this._stopStaleCheck();
    this.staleCheckTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const elapsed = Date.now() - this.lastMessageAt;
      if (elapsed > 90000) { // 90초 동안 메시지 없음
        if (this.staleReconnectCount >= 3) {
          // 3회 연속 stale → 더 이상 재연결 시도 안 함
          console.log('[WS] stale 재연결 3회 실패 — 연결 중단. 수동으로 다시 분석해주세요.');
          this._stopStaleCheck();
          this._closeWs();
          this._setStatus('disconnected');
          return;
        }
        console.log('[WS] stale connection detected — reconnecting');
        this._reconnectStaleSocket();
      }
    }, 30000); // 30초마다 체크
  }

  _stopStaleCheck() {
    if (this.staleCheckTimer) {
      clearInterval(this.staleCheckTimer);
      this.staleCheckTimer = null;
    }
  }

  _reconnectStaleSocket() {
    if (!this.symbol) return;
    this.staleReconnectCount++;
    const oldWs = this.ws;
    if (oldWs) {
      oldWs.onclose = null;
      oldWs.onerror = null;
      oldWs.onmessage = null;
      oldWs.onopen = null;
      try { oldWs.close(1000, 'stale reconnect'); } catch { /* 이미 닫힌 연결 */ }
    }
    this.ws = null;
    this._stopStaleCheck();
    this._scheduleReconnect();
  }

  _setStatus(status) {
    this.status = status;
    if (this.onStatusChange) this.onStatusChange(status);
  }

  /** 현재 WebSocket 연결 URL 반환 (디버그용) */
  getUrl() { return this._lastUrl; }
}
