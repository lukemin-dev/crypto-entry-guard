/**
 * popup.js를 브라우저 없이 돌리는 작은 가짜 화면.
 * popup.html에 있는 id만 돌려주므로, 화면에 없는 id를 쓰면 테스트에서 드러난다.
 */
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../popup.html', import.meta.url), 'utf8');

function element(tag = '', text = '') {
  const listeners = {};
  return {
    textContent: text,
    innerHTML: text,
    value: tag.match(/value="([^"]*)"/)?.[1] ?? '',
    style: { display: /display:\s*none/.test(tag) ? 'none' : '' },
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute() {},
    querySelectorAll: () => [],
    appendChild(child) { this.innerHTML += child.innerHTML; },
    addEventListener(type, fn) { listeners[type] = fn; },
    fire: type => listeners[type]?.({}),
  };
}

let opened = 0;

/** klines: { '15m': [...], '1h': [...], '4h': [...] }, blocked: 주소에 이 글자가 있으면 거래소가 거절한다. */
export async function openPopup(t, { klines, blocked = [] }) {
  const elements = {};
  for (const [tag, id, text] of [...html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>([^<]*)/g)]) elements[id] = element(tag, text);

  const store = {};
  const copied = [];
  const replaced = {
    document: { getElementById: id => elements[id] ?? null, createElement: () => element(), body: element() },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { clipboard: { writeText: async text => { copied.push(text); } } },
    chrome: { storage: { local: { get: async () => structuredClone(store), set: async v => { Object.assign(store, structuredClone(v)); } } } },
    WebSocket: class { close() {} },
    fetch: async address => {
      const url = new URL(address);
      if (blocked.some(part => address.includes(part))) return Response.json({}, { status: 451 });
      if (url.pathname.endsWith('/klines')) {
        return Response.json(klines[url.searchParams.get('interval')]
          .map(c => [c.openTime, c.open, c.high, c.low, c.close, c.volume, c.closeTime]));
      }
      if (url.pathname.endsWith('/premiumIndex')) {
        return Response.json({ markPrice: String(klines['15m'].at(-1).close), lastFundingRate: '0.0001', time: 0 });
      }
      return Response.json({}, { status: 404 });
    },
  };
  for (const [name, value] of Object.entries(replaced)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  }
  // 1초, 60초마다 도는 타이머 때문에 테스트가 끝나지 않는 것을 막는다.
  t.mock.method(globalThis, 'setInterval', () => 0);
  for (const level of ['log', 'warn', 'error']) t.mock.method(console, level, () => {});

  await import(`../popup.js?popup=${++opened}`); // 번호를 붙여 매번 새로 불러온다
  const settle = () => new Promise(done => setTimeout(done, 60));
  await settle();

  return {
    el: id => elements[id],
    blocked,
    copied,
    store,
    async analyze(symbol) {
      elements['symbol-input'].value = symbol;
      elements['analyze-btn'].fire('click');
      await settle();
    },
    async click(id) {
      await elements[id].fire('click');
      await settle();
    },
  };
}
