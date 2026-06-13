/**
 * Crypto Entry Guard — popup.js
 * 진입 검증 및 리스크 확인 도구. 실제 주문 기능 없음.
 */

import { fetchKlines, fetchMarkPrice, fetchUsdtPerpSymbols, getOpenInterest, getOrderBook } from './src/binanceApi.js';
import { BinanceWsManager }  from './src/binanceWs.js';
import { runSignalEngine }   from './src/signalEngine.js';
import { analyzeFundingRate, analyzeOI } from './src/marketSentiment.js';
import { calcGridSuitability, getStrategyPriority } from './src/gridEngine.js';
import { calcLeverageRisk } from './src/leverageEngine.js';
import { analyzeOrderBook } from './src/orderBookEngine.js';
import { extractBaseSymbol, fetchUpbitPrice, fetchBithumbPrice } from './src/exchangeApi.js';
import { calcPremium } from './src/exchangePremium.js';
import { generateShareText } from './src/shareSummary.js';
import { fetchUsdtKrwRate } from './src/exchangeRate.js';
import {
  fmtPrice, fmtPct, fmtTimeLeft, fmtTime,
  directionLabel, entryLabel, strategyLabel, alignmentLabel,
} from './src/utils.js';

// ── 상태 ────────────────────────────────────────────────
const state = {
  symbol: '',
  candles: { '15m': [], '1h': [], '4h': [] },
  btcCandles: { '1h': [], '4h': [] },
  currentPrice: null,
  fundingRate: null,
  currentOI: null,
  orderBookData: null,
  upbitPrice: null,
  bithumbPrice: null,
  usdtKrwRate: null,
  lastUpdate: null,
  wsStatus: 'disconnected',
  analysisResult: null,
  symbols: [],
  timerInterval: null,
  reanalysisTimer: null,
};

const ws = new BinanceWsManager();

// ── DOM 참조 ────────────────────────────────────────────
const $ = id => document.getElementById(id);

const el = {
  symbolInput:    $('symbol-input'),
  clearBtn:       $('clear-btn'),
  analyzeBtn:     $('analyze-btn'),
  suggestions:    $('symbol-suggestions'),
  errorMsg:       $('error-msg'),
  loadingOverlay: $('loading-overlay'),
  loadingText:    $('loading-text'),
  emptyState:     $('empty-state'),
  analysisResult: $('analysis-result'),
  themeToggle:    $('theme-toggle'),

  // Hero 영역
  heroPrice:       $('hero-price'),
  heroSymbol:      $('hero-symbol'),
  heroKrw:         $('hero-krw'),
  heroEntryStatus: $('hero-entry-status'),
  heroDirection:   $('hero-direction'),
  heroStrategy:    $('hero-strategy'),
  heroSignalType:  $('hero-signal-type'),
  heroReason:      $('hero-reason'),

  // 판단 영역
  longScore:       $('long-score'),
  shortScore:      $('short-score'),
  longBar:         $('long-bar'),
  shortBar:        $('short-bar'),
  blockersBody:    $('blockers-body'),

  // 리스크 관리
  riEntry:    $('ri-entry'),
  riSl:       $('ri-sl'),
  riSlPct:    $('ri-sl-pct'),
  riTp1:      $('ri-tp1'),
  riTp1Pct:   $('ri-tp1-pct'),
  riTp2:      $('ri-tp2'),
  riTp2Pct:   $('ri-tp2-pct'),
  rrBadge:    $('rr-badge'),
  rrValue:    $('rr-value'),

  // 레버리지 위험 (Table tbody)
  levMaxVal: $('lev-max-val'),
  levTbody:  $('lev-tbody'),
  pnlTbody:  $('pnl-tbody'),

  // 보조 지표 (Compact Grid)
  miniFunding:     $('mini-funding'),
  miniOi:          $('mini-oi'),
  miniObPressure:  $('mini-ob-pressure'),
  miniObSpread:    $('mini-ob-spread'),
  miniGridScore:   $('mini-grid-score'),
  miniGridRange:   $('mini-grid-range'),
  miniPremium:     $('mini-premium'),
  miniPremiumGap:  $('mini-premium-gap'),
  miniBtcPrice:    $('mini-btc-price'),
  miniBtcTrend:    $('mini-btc-trend'),

  // Footer & Share
  shareBtn: $('share-btn'),
  wsBadge: $('ws-badge'),
  lastUpdate: $('last-update-text'),
  candleTimer: $('candle-timer'),
};

// ── 초기화 ───────────────────────────────────────────────
async function init() {
  // 이벤트 리스너 먼저 등록
  el.analyzeBtn.addEventListener('click', onAnalyze);
  el.symbolInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); onAnalyze(); }
    if (e.key === 'Escape') hideSuggestions();
    if (e.key === 'ArrowDown') { e.preventDefault(); navigateSuggestion(1); }
    if (e.key === 'ArrowUp')   { e.preventDefault(); navigateSuggestion(-1); }
  });
  el.symbolInput.addEventListener('input', onSymbolInput);
  el.clearBtn.addEventListener('click', () => {
    el.symbolInput.value = '';
    hideSuggestions();
    showEmpty();
  });
  el.shareBtn.addEventListener('click', onShare);

  // WebSocket 콜백
  ws.onStatusChange = onWsStatus;
  ws.onKlineUpdate  = onKlineUpdate;
  ws.onMarkPrice    = onMarkPrice;
  // Theme toggle handling
  el.themeToggle.addEventListener('click', toggleTheme);
  // Apply saved theme on init
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme) {
    document.body.dataset.theme = savedTheme;
    updateThemeToggleIcon(savedTheme);
  } else {
    document.body.dataset.theme = 'dark';
    updateThemeToggleIcon('dark');
  }
// duplicate ws.onMarkPrice assignment removed

  // 캔들 타이머 시작
  startCandleTimer();

  // 심볼 목록 로드 (비동기, UI 블록 없음)
  loadSymbolList();

  // 저장된 심볼이 있으면 자동으로 재분석
  // (팝업 닫았다 다시 열 때 마지막 분석 심볼 복원)
  try {
    const saved = await chrome.storage.local.get(['lastSymbol']);
    if (saved.lastSymbol) {
      el.symbolInput.value = saved.lastSymbol;
      console.log('[popup] 마지막 심볼 복원:', saved.lastSymbol, '— 자동 재분석 시작');
      // 약간 딜레이 후 자동 분석 (심볼 목록 로드 병렬 실행 고려)
      setTimeout(() => onAnalyze(), 200);
    } else {
      showEmpty();
    }
  } catch (e) {
    console.warn('[popup] storage 읽기 실패:', e.message);
    showEmpty();
  }
}

// ── 심볼 목록 로드 ───────────────────────────────────────
async function loadSymbolList() {
  try {
    const symbols = await fetchUsdtPerpSymbols();
    state.symbols = symbols;
  } catch (e) {
    console.warn('[popup] 심볼 목록 로드 실패 (fallback 사용):', e.message);
    state.symbols = [
      'BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT',
      'ADAUSDT','DOGEUSDT','AVAXUSDT','DOTUSDT','LINKUSDT',
      'LTCUSDT','MATICUSDT','UNIUSDT','ATOMUSDT','NEARUSDT',
    ];
  }
}

// ── 심볼 입력 자동완성 ──────────────────────────────────
function onSymbolInput() {
  const query = el.symbolInput.value.trim().toUpperCase();
  if (query.length < 2 || state.symbols.length === 0) {
    hideSuggestions();
    return;
  }
  const matches = state.symbols.filter(s => s.startsWith(query)).slice(0, 8);
  if (matches.length === 0) { hideSuggestions(); return; }

  el.suggestions.innerHTML = matches
    .map(s => `<div class="suggestion-item" data-symbol="${s}">${s}</div>`)
    .join('');
  el.suggestions.classList.add('visible');

  el.suggestions.querySelectorAll('.suggestion-item').forEach(item => {
    item.addEventListener('click', () => {
      el.symbolInput.value = item.dataset.symbol;
      hideSuggestions();
      onAnalyze();
    });
  });
}

function navigateSuggestion(dir) {
  const items = [...el.suggestions.querySelectorAll('.suggestion-item')];
  if (!items.length) return;
  const currentIdx = items.findIndex(i => i.classList.contains('selected'));
  let nextIdx = currentIdx + dir;
  if (nextIdx < 0) nextIdx = items.length - 1;
  if (nextIdx >= items.length) nextIdx = 0;
  items.forEach(i => i.classList.remove('selected'));
  items[nextIdx].classList.add('selected');
  el.symbolInput.value = items[nextIdx].dataset.symbol;
}

function hideSuggestions() {
  el.suggestions.classList.remove('visible');
  el.suggestions.innerHTML = '';
}

// ── 분석 시작 ───────────────────────────────────────────
async function onAnalyze() {
  const sym = el.symbolInput.value.trim().toUpperCase();
  if (!sym) { showError('심볼을 입력하세요.'); return; }
  if (!/^[A-Z]{2,20}$/.test(sym)) {
    showError('올바른 심볼 형식을 입력하세요. (예: BTCUSDT)');
    return;
  }

  hideSuggestions();
  clearError();
  el.analyzeBtn.disabled = true;
  showLoading('데이터 로딩 중...');

  // 이전 구독/타이머 정리
  ws.unsubscribe();
  if (state.reanalysisTimer) {
    clearInterval(state.reanalysisTimer);
    state.reanalysisTimer = null;
  }

  // 상태 초기화
  state.symbol = sym;
  state.candles     = { '15m': [], '1h': [], '4h': [] };
  state.btcCandles  = { '1h': [], '4h': [] };
  state.currentPrice = null;
  state.analysisResult = null;

  chrome.storage.local.set({ lastSymbol: sym }).catch(() => {});

  try {
    // ── REST 캔들 로드 ──────────────────────────────────
    setLoading(`${sym} 15m 캔들 로딩 중...`);
    state.candles['15m'] = await fetchKlines(sym, '15m', 200);

    setLoading(`${sym} 1h 캔들 로딩 중...`);
    state.candles['1h']  = await fetchKlines(sym, '1h',  200);

    setLoading(`${sym} 4h 캔들 로딩 중...`);
    state.candles['4h']  = await fetchKlines(sym, '4h',  200);

    // BTC 시장 필터 (BTC 자신이 아닐 때만 별도 로드)
    if (sym !== 'BTCUSDT') {
      setLoading('BTCUSDT 필터 데이터 로딩 중...');
      state.btcCandles['1h'] = await fetchKlines('BTCUSDT', '1h', 200);
      state.btcCandles['4h'] = await fetchKlines('BTCUSDT', '4h', 200);
    } else {
      state.btcCandles['1h'] = state.candles['1h'];
      state.btcCandles['4h'] = state.candles['4h'];
    }

    // ── 현재가 및 시장 심리/프리미엄 조회 ───────────────────────
    setLoading('현재가 및 시장 심리 조회 중...');
    try {
      const baseSym = extractBaseSymbol(sym);
      const [mp, oi, ob, krwRate, upPrice, bhPrice] = await Promise.all([
        fetchMarkPrice(sym).catch(() => null),
        getOpenInterest(sym).catch(() => null),
        getOrderBook(sym, 50).catch(() => null),
        fetchUsdtKrwRate().catch(() => null),
        fetchUpbitPrice(baseSym).catch(() => null),
        fetchBithumbPrice(baseSym).catch(() => null)
      ]);
      
      if (mp) {
        state.currentPrice = mp.price;
        state.fundingRate = mp.fundingRate;
      } else {
        const last = state.candles['15m'].at(-1);
        if (last) state.currentPrice = last.close;
      }
      state.currentOI = oi;
      state.orderBookData = ob;
      state.upbitPrice = upPrice;
      state.bithumbPrice = bhPrice;
      if (krwRate) state.usdtKrwRate = krwRate;
    } catch (e) {
      console.warn('[popup] 추가 데이터 조회 일부 실패:', e.message);
    }

    // ── 최초 분석 ────────────────────────────────────────
    runAnalysis();

    // ── WebSocket 구독 ────────────────────────────────────
    setLoading('WebSocket 연결 중...');
    ws.subscribe(sym);
    console.log('[popup] WS 구독 URL:', ws.getUrl());

    // 60초마다 재분석 (1h/4h 캔들은 REST로만 갱신)
    state.reanalysisTimer = setInterval(runAnalysis, 60_000);

    hideLoading();
    showResult();

  } catch (err) {
    console.error('[popup] 분석 실패:', err);
    hideLoading();
    showError(classifyError(err));
    showEmpty();
  } finally {
    el.analyzeBtn.disabled = false;
  }
}

/**
 * API 에러 분류 — 한국 IP 차단 등 구분
 */
function classifyError(err) {
  const msg = err.message || String(err);
  if (msg.includes('451') || msg.includes('403')) {
    return `네트워크/API 접근 제한 가능성: 접속이 차단되었을 수 있습니다. VPN 등을 확인해주세요.`;
  }
  if (msg.toLowerCase().includes('failed to fetch') || msg.toLowerCase().includes('network')) {
    return '네트워크 오류: 연결 상태를 확인하거나 API 접근이 제한되었을 수 있습니다.';
  }
  if (msg.includes('HTTP 404')) {
    return `데이터 부족: 올바른 USDT 선물 심볼인지 확인하세요.`;
  }
  return `데이터 부족: API 연결 상태를 확인해주세요.`;
}

// ── 분석 실행 ───────────────────────────────────────────
function runAnalysis() {
  if (!state.candles['15m'].length || !state.candles['1h'].length) return;

  let result;
  try {
    result = runSignalEngine({
      candles15m:   state.candles['15m'],
      candles1h:    state.candles['1h'],
      candles4h:    state.candles['4h'],
      btcCandles1h: state.btcCandles['1h'],
      btcCandles4h: state.btcCandles['4h'],
    });
  } catch (e) {
    console.error('[popup] signalEngine 오류:', e);
    showError(`분석 오류: ${e.message}`);
    return;
  }

  if (result.error) {
    showError(result.error);
    return;
  }

  // ── v0.2 추가 분석 모듈 실행 ────────────────────────
  const fundingAnalysis = analyzeFundingRate(state.fundingRate);
  
  // 현재 OI는 가져왔지만 과거 데이터 비교는 폴링을 위해 이번 버전에서는 현재값만 표시
  const oiAnalysis = analyzeOI(state.currentOI, 0, 0); 
  
  const obAnalysis = analyzeOrderBook(state.orderBookData);

  const ind15m = result.indicators?.['15m'] || {};
  const atrValue = ind15m.atr || result.atr || result.atr14 || result.volatility?.atr || null;

  const gridAnalysis = calcGridSuitability({
    ind15m: ind15m,
    ind1h: result.indicators?.['1h'],
    currentPrice: state.currentPrice,
    longScore: result.longScore,
    shortScore: result.shortScore,
    entry: result.entry,
    atr15m: atrValue,
    candles15m: state.candles['15m'],
    pivotHigh: ind15m.pivotHigh || result.pivotHigh,
    pivotLow: ind15m.pivotLow || result.pivotLow,
    support: ind15m.support || result.support,
    resistance: ind15m.resistance || result.resistance
  });

  console.log('[Leverage Input]', {
    currentPrice: state.currentPrice,
    entryPrice: result.entryPrice,
    stopLossPrice: result.stopLoss || result.risk?.stop,
    atr: atrValue,
    candles15mLength: state.candles['15m']?.length,
    firstCandle: state.candles['15m']?.[0],
    lastCandle: state.candles['15m']?.[state.candles['15m']?.length - 1],
    risk: result.risk,
    signalResult: result
  });

  const priorityAnalysis = getStrategyPriority({
    longScore: result.longScore,
    shortScore: result.shortScore,
    entry: result.entry,
    gridScore: gridAnalysis.score,
    pressure: obAnalysis.pressure
  });
  
  const premiumAnalysis = calcPremium(state.upbitPrice, state.bithumbPrice, state.currentPrice, state.usdtKrwRate);

  const leverageAnalysis = calcLeverageRisk(
    state.currentPrice,
    atrValue,
    result.stopLoss || result.risk?.stop,
    state.candles['15m'],
    result.entryPrice,
    result.tp1,
    result.tp2,
    result.direction
  );

  result.extras = {
    funding: fundingAnalysis,
    oi: oiAnalysis,
    ob: obAnalysis,
    grid: gridAnalysis,
    priority: priorityAnalysis,
    premium: premiumAnalysis,
    leverage: leverageAnalysis
  };

  clearError();
  state.analysisResult = result;
  state.lastUpdate = new Date();
  renderResult(result);
}

// ── 공유하기 ─────────────────────────────────────────────
function onShare() {
  if (!state.analysisResult) return;
  const r = state.analysisResult;
  const ex = r.extras;
  
  const text = generateShareText({
    symbol: state.symbol,
    direction: directionLabel(r.direction),
    entry: entryLabel(r.entry),
    strategy: strategyLabel(r.strategy),
    longScore: r.longScore ?? 0,
    shortScore: r.shortScore ?? 0,
    gridScore: ex.grid.score ?? 0,
    fundingStatus: ex.funding.status,
    oiInterpretation: ex.oi.interpretation,
    obPressure: ex.ob.pressure,
    premium: ex.premium,
    rrRatio: r.rr ? `1:${r.rr.toFixed(2)}` : 'N/A',
    blockers: r.blockers
  });

  navigator.clipboard.writeText(text).then(() => {
    const orig = el.shareBtn.innerHTML;
    el.shareBtn.innerHTML = '✅ 클립보드에 복사되었습니다!';
    setTimeout(() => { el.shareBtn.innerHTML = orig; }, 2000);
  }).catch(() => {
    alert('클립보드 복사에 실패했습니다.');
  });
}

// ── UI 렌더링 ────────────────────────────────────────────
function renderResult(r) {
  if (!r) return;

  // 1. Hero 영역 렌더링
  el.heroPrice.textContent = state.currentPrice ? fmtPrice(state.currentPrice) : '대기 중';
  el.heroSymbol.textContent = state.symbol;
  if (state.currentPrice && state.usdtKrwRate) {
    const krwValue = Math.floor(state.currentPrice * state.usdtKrwRate);
    el.heroKrw.textContent = `약 ₩${krwValue.toLocaleString()}`;
  } else {
    el.heroKrw.textContent = '';
  }

  const entryText = entryLabel(r.entry);
  el.heroEntryStatus.textContent = entryText;
  el.heroEntryStatus.className = 'status-pill';
  if (r.entry === 'AVAILABLE') el.heroEntryStatus.classList.add('good');
  else if (r.entry === 'WAIT' || r.entry === 'CHASE_RISK') el.heroEntryStatus.classList.add('caution');
  else el.heroEntryStatus.classList.add('danger');

  el.heroDirection.textContent = `${directionLabel(r.direction)}`;
  el.heroStrategy.textContent = strategyLabel(r.strategy);
  el.heroSignalType.textContent = r.signalType === 'CONFIRMED' ? 'Confirmed' : 'Preview';
  
  // 핵심 이유 1개만 (Hero 영역)
  if (r.blockers && r.blockers.length > 0) {
    el.heroReason.textContent = escapeHtml(r.blockers[0]);
    el.heroReason.style.display = 'block';
  } else if (r.extras && r.extras.priority && r.extras.priority.reason) {
    el.heroReason.textContent = escapeHtml(r.extras.priority.reason);
    el.heroReason.style.display = 'block';
  } else {
    el.heroReason.style.display = 'none';
  }

  // 2. 방향성 및 진입 사유
  el.longScore.textContent  = Number.isFinite(r.longScore)  ? `${r.longScore}`  : '—';
  el.shortScore.textContent = Number.isFinite(r.shortScore) ? `${r.shortScore}` : '—';
  setTimeout(() => {
    el.longBar.style.width  = `${r.longScore ?? 0}%`;
    el.shortBar.style.width = `${r.shortScore ?? 0}%`;
  }, 50);
  
  if (r.blockers && r.blockers.length > 0) {
    el.blockersBody.innerHTML = r.blockers.map((b, i) => `
      <div class="blocker-item">
        <span class="blocker-num">${String(i + 1).padStart(2, '0')}</span>
        <span>${escapeHtml(b)}</span>
      </div>
    `).join('');
  } else {
    el.blockersBody.innerHTML = '<div style="color:var(--green); font-size:12px; font-weight:600; padding:4px;">✅ 제동 사유 없음</div>';
  }

  // 3. 리스크 관리
  const ep = r.entryPrice; const sl = r.stopLoss; const tp1 = r.tp1; const tp2 = r.tp2; const rr = r.rr;
  el.riEntry.textContent  = ep  ? fmtPrice(ep)  : '—';
  el.riSl.textContent     = sl  ? fmtPrice(sl)  : '—';
  el.riTp1.textContent    = tp1 ? fmtPrice(tp1) : '—';
  el.riTp2.textContent    = tp2 ? fmtPrice(tp2) : '—';

  el.riSlPct.textContent  = (ep && sl)  ? fmtPct((sl  - ep) / ep * 100) : '—';
  el.riTp1Pct.textContent = (ep && tp1) ? fmtPct((tp1 - ep) / ep * 100) : '—';
  el.riTp2Pct.textContent = (ep && tp2) ? fmtPct((tp2 - ep) / ep * 100) : '—';

  el.rrValue.textContent = Number.isFinite(rr) ? `${rr.toFixed(2)}` : '—';

  // 4. 레버리지 및 손익 (Table 렌더링)
  const lv = r.extras?.leverage;
  if (lv && lv.status !== 'insufficient') {
    el.levMaxVal.textContent = `${lv.recommendedMaxLeverage}x`;
    
    // Leverage Table
    el.levTbody.innerHTML = lv.riskLevels.map(t => {
      let stClass = 'safe';
      if (t.status === 'danger') stClass = 'danger';
      else if (t.status === 'caution') stClass = 'caution';
      
      return `
        <tr>
          <td>${t.leverage}x</td>
          <td class="status-txt ${stClass}" style="text-align:center;">${t.label}</td>
          <td>${t.liquidationDistancePercent ? t.liquidationDistancePercent.toFixed(1)+'%' : '—'}</td>
          <td>${t.holdingTime || '—'}</td>
        </tr>
      `;
    }).join('');

    // PnL Table
    if (lv.expectedPnL && lv.expectedPnL.valid) {
      const tiers = lv.expectedPnL.tiers;
      el.pnlTbody.innerHTML = [10, 20, 50].map(lev => {
        const t = tiers[`x${lev}`];
        const fmt = (v) => v !== null ? (v > 0 ? `<span style="color:var(--green)">+${v.toFixed(1)}%</span>` : `<span style="color:var(--red)">${v.toFixed(1)}%</span>`) : '—';
        return `
          <tr>
            <td>${lev}x</td>
            <td>${fmt(t.sl)}</td>
            <td>${fmt(t.tp1)}</td>
            <td>${fmt(t.tp2)}</td>
          </tr>
        `;
      }).join('');
    } else {
      el.pnlTbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">데이터 없음</td></tr>';
    }
  } else {
    el.levMaxVal.textContent = '—';
    el.levTbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">데이터 부족</td></tr>';
    el.pnlTbody.innerHTML = '';
  }

  // 5. 보조 지표 (Compact Grid)
  const ex = r.extras;
  if (ex) {
    el.miniFunding.textContent = ex.funding.pct;
    el.miniOi.textContent = ex.oi.changeRate;
    
    el.miniObPressure.textContent = ex.ob.pressure;
    el.miniObSpread.textContent = `Spread: ${ex.ob.spread}`;
    
    el.miniGridScore.textContent = typeof ex.grid.score === 'number' ? `${ex.grid.score}/100` : '—';
    el.miniGridRange.textContent = ex.grid.lowerRange ? `${fmtPrice(ex.grid.lowerRange)} ~ ${fmtPrice(ex.grid.upperRange)}` : '—';

    if (ex.premium) {
      el.miniPremium.textContent = ex.premium.upbitKrw ? `₩${ex.premium.upbitKrw.toLocaleString()}` : '—';
      if (ex.premium.upbitPremium !== null) {
        el.miniPremiumGap.textContent = `Premium: ${ex.premium.upbitPremium > 0 ? '+' : ''}${ex.premium.upbitPremium.toFixed(2)}%`;
      } else {
        el.miniPremiumGap.textContent = '—';
      }
    }
  }

  const bf = r.btcFilter;
  if (bf) {
    el.miniBtcPrice.textContent = bf.close4h ? `$${fmtPrice(bf.close4h)}` : '—';
    el.miniBtcTrend.textContent = alignmentLabel(bf.trend4h);
    el.miniBtcTrend.className = `mini-val ${bf.trend4h === 'bullish' ? 'long-color' : bf.trend4h === 'bearish' ? 'short-color' : ''}`;
  }

  // 업데이트 시간
  el.lastUpdate.textContent = state.lastUpdate ? fmtTime(state.lastUpdate) : '—';
}

function renderBlockers(blockers) {
  if (!blockers || blockers.length === 0) {
    el.blockersCard.style.display = 'none';
  } else {
    el.blockersCard.style.display = 'block';
    let html = '';
    const top3 = blockers.slice(0, 3);
    top3.forEach((b, i) => {
      html += `<div class="blocker-item" style="color:var(--accent-red); margin-bottom:4px;">${i + 1}. ${escapeHtml(b)}</div>`;
    });
    
    if (blockers.length > 3) {
      const rest = blockers.slice(3).map((b, i) => `<div class="blocker-item" style="color:var(--accent-red); margin-bottom:4px;">${i + 4}. ${escapeHtml(b)}</div>`).join('');
      html += `<div id="blockers-more" style="display:none; margin-top:4px;">${rest}</div>`;
      html += `<div id="blockers-toggle" style="color:var(--text-muted); cursor:pointer; font-size:11px; margin-top:4px; text-decoration:underline;">[더보기]</div>`;
    }
    el.blockersBody.innerHTML = html;
    
    const toggle = document.getElementById('blockers-toggle');
    if (toggle) {
      toggle.addEventListener('click', (e) => {
        const m = document.getElementById('blockers-more');
        if (m.style.display === 'none') {
          m.style.display = 'block';
          e.target.textContent = '[접기]';
        } else {
          m.style.display = 'none';
          e.target.textContent = '[더보기]';
        }
      });
    }
  }
}

function renderBreakdown(breakdown) {
  if (!breakdown || !breakdown.length) return;
  const rows = breakdown.map(item => `
    <div class="breakdown-row">
      <span class="bd-label">${escapeHtml(item.label)}</span>
      <span class="bd-long">${item.long ?? '—'}</span>
      <span class="bd-short">${item.short ?? '—'}</span>
    </div>
    ${item.note ? `<div class="breakdown-note">${escapeHtml(item.note)}</div>` : ''}
  `).join('');

  el.breakdownTable.innerHTML = `
    <div class="breakdown-header-row">
      <span>항목</span><span>롱</span><span>숏</span>
    </div>
    ${rows}
  `;
}

function toggleBreakdown() {
  const visible = el.breakdownTable.classList.toggle('visible');
  el.breakdownIcon.textContent = visible ? '▴' : '▾';
  el.breakdownLabel.textContent = visible ? '항목별 점수 분해 닫기' : '항목별 점수 분해 보기';
}

// Theme toggle functions
function toggleTheme() {
  const current = document.body.dataset.theme;
  const newTheme = current === 'dark' ? 'light' : 'dark';
  document.body.dataset.theme = newTheme;
  localStorage.setItem('theme', newTheme);
  updateThemeToggleIcon(newTheme);
}

function updateThemeToggleIcon(theme) {
  const btn = el.themeToggle;
  if (!btn) return;
  btn.textContent = theme === 'dark' ? '🌙' : '☀️';
  btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
}

// ── XSS 방어 ────────────────────────────────────────────
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── WebSocket 콜백 ───────────────────────────────────────
function onWsStatus(status) {
  state.wsStatus = status;
  if (!el.wsBadge) return;
  
  if (status === 'connected') {
    el.wsBadge.className = 'data-badge live';
    el.wsBadge.innerHTML = '<i></i>Live';
  } else if (status === 'disconnected') {
    el.wsBadge.className = 'data-badge partial';
    el.wsBadge.innerHTML = '<i style="background:var(--red);"></i>Down';
  } else {
    el.wsBadge.className = 'data-badge partial';
    el.wsBadge.innerHTML = '<i></i>Reconn';
  }
}

function onKlineUpdate(symbol, interval, kline) {
  state.lastUpdate = new Date();
  if (el.lastUpdate) el.lastUpdate.textContent = fmtTime(state.lastUpdate);

  // v0.1: WS는 선택 심볼의 15m + markPrice만 구독
  // 따라서 수신 가능한 kline은 isMySym && interval === '15m' 뿐
  const isMySym = symbol === state.symbol;
  if (!isMySym || !state.candles[interval]) return;

  updateCandleBuffer(state.candles[interval], kline);

  // 15m 캔들 업데이트 시 재분석
  if (interval === '15m') {
    runAnalysis();
  }
}

function onMarkPrice(symbol, price) {
  if (symbol !== state.symbol) return;
  if (!Number.isFinite(price)) return;
  state.currentPrice = price;
  if (el.heroPrice) el.heroPrice.textContent = fmtPrice(price);
  
  // 환율 실시간 반영
  if (state.usdtKrwRate && el.heroKrw) {
    const krwValue = Math.floor(price * state.usdtKrwRate);
    el.heroKrw.textContent = `약 ₩${krwValue.toLocaleString()}`;
  }
  
  state.lastUpdate = new Date();
  if (el.lastUpdate) el.lastUpdate.textContent = fmtTime(state.lastUpdate);
}

/**
 * 캔들 버퍼 업데이트
 * - 같은 openTime → 덮어쓰기 (진행 중인 캔들 업데이트)
 * - 새 openTime   → 추가 (새 캔들 시작)
 */
function updateCandleBuffer(buffer, kline) {
  if (!buffer || !buffer.length) return;
  const last = buffer[buffer.length - 1];
  if (last.openTime === kline.openTime) {
    buffer[buffer.length - 1] = kline;
  } else if (kline.openTime > last.openTime) {
    // 이전 캔들을 confirmed로 마크
    buffer[buffer.length - 1] = { ...last, isClosed: true };
    buffer.push(kline);
    if (buffer.length > 250) buffer.shift();
  }
}

// ── 캔들 타이머 ─────────────────────────────────────────
function startCandleTimer() {
  if (state.timerInterval) clearInterval(state.timerInterval);
  state.timerInterval = setInterval(() => {
    if (!el.candleTimer) return;
    if (!state.candles['15m'].length) {
      el.candleTimer.textContent = '—';
      return;
    }
    const last = state.candles['15m'].at(-1);
    if (!last) { el.candleTimer.textContent = '—'; return; }
    const ms = last.closeTime - Date.now();
    el.candleTimer.textContent = ms > 0 ? fmtTimeLeft(ms) : '마감 대기';

    // 캔들 마감 직후 재분석 (한 번만)
    if (ms <= 0 && ms > -3000) {
      setTimeout(() => {
        if (state.symbol) runAnalysis();
      }, 2000);
    }
  }, 1000);
}

// ── 화면 상태 제어 ──────────────────────────────────────
function setLoading(msg) {
  if (el.loadingText) el.loadingText.textContent = msg;
}

function showLoading(msg = '로딩 중...') {
  if (el.loadingText) el.loadingText.textContent = msg;
  el.loadingOverlay.classList.add('visible');
  el.emptyState.style.display    = 'none';
  el.analysisResult.style.display = 'none';
  clearError();
}

function hideLoading() {
  el.loadingOverlay.classList.remove('visible');
}

function showEmpty() {
  el.emptyState.style.display    = 'flex';
  el.analysisResult.style.display = 'none';
  hideLoading();
}

function showResult() {
  el.emptyState.style.display          = 'none';
  el.analysisResult.style.display      = 'flex';
  el.analysisResult.style.flexDirection = 'column';
  el.analysisResult.style.gap          = '10px';
}

function showError(msg) {
  el.errorMsg.textContent = `⚠️ ${msg}`;
  el.errorMsg.classList.add('visible');
}

function clearError() {
  el.errorMsg.textContent = '';
  el.errorMsg.classList.remove('visible');
}

// ── 시작 ─────────────────────────────────────────────────
init();
