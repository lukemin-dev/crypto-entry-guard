/**
 * Crypto Entry Guard — Utility Functions
 * NaN/null 방어 처리 포함
 */

/**
 * 가격 포맷 (소수점 자리수 자동 조정)
 * NaN/null → '—'
 */
export function fmtPrice(price) {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  if (price >= 10000)  return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1000)   return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 100)    return price.toFixed(3);
  if (price >= 1)      return price.toFixed(4);
  if (price >= 0.01)   return price.toFixed(5);
  return price.toFixed(6);
}

/**
 * 퍼센트 포맷 (+/-%)
 * NaN/null → '—'
 */
export function fmtPct(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

/**
 * 남은 시간 포맷 (ms → MM:SS)
 */
export function fmtTimeLeft(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * 현재 시간 포맷 (HH:MM:SS)
 */
export function fmtTime(date = new Date()) {
  try {
    return date.toLocaleTimeString('ko-KR', {
      hour:   '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '--:--:--';
  }
}

/**
 * Direction 한국어 레이블
 */
export function directionLabel(dir) {
  const map = {
    LONG_DOMINANT:  '롱 우세',
    SHORT_DOMINANT: '숏 우세',
    NEUTRAL:        '중립',
  };
  return map[dir] ?? '—';
}

/**
 * Entry 한국어 레이블
 */
export function entryLabel(entry) {
  const map = {
    AVAILABLE:  '진입 가능',
    WAIT:       '대기',
    CHASE_RISK: '추격 금지',
    BLOCKED:    '진입 금지',
  };
  return map[entry] ?? '—';
}

/**
 * Strategy 한국어 레이블
 */
export function strategyLabel(strategy) {
  const map = {
    WAIT_PULLBACK:   '눌림 대기',
    WAIT_BREAKOUT:   '돌파 확인',
    WAIT_REVERSAL:   '반등 확인',
    GRID_SUITABLE:   '그리드 가능',
    WATCH:           '관망',
  };
  return map[strategy] ?? '—';
}

/**
 * EMA 정렬 상태 한국어 레이블 (이모지 포함)
 */
export function alignmentLabel(alignment) {
  const map = {
    bullish: '상승정렬 ✅',
    bearish: '하락정렬 🔴',
    neutral: '혼조 ⚠️',
  };
  return map[alignment] ?? '계산 대기 중';
}

/**
 * 거래량 약식 표기
 */
export function fmtVolume(vol) {
  if (!vol || !Number.isFinite(vol)) return '—';
  if (vol >= 1e9) return `${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(2)}K`;
  return vol.toFixed(2);
}
