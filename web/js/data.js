/* AI Trader Pro — market data layer for standalone (serverless) mode.
 * Real data: Binance public API (crypto + PAXG as gold proxy), Frankfurter/ECB (forex).
 * Everything else falls back to a deterministic simulation that is ALWAYS flagged `simulated`.
 */
window.Data = (function () {
  const ASSETS = {
    crypto: [
      { symbol: 'BTCUSDT', name: 'بیت‌کوین', display: 'BTC/USDT', kind: 'coin' },
      { symbol: 'ETHUSDT', name: 'اتریوم', display: 'ETH/USDT', kind: 'coin' },
      { symbol: 'SOLUSDT', name: 'سولانا', display: 'SOL/USDT', kind: 'coin' },
      { symbol: 'XRPUSDT', name: 'ریپل', display: 'XRP/USDT', kind: 'coin' },
      { symbol: 'BNBUSDT', name: 'بایننس کوین', display: 'BNB/USDT', kind: 'coin' },
      { symbol: 'ADAUSDT', name: 'کاردانو', display: 'ADA/USDT', kind: 'coin' },
      { symbol: 'DOGEUSDT', name: 'دوج‌کوین', display: 'DOGE/USDT', kind: 'coin' },
    ],
    gold: [
      { symbol: 'GC=F', name: 'طلای جهانی (آینده کامکس)', display: 'XAU/USD', kind: 'futures' },
      { symbol: 'SI=F', name: 'نقره جهانی', display: 'XAG/USD', kind: 'futures' },
      { symbol: 'PL=F', name: 'پلاتین', display: 'XPT/USD', kind: 'futures' },
      { symbol: 'HG=F', name: 'مس', display: 'XCU/USD', kind: 'futures' },
      { symbol: 'PAXGUSDT', name: 'طلای دیجیتال (PAXG، مبتنی بر طلا)', display: 'PAXG/USDT', kind: 'tokenized_gold' },
    ],
    forex: [
      { symbol: 'EURUSD=X', name: 'یورو / دلار آمریکا', display: 'EUR/USD', kind: 'pair' },
      { symbol: 'GBPUSD=X', name: 'پوند / دلار آمریکا', display: 'GBP/USD', kind: 'pair' },
      { symbol: 'USDJPY=X', name: 'دلار آمریکا / ین ژاپن', display: 'USD/JPY', kind: 'pair' },
      { symbol: 'AUDUSD=X', name: 'دلار استرالیا / دلار', display: 'AUD/USD', kind: 'pair' },
      { symbol: 'USDCAD=X', name: 'دلار / دلار کانادا', display: 'USD/CAD', kind: 'pair' },
      { symbol: 'EURJPY=X', name: 'یورو / ین ژاپن', display: 'EUR/JPY', kind: 'pair' },
    ],
    stocks: [
      { symbol: 'AAPL', name: 'اپل', display: 'AAPL', kind: 'stock' },
      { symbol: 'MSFT', name: 'مایکروسافت', display: 'MSFT', kind: 'stock' },
      { symbol: 'NVDA', name: 'انویدیا', display: 'NVDA', kind: 'stock' },
      { symbol: 'TSLA', name: 'تسلا', display: 'TSLA', kind: 'stock' },
      { symbol: 'AMZN', name: 'آمازون', display: 'AMZN', kind: 'stock' },
      { symbol: 'GOOGL', name: 'آلفابت (گوگل)', display: 'GOOGL', kind: 'stock' },
      { symbol: 'META', name: 'متا', display: 'META', kind: 'stock' },
      { symbol: 'SPY', name: 'ETF اس‌اند‌پی ۵۰۰', display: 'SPY', kind: 'etf' },
      { symbol: 'QQQ', name: 'ETF نزدک ۱۰۰', display: 'QQQ', kind: 'etf' },
      { symbol: '^GSPC', name: 'شاخص اس‌اند‌پی ۵۰۰', display: 'S&P 500', kind: 'index' },
      { symbol: '^IXIC', name: 'شاخص نزدک مرکب', display: 'NASDAQ', kind: 'index' },
      { symbol: '^DJI', name: 'شاخص داو جونز', display: 'DOW 30', kind: 'index' },
    ],
  };
  const MARKETS = ['crypto', 'gold', 'forex', 'stocks'];
  const TF_SEC = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
  // reference levels used ONLY by the simulator when no real anchor exists
  const BASE = {
    BTCUSDT: 95000, ETHUSDT: 3300, SOLUSDT: 185, XRPUSDT: 2.2, BNBUSDT: 700, ADAUSDT: 0.9, DOGEUSDT: 0.32, PAXGUSDT: 2700,
    'GC=F': 2700, 'SI=F': 31, 'PL=F': 950, 'HG=F': 4.2,
    'EURUSD=X': 1.08, 'GBPUSD=X': 1.27, 'USDJPY=X': 150, 'AUDUSD=X': 0.66, 'USDCAD=X': 1.37, 'EURJPY=X': 162,
    AAPL: 230, MSFT: 430, NVDA: 140, TSLA: 250, AMZN: 200, GOOGL: 175, META: 560, SPY: 580, QQQ: 500,
    '^GSPC': 5900, '^IXIC': 21000, '^DJI': 44000,
  };

  function info(market, symbol) { return (ASSETS[market] || []).find(a => a.symbol === symbol) || null; }

  // ---------------- PRNG helpers ----------------
  function hash32(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    h ^= h >>> 15; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13; h = Math.imul(h, 3266489909) >>> 0; h ^= h >>> 16;
    return h >>> 0;
  }
  function rand(key) { return (hash32(key) + 0.5) / 4294967296; }
  function gauss(key) {
    const u = rand(key + '#a'), v = rand(key + '#b');
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ---------------- network ----------------
  const down = {};   // host -> retry-after timestamp (circuit breaker)
  async function fetchJson(url, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 7000);
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('http ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  async function firstOk(bases, path, timeoutMs) {
    let last = null;
    for (const b of bases) {
      if (down[b] && down[b] > Date.now()) continue;
      try { return await fetchJson(b + path, timeoutMs); }
      catch (e) { last = e; down[b] = Date.now() + 45000; }
    }
    throw last || new Error('all sources are down');
  }
  const BIN = ['https://api.binance.com', 'https://data-api.binance.vision'];
  const FX = ['https://api.frankfurter.dev/v1', 'https://api.frankfurter.app'];
  const binance = (path, to) => firstOk(BIN, path, to);

  // ---------------- real quotes ----------------
  const cache = { crypto: { ts: 0, map: {}, p: null }, fx: { ts: 0, map: {}, p: null } };
  const CRYPTO_SYMS = ASSETS.crypto.map(a => a.symbol).concat(['PAXGUSDT']);
  // last known real prices survive reloads (6h) so a temporary outage never swaps real prices for simulated ones
  try {
    const st = JSON.parse(localStorage.getItem('aitrader_lastq') || 'null');
    if (st && st.map && Date.now() - st.ts < 6 * 3600000) cache.crypto.map = st.map;
  } catch (_) { /* ignore */ }

  function refreshCrypto() {
    const c = cache.crypto;
    if (Date.now() - c.ts < 8000) return Promise.resolve(c.map);
    if (c.p) return c.p;
    c.p = binance('/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(CRYPTO_SYMS)), 7000)
      .then(arr => {
        const map = {};
        arr.forEach(d => {
          map[d.symbol] = {
            price: +d.lastPrice, change_24h: +d.priceChangePercent, high_24h: +d.highPrice,
            low_24h: +d.lowPrice, volume_24h: +d.quoteVolume, ts: Math.floor(d.closeTime / 1000),
          };
        });
        c.map = map; c.ts = Date.now();
        try { localStorage.setItem('aitrader_lastq', JSON.stringify({ ts: Date.now(), map })); } catch (_) { /* ignore */ }
        return map;
      })
      .catch(() => { c.ts = Date.now() - 4000; return c.map; })   // keep stale map, retry soon
      .finally(() => { c.p = null; });
    return c.p;
  }

  const FX_PAIRS = {
    'EURUSD=X': r => 1 / r.EUR, 'GBPUSD=X': r => 1 / r.GBP, 'USDJPY=X': r => r.JPY,
    'AUDUSD=X': r => 1 / r.AUD, 'USDCAD=X': r => r.CAD, 'EURJPY=X': r => r.JPY / r.EUR,
  };
  function refreshForex() {
    const c = cache.fx;
    if (Date.now() - c.ts < 600000 && Object.keys(c.map).length) return Promise.resolve(c.map);
    if (c.p) return c.p;
    const start = new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10);
    c.p = firstOk(FX, `/${start}..?from=USD&to=EUR,GBP,JPY,AUD,CAD`, 7000)
      .then(j => {
        const days = Object.keys(j.rates || {}).sort();
        if (days.length < 2) throw new Error('no fx data');
        const last = j.rates[days[days.length - 1]], prev = j.rates[days[days.length - 2]];
        const map = {};
        Object.keys(FX_PAIRS).forEach(sym => {
          const p = FX_PAIRS[sym](last), q = FX_PAIRS[sym](prev);
          if (isFinite(p) && isFinite(q)) {
            map[sym] = { price: p, change_24h: (p / q - 1) * 100, high_24h: null, low_24h: null, volume_24h: null,
              ts: Math.floor(new Date(days[days.length - 1] + 'T16:00:00Z').getTime() / 1000) };
          }
        });
        c.map = map; c.ts = Date.now(); return map;
      })
      .catch(() => { c.ts = Date.now() - 540000; return c.map; })
      .finally(() => { c.p = null; });
    return c.p;
  }

  // ---------------- simulator ----------------
  const SIM_VOL = { '1m': 0.0008, '5m': 0.0018, '15m': 0.0032, '30m': 0.0045, '1h': 0.0065, '4h': 0.013, '1d': 0.028 };
  /** Deterministic per-bar shocks (stable per timestamp), regime drift per 40-bar block; scaled to `anchor`. */
  function simSeries(symbol, market, tf, limit, anchor) {
    const step = TF_SEC[tf], vol = SIM_VOL[tf] * (market === 'crypto' ? 1 : market === 'forex' ? 0.35 : market === 'gold' ? 0.6 : 0.8);
    const N = Math.max(limit, 520);
    const tEnd = Math.floor(Date.now() / 1000 / step) * step;
    const t0 = tEnd - (N - 1) * step;
    let price = 100;
    const out = [];
    for (let i = 0; i < N; i++) {
      const t = t0 + i * step;
      const key = symbol + '|' + tf + '|' + t;
      const block = Math.floor(t / (step * 40));
      const drift = gauss(symbol + '|' + tf + '|blk' + block) * 0.35 * vol;
      let shock = gauss(key) * vol + drift;
      if (rand(key + 'burst') < 0.03) shock *= 2.5;
      const o = price, c = o * Math.exp(shock);
      const wick = Math.abs(shock) * (0.5 + rand(key + 'w'));
      const h = Math.max(o, c) * (1 + wick * 0.4), l = Math.min(o, c) * (1 - wick * 0.4);
      const v = (market === 'crypto' ? 100000 : 10000) * Math.exp(gauss(key + 'v') * 0.6) * (1 + Math.abs(shock) / vol);
      out.push({ t, o, h, l, c, v });
      price = c;
    }
    const k = anchor / out[out.length - 1].c;
    out.forEach(b => { b.o *= k; b.h *= k; b.l *= k; b.c *= k; });
    return out.slice(-limit);
  }

  function simAnchor(market, symbol) {
    // forex pairs: real anchor if the ECB feed worked, otherwise the reference level
    if (market === 'forex' && cache.fx.map[symbol]) return cache.fx.map[symbol].price;
    if (symbol === 'GC=F' && cache.crypto.map.PAXGUSDT) return cache.crypto.map.PAXGUSDT.price;
    return BASE[symbol] || 100;
  }

  function simQuote(market, symbol) {
    const anchor = simAnchor(market, symbol);
    const minute = Math.floor(Date.now() / 15000);
    const jitter = gauss(symbol + '|tick' + minute) * 0.0006;
    const h1 = simSeries(symbol, market, '1h', 30, anchor);
    const price = h1[h1.length - 1].c * (1 + jitter);
    const ref = h1[h1.length - 25] ? h1[h1.length - 25].c : h1[0].c;
    const win = h1.slice(-24);
    return {
      price, change_24h: (price / ref - 1) * 100,
      high_24h: Math.max(...win.map(b => b.h)), low_24h: Math.min(...win.map(b => b.l)),
      volume_24h: win.reduce((s, b) => s + b.v, 0), ts: Math.floor(Date.now() / 1000),
    };
  }

  // ---------------- public API ----------------
  /** @returns {Promise<{q:Object, source:string, simulated:boolean}>} */
  async function quote(market, symbol) {
    if (market === 'crypto' || symbol === 'PAXGUSDT') {
      const m = await refreshCrypto();
      if (m[symbol]) return { q: m[symbol], source: 'Binance', simulated: false };
    } else if (symbol === 'GC=F') {
      const m = await refreshCrypto();
      if (m.PAXGUSDT) return { q: m.PAXGUSDT, source: 'PAXG (Binance) — تقریب طلای جهانی', simulated: false };
    } else if (market === 'forex') {
      const m = await refreshForex();
      if (m[symbol]) return { q: m[symbol], source: 'ECB / Frankfurter (نرخ روزانه)', simulated: false };
    }
    return { q: simQuote(market, symbol), source: 'شبیه‌سازی', simulated: true };
  }

  const kCache = {};
  async function klines(market, symbol, tf, limit) {
    limit = Math.max(60, Math.min(limit || 300, 1000));
    const realSym = (market === 'crypto' || symbol === 'PAXGUSDT') ? symbol : symbol === 'GC=F' ? 'PAXGUSDT' : null;
    if (realSym) {
      const key = realSym + '|' + tf + '|' + limit;
      const hit = kCache[key], ttl = Math.min(TF_SEC[tf] * 300, 45000);
      if (hit && Date.now() - hit.ts < ttl) return hit.v;
      try {
        const arr = await binance(`/api/v3/klines?symbol=${realSym}&interval=${tf}&limit=${limit}`, 8000);
        const ks = arr.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
        if (ks.length) {
          const v = { ks, source: symbol === 'GC=F' ? 'PAXG (Binance)' : 'Binance', simulated: false };
          kCache[key] = { ts: Date.now(), v };
          return v;
        }
      } catch (_) { /* fall through to simulation */ }
    }
    if (market === 'forex') await refreshForex();
    const { q } = await quote(market, symbol);
    const ks = simSeries(symbol, market, tf, limit, q.price);
    const last = ks[ks.length - 1];
    last.c = q.price; last.h = Math.max(last.h, q.price); last.l = Math.min(last.l, q.price);
    return { ks, source: 'شبیه‌سازی', simulated: true };
  }

  async function overview(isOpenFn) {
    const [cm] = await Promise.all([refreshCrypto(), refreshForex()]);
    const out = {};
    for (const m of MARKETS) {
      const res = isOpenFn(m);
      const assets = [];
      for (const a of ASSETS[m]) {
        const { q, source, simulated } = await quote(m, a.symbol);
        assets.push({
          symbol: a.symbol, name: a.name, display: a.display, market: m, price: q.price, change_24h: q.change_24h,
          updated_at: q.ts ? new Date(q.ts * 1000).toISOString() : null, source, simulated,
          open: isOpenFn(m, a.symbol).open,
        });
      }
      out[m] = { open: res.open, status: res.status, assets };
    }
    return out;
  }

  return { ASSETS, MARKETS, TF_SEC, BASE, info, quote, klines, overview, refreshCrypto, hash32, rand, gauss };
})();
