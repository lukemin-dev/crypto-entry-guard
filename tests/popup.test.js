import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calcAllIndicators } from '../src/indicators.js';
import { calcLeverageRisk } from '../src/leverageEngine.js';
import { openPopup } from './fakePopup.js';
import { stepCandles } from './sample.js';

const market = (moves, options = {}) => ({
  '15m': stepCandles(moves, options),
  '1h': stepCandles(moves, { minutes: 60 }),
  '4h': stepCandles(moves, { minutes: 240 }),
});
const RISING = market([1, 1, -1]);
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('popup.js가 찾는 요소는 모두 popup.html에 있다', () => {
  const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const ids = new Set([...read('popup.html').matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const wanted = [...read('popup.js').matchAll(/(?:\$|getElementById)\('([^']+)'\)/g)].map(m => m[1]);
  assert.ok(wanted.length > 0);
  assert.deepEqual(wanted.filter(id => !ids.has(id)), []);
});

test('진입 신호가 나오면 수량 계산기가 "계산 대기 중"에서 계산한 값으로 바뀐다', async (t) => {
  const popup = await openPopup(t, { klines: RISING });
  await popup.analyze('ETHUSDT');
  assert.match(popup.el('hero-action-title').textContent, /BUY LONG/);
  assert.notEqual(popup.el('position-sizer-card').style.display, 'none');

  // 1000달러의 2%인 20달러까지 잃을 수 있다. 손절 폭이 0.3이므로 수량은 20 / (0.3 / 진입가)달러다.
  const entry = RISING['15m'].at(-1).close;
  const size = 20 / (0.3 / entry);
  const result = () => text(popup.el('ps-result').innerHTML);
  assert.equal(result(), `감당할 손실금액: -$20.00 진입 수량 (Position Size): $${size.toFixed(2)} 최소 요구 레버리지: ${Math.ceil(size / 1000)}x`);

  popup.el('ps-capital').value = '500';
  popup.el('ps-capital').fire('input');
  assert.match(result(), /-\$10\.00/);
});

test('진입 신호가 아니면 수량을 계산하지 않는다', async (t) => {
  const popup = await openPopup(t, { klines: market([1, -1]) });
  await popup.analyze('ETHUSDT');
  assert.match(popup.el('hero-action-title').textContent, /DO NOT ENTER/);
  assert.equal(popup.el('ps-result').innerHTML, '진입 신호가 나왔을 때만 계산합니다.');
});

test('레버리지 카드와 그리드 점수는 15분 캔들의 실제 지표를 쓴다', async (t) => {
  // 마지막 스무 캔들만 크게 움직여서, 최근 평균으로 대신한 값과 ATR이 다르다.
  const klines = structuredClone(RISING);
  for (const c of klines['15m'].slice(-20)) { c.high += 0.8; c.low -= 0.8; }
  const popup = await openPopup(t, { klines });
  await popup.analyze('ETHUSDT');

  const price = klines['15m'].at(-1).close;
  const { atr } = calcAllIndicators(klines['15m']);
  const want = calcLeverageRisk(price, atr, price - atr * 1.5).recommendedMaxLeverage;
  const guessed = calcLeverageRisk(price, null, price - atr * 1.5, klines['15m']).recommendedMaxLeverage;
  assert.notEqual(want, guessed);
  assert.equal(popup.el('lev-max-val').textContent, `${want}x`);

  // 기본 50, 한쪽 추세 -20, 15분과 1시간 정렬 -10씩, 변동성 1.5% 이하 +10
  assert.equal(popup.el('mini-grid-score').textContent, '20/100');
});

test('공유 글에 레버리지 위험과 전략이 들어간다', async (t) => {
  const popup = await openPopup(t, { klines: RISING });
  await popup.analyze('ETHUSDT');
  await popup.click('share-btn');
  assert.match(popup.copied[0], /TP\/SL 손익\(10x\): 손절 -/);
  assert.doesNotMatch(popup.copied[0], /레버리지 위험: 데이터 부족|전략: —/);
});

test('신호 아래에 그 신호에 맞는 이유를 보여 준다', async (t) => {
  const long = await openPopup(t, { klines: RISING });
  await long.analyze('ETHUSDT');
  assert.equal(long.el('hero-reason').textContent, '명확한 방향성과 진입 가능 상태');

  const chase = await openPopup(t, { klines: { ...RISING, '15m': stepCandles([1, 1, -1], { start: 20, step: 1.2, wick: 0.1 }) } });
  await chase.analyze('ETHUSDT');
  assert.match(chase.el('hero-action-title').textContent, /WAIT/);
  assert.match(chase.el('hero-reason').textContent, /EMA20에서 3% 넘게/);

  const sideways = await openPopup(t, { klines: market([1, -1, 1, 1, -1, -1]) });
  await sideways.analyze('ETHUSDT');
  assert.doesNotMatch(sideways.el('hero-reason').textContent, /&lt;/);
});

test('이름에 숫자가 있는 심볼도 분석한다', async (t) => {
  const popup = await openPopup(t, { klines: RISING });
  await popup.analyze('1000PEPEUSDT');
  assert.equal(popup.el('error-msg').textContent, '');
  assert.equal(popup.el('hero-symbol').textContent, '1000PEPEUSDT');
});

test('펀딩비를 받지 못하면 앞에 본 코인의 값을 남기지 않는다', async (t) => {
  const popup = await openPopup(t, { klines: RISING });
  await popup.analyze('ETHUSDT');
  assert.equal(popup.el('mini-funding').textContent, '0.0100%');
  popup.blocked.push('premiumIndex');
  await popup.analyze('SOLUSDT');
  assert.equal(popup.el('mini-funding').textContent, '—');
});

test('백테스트가 실패하면 이유를 보여 준다', async (t) => {
  const popup = await openPopup(t, { klines: RISING, blocked: ['endTime='] });
  await popup.analyze('ETHUSDT');
  await popup.click('backtest-btn');
  assert.match(popup.el('bt-progress-text').textContent, /백테스트 실패: .*HTTP 451/);
  assert.equal(popup.el('bt-progress').style.display, 'block');
});
