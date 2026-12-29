/**
 * Crypto Entry Guard — Track Record Engine
 * 추천 기록 저장 / 자동 판정 / 적중률 통계
 *
 * 저장소: chrome.storage.local  key = 'trackRecords'
 * 최대 보관: MAX_RECORDS (100건)
 */

const STORAGE_KEY = 'trackRecords';
const MAX_RECORDS = 100;
const EXPIRY_MS   = 24 * 60 * 60 * 1000; // 24시간

// ── 저장소 읽기/쓰기 헬퍼 ──────────────────────────────────
async function _loadRecords() {
  try {
    const data = await chrome.storage.local.get([STORAGE_KEY]);
    const records = Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [];
    // 예전 버전은 방향을 'LONG_DOMINANT'처럼 저장해서 롱도 숏 기준으로 판정했다. 그 기록은 버린다.
    return records.filter(r => r.direction === 'LONG' || r.direction === 'SHORT');
  } catch (e) {
    console.warn('[TrackRecord] storage 읽기 실패:', e.message);
    return [];
  }
}

async function _saveRecords(records) {
  // 최대 건수 제한 — 오래된 것부터 삭제
  while (records.length > MAX_RECORDS) {
    records.shift();
  }
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: records });
  } catch (e) {
    console.warn('[TrackRecord] storage 쓰기 실패:', e.message);
  }
}

// ── 예측 스냅샷 저장 ────────────────────────────────────────
/**
 * entry === 'AVAILABLE' | 'WAIT' | 'CHASE_RISK' 일 때 호출.
 * 같은 심볼의 미판정(result=null) 건이 있으면 중복 저장하지 않음.
 */
export async function saveSignalSnapshot(analysisResult, symbol, currentPrice) {
  if (!analysisResult) return;
  const validEntries = ['AVAILABLE', 'WAIT', 'CHASE_RISK'];
  if (!validEntries.includes(analysisResult.entry)) return;
  if (!symbol) return;

  const records = await _loadRecords();

  // 같은 심볼의 미판정 건이 이미 있으면 저장 스킵
  const hasOpen = records.some(
    r => r.symbol === symbol && r.result === null
  );
  if (hasOpen) {
    console.log('[TrackRecord] 미판정 건 존재 — 중복 저장 스킵:', symbol);
    return;
  }

  const record = {
    id: `${symbol}_${Date.now()}`,
    symbol,
    direction: analysisResult.dominant === 'long' ? 'LONG' : 'SHORT', // 손절가와 익절가를 잡은 방향
    entry: analysisResult.entry,
    entryPrice: currentPrice || analysisResult.entryPrice,
    stopLoss: analysisResult.stopLoss || analysisResult.risk?.stop || null,
    tp1: analysisResult.tp1 || null,
    tp2: analysisResult.tp2 || null,
    longScore: analysisResult.longScore ?? null,
    shortScore: analysisResult.shortScore ?? null,
    createdAt: Date.now(),
    result: null,       // 'WIN' | 'LOSS' | null
    settledAt: null,
    settledPrice: null,
  };

  records.push(record);
  await _saveRecords(records);
  console.log('[TrackRecord] 스냅샷 저장 ✅:', record.id);
}

// ── 미판정 기록 자동 판정 ───────────────────────────────────
/**
 * 현재가로 과거 미판정 기록을 판정한다.
 * - 롱: 현재가 ≥ TP1 → WIN, 현재가 ≤ SL → LOSS
 * - 숏: 현재가 ≤ TP1 → WIN, 현재가 ≥ SL → LOSS
 * - 24시간 초과: 방향 기준 이익이면 WIN, 아니면 LOSS
 */
export async function settleOpenRecords(symbol, currentPrice) {
  if (!currentPrice || !Number.isFinite(currentPrice)) return;

  const records = await _loadRecords();
  let changed = false;

  for (const r of records) {
    if (r.result !== null) continue; // 이미 판정됨
    // symbol이 지정된 경우 해당 심볼만 판정
    if (symbol && r.symbol !== symbol) continue;

    const now = Date.now();
    const elapsed = now - r.createdAt;
    const isLong = r.direction === 'LONG';

    let result = null;

    if (r.tp1 && r.stopLoss) {
      // TP / SL 기반 판정
      if (isLong) {
        if (currentPrice >= r.tp1) result = 'WIN';
        else if (currentPrice <= r.stopLoss) result = 'LOSS';
      } else {
        // SHORT
        if (currentPrice <= r.tp1) result = 'WIN';
        else if (currentPrice >= r.stopLoss) result = 'LOSS';
      }
    }

    // 24시간 만료 판정
    if (!result && elapsed >= EXPIRY_MS) {
      if (isLong) {
        result = currentPrice > r.entryPrice ? 'WIN' : 'LOSS';
      } else {
        result = currentPrice < r.entryPrice ? 'WIN' : 'LOSS';
      }
    }

    if (result) {
      r.result = result;
      r.settledAt = now;
      r.settledPrice = currentPrice;
      changed = true;
      console.log(`[TrackRecord] 판정 완료: ${r.id} → ${result} (가격: ${currentPrice})`);
    }
  }

  if (changed) {
    await _saveRecords(records);
  }
}

// ── 통계 계산 ───────────────────────────────────────────────
/**
 * @returns {{
 *   total: number,
 *   wins: number,
 *   losses: number,
 *   pending: number,
 *   winRate: number|null,
 *   streak: { type: 'WIN'|'LOSS'|null, count: number },
 *   recent: Array<Object>
 * }}
 */
export async function getTrackStats() {
  const records = await _loadRecords();

  const settled = records.filter(r => r.result !== null);
  const wins = settled.filter(r => r.result === 'WIN').length;
  const losses = settled.filter(r => r.result === 'LOSS').length;
  const pending = records.filter(r => r.result === null).length;
  const total = settled.length;

  const winRate = total > 0 ? Math.round((wins / total) * 100) : null;

  // 연속 승/패 (최신 → 과거)
  let streak = { type: null, count: 0 };
  const reversed = [...settled].sort((a, b) => b.settledAt - a.settledAt);
  if (reversed.length > 0) {
    streak.type = reversed[0].result;
    streak.count = 1;
    for (let i = 1; i < reversed.length; i++) {
      if (reversed[i].result === streak.type) {
        streak.count++;
      } else {
        break;
      }
    }
  }

  // 최근 5건 (최신 우선)
  const recent = [...records]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 5);

  return { total, wins, losses, pending, winRate, streak, recent };
}

/**
 * 전체 기록 삭제 (디버그/리셋용)
 */
export async function clearAllRecords() {
  await chrome.storage.local.remove(STORAGE_KEY);
  console.log('[TrackRecord] 전체 기록 삭제됨');
}
