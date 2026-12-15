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
  const status = {};   // source -> {ok, ts, err}
  const mark = (src, ok, err) => { status[src] = { ok, ts: Date.now(), err: ok ? null : String(err && err.message || err || '').slice(0, 80) }; };
  const down = {};     // url-key -> retry-after (circuit breaker)
  async function fetchJson(url, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 5000);
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('http ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  /** Try direct first, then public CORS gateways (used when a site does not send CORS headers). */
  const GATEWAYS = [u => u, u => 'https://corsproxy.io/?url=' + encodeURIComponent(u), u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u)];
  async function viaGateways(url, timeoutMs, label) {
    let last = null;
    for (let gi = 0; gi < GATEWAYS.length; gi++) {
      const key = label + '#' + gi;
      if (down[key] && down[key] > Date.now()) continue;
      try { const j = await fetchJson(GATEWAYS[gi](url), timeoutMs); return j; }
      catch (e) { last = e; down[key] = Date.now() + 30000; }
    }
    throw last || new Error('all gateways failed');
  }
  async function firstOk(bases, path, timeoutMs, label) {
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
  const binance = (path, to) => firstOk(BIN, path, to || 5000);

  // ---------------- unified real-quote store ----------------
  const RQ = {};        // 'market|symbol' -> { q, source, ts }
  const MAX_STALE = 6 * 3600000;
  const rk = (m, s) => m + '|' + s;
  try {
    const st = JSON.parse(localStorage.getItem('aitrader_lastq2') || 'null');
    if (st && st.map && Date.now() - st.ts < MAX_STALE) Object.assign(RQ, st.map);
  } catch (_) { /* ignore */ }
  let persistT = 0;
  function persist() {
    if (Date.now() - persistT < 20000) return; persistT = Date.now();
    try { localStorage.setItem('aitrader_lastq2', JSON.stringify({ ts: Date.now(), map: RQ })); } catch (_) { /* ignore */ }
  }
  const state = { irt: null, irtSource: null, irtTs: 0 };
  try { const r = JSON.parse(localStorage.getItem('aitrader_irt') || 'null'); if (r && Date.now() - r.ts < 24 * 3600000) { state.irt = r.v; state.irtSource = r.src + ' (ذخیره‌شده)'; state.irtTs = r.ts; } } catch (_) { /* ignore */ }
  function setIrt(v, src) {
    if (!(v > 1000)) return;
    state.irt = v; state.irtSource = src; state.irtTs = Date.now();
    try { localStorage.setItem('aitrader_irt', JSON.stringify({ v, src, ts: Date.now() })); } catch (_) { /* ignore */ }
  }

  // ---------------- Bitpin (primary for crypto; also the toman rate) ----------------
  const BITPIN = 'https://api.bitpin.ir';
  const norm = code => String(code || '').replace('_', '').toUpperCase();
  function parseBitpin(items, out) {
    items.forEach(m => {
      const code = m.code || m.symbol; if (!code) return;
      const price = +(m.price != null ? m.price : (m.last_price != null ? m.last_price : 0));
      if (!(price > 0) || m.suspended) return;
      const pi = m.price_info || m.order_book_info || {};
      const change = +(pi.change != null ? pi.change : (m.daily_change_price != null ? m.daily_change_price : (m.change != null ? m.change : 0)));
      out[String(code).toUpperCase()] = {
        price, change_24h: isFinite(change) ? change : 0, high_24h: +(pi.max || m.high || price), low_24h: +(pi.min || m.low || price),
        volume_24h: +(m.volume_24h || m.volume || 0), ts: Math.floor(Date.now() / 1000),
      };
    });
  }
  async function fetchBitpin() {
    const out = {};
    let err = null;
    try {   // single call with all tickers
      const j = await viaGateways(BITPIN + '/api/v1/mkt/tickers/', 4500, 'bitpin-t');
      parseBitpin(Array.isArray(j) ? j : (j.results || []), out);
    } catch (e) { err = e; }
    if (!out.BTC_USDT) {   // paged markets endpoint (heavier)
      try {
        let page = 1;
        while (page <= 12) {
          const j = await viaGateways(BITPIN + '/v1/mkt/markets/?page=' + page, 4500, 'bitpin-m');
          parseBitpin(j.results || [], out);
          if (!j.next) break; page++;
        }
      } catch (e) { err = e; }
    }
    if (!out.BTC_USDT && !out.USDT_IRT) { mark('bitpin', false, err); throw err || new Error('bitpin empty'); }
    mark('bitpin', true);
    return out;
  }
  async function fetchBinance() {
    const arr = await binance('/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(CRYPTO_SYMS)), 5000);
    const map = {};
    arr.forEach(d => { map[d.symbol] = { price: +d.lastPrice, change_24h: +d.priceChangePercent, high_24h: +d.highPrice, low_24h: +d.lowPrice, volume_24h: +d.quoteVolume, ts: Math.floor(d.closeTime / 1000) }; });
    mark('binance', true);
    return map;
  }
  async function fetchNobitexRate() {
    const j = await viaGateways('https://api.nobitex.ir/market/stats?srcCurrency=usdt&dstCurrency=rls', 4500, 'nobitex-s');
    const st = j.stats && j.stats['usdt-rls'];
    const rial = st && +(st.latest || st.bestSell);
    if (rial > 10000) { setIrt(rial / 10, 'Nobitex'); mark('nobitex', true); }
  }
  const CRYPTO_SYMS = ASSETS.crypto.map(a => a.symbol).concat(['PAXGUSDT']);
  const grp = { crypto: { ts: 0, p: null, ttl: 3000 }, yahoo: { ts: 0, p: null, ttl: 15000 }, fx: { ts: 0, p: null, ttl: 600000 } };

  function refreshCrypto() {
    const g = grp.crypto;
    if (Date.now() - g.ts < g.ttl) return Promise.resolve();
    if (g.p) return g.p;
    g.p = Promise.allSettled([fetchBitpin(), fetchBinance()]).then(async ([bp, bn]) => {
      const now = Date.now();
      const B = bp.status === 'fulfilled' ? bp.value : {}, N = bn.status === 'fulfilled' ? bn.value : {};
      if (bp.status === 'rejected') mark('bitpin', false, bp.reason);
      if (bn.status === 'rejected') mark('binance', false, bn.reason);
      if (B.USDT_IRT) setIrt(B.USDT_IRT.price, 'Bitpin');
      else if (!state.irt || now - state.irtTs > 120000) { try { await fetchNobitexRate(); } catch (e) { mark('nobitex', false, e); } }
      CRYPTO_SYMS.forEach(sym => {
        const usdt = B[sym.replace('USDT', '_USDT')], irt = B[sym.replace('USDT', '_IRT')], bn2 = N[sym];
        let q = null, source = null;
        if (usdt) { q = Object.assign({}, usdt); source = 'Bitpin'; }
        else if (bn2) { q = Object.assign({}, bn2); source = 'Binance'; }
        else if (irt && state.irt) { q = { price: irt.price / state.irt, change_24h: irt.change_24h, high_24h: irt.high_24h / state.irt, low_24h: irt.low_24h / state.irt, volume_24h: 0, ts: irt.ts }; source = 'Bitpin (تومان ÷ تتر)'; }
        if (!q) return;
        if (irt) q.price_irt = irt.price;
        if (bn2 && !q.volume_24h) q.volume_24h = bn2.volume_24h;
        RQ[rk('crypto', sym)] = { q, source, ts: now };
        if (sym === 'PAXGUSDT') RQ[rk('gold', sym)] = RQ[rk('crypto', sym)];
      });
      grp.crypto.ts = now; persist();
    }).finally(() => { grp.crypto.p = null; });
    return g.p;
  }

  // ---------------- Yahoo Finance (gold / metals / forex / stocks) through CORS gateways ----------------
  const YH_SYMS = ASSETS.gold.filter(a => a.kind === 'futures').concat(ASSETS.forex, ASSETS.stocks).map(a => a.symbol);
  const ySym = s => encodeURIComponent(s);
  function refreshYahoo() {
    const g = grp.yahoo;
    if (Date.now() - g.ts < g.ttl) return Promise.resolve();
    if (g.p) return g.p;
    g.p = (async () => {
      try {
        const url = 'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' + YH_SYMS.map(ySym).join(',') + '&range=1d&interval=5m';
        const j = await viaGateways(url, 7000, 'yahoo-s');
        const list = (j.spark && j.spark.result) || [];
        let n = 0;
        list.forEach(it => {
          const r = it.response && it.response[0], meta = r && r.meta; if (!meta) return;
          const closes = ((r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || []).filter(x => x != null);
          const price = meta.regularMarketPrice || closes[closes.length - 1];
          const prev = meta.chartPreviousClose || meta.previousClose;
          if (!(price > 0)) return;
          const market = marketOf(it.symbol);
          RQ[rk(market, it.symbol)] = { q: { price, change_24h: prev ? (price / prev - 1) * 100 : 0, high_24h: meta.regularMarketDayHigh || Math.max(...closes), low_24h: meta.regularMarketDayLow || Math.min(...closes), volume_24h: meta.regularMarketVolume || null, ts: meta.regularMarketTime || Math.floor(Date.now() / 1000) }, source: 'Yahoo Finance', ts: Date.now() };
          n++;
        });
        if (!n) throw new Error('empty spark');
        mark('yahoo', true); g.ts = Date.now(); persist();
      } catch (e) { mark('yahoo', false, e); g.ts = Date.now() - g.ttl + 5000; }
    })().finally(() => { g.p = null; });
    return g.p;
  }

  const FX_PAIRS = {
    'EURUSD=X': r => 1 / r.EUR, 'GBPUSD=X': r => 1 / r.GBP, 'USDJPY=X': r => r.JPY,
    'AUDUSD=X': r => 1 / r.AUD, 'USDCAD=X': r => r.CAD, 'EURJPY=X': r => r.JPY / r.EUR,
  };
  function refreshForex() {
    const g = grp.fx;
    if (Date.now() - g.ts < g.ttl) return Promise.resolve();
    if (g.p) return g.p;
    const start = new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10);
    g.p = firstOk(FX, `/${start}..?from=USD&to=EUR,GBP,JPY,AUD,CAD`, 5000)
      .then(j => {
        const days = Object.keys(j.rates || {}).sort();
        if (days.length < 2) throw new Error('no fx data');
        const last = j.rates[days[days.length - 1]], prev = j.rates[days[days.length - 2]];
        Object.keys(FX_PAIRS).forEach(sym => {
          const k = rk('forex', sym);
          if (RQ[k] && RQ[k].source === 'Yahoo Finance' && Date.now() - RQ[k].ts < 120000) return;   // Yahoo is fresher
          const p = FX_PAIRS[sym](last), q = FX_PAIRS[sym](prev);
          if (isFinite(p) && isFinite(q)) RQ[k] = { q: { price: p, change_24h: (p / q - 1) * 100, high_24h: null, low_24h: null, volume_24h: null, ts: Math.floor(Date.now() / 1000) }, source: 'ECB / Frankfurter (نرخ روزانه)', ts: Date.now() };
        });
        mark('ecb', true); g.ts = Date.now();
      })
      .catch(e => { mark('ecb', false, e); g.ts = Date.now() - g.ttl + 60000; })
      .finally(() => { g.p = null; });
    return g.p;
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
    // last real price we ever saw (any source) is the best anchor; reference level only as a last resort
    const r = RQ[rk(market, symbol)];
    if (r) return r.q.price;
    if (symbol === 'GC=F' && RQ['crypto|PAXGUSDT']) return RQ['crypto|PAXGUSDT'].q.price;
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
  function marketOf(symbol) {
    for (const m of MARKETS) if (ASSETS[m].some(a => a.symbol === symbol)) return m;
    return 'stocks';
  }
  const freshEnough = (e, maxAge) => e && Date.now() - e.ts < maxAge;

  /** @returns {Promise<{q:Object, source:string, simulated:boolean}>} */
  async function quote(market, symbol) {
    if (market === 'crypto' || symbol === 'PAXGUSDT') {
      await refreshCrypto();
      const e = RQ[rk(market === 'crypto' ? 'crypto' : market, symbol)] || RQ[rk('crypto', symbol)];
      if (e && Date.now() - e.ts < MAX_STALE) return { q: e.q, source: e.source + (Date.now() - e.ts > 30000 ? ' (آخرین قیمت)' : ''), simulated: false };
    } else {
      await Promise.all([refreshYahoo(), market === 'forex' ? refreshForex() : null]);
      let e = RQ[rk(market, symbol)];
      if (!freshEnough(e, 120000) && symbol === 'GC=F') { await refreshCrypto(); const p = RQ['crypto|PAXGUSDT']; if (freshEnough(p, 60000)) e = { q: p.q, source: 'PAXG — تقریب طلای جهانی', ts: p.ts }; }
      if (e && Date.now() - e.ts < MAX_STALE) return { q: e.q, source: e.source + (Date.now() - e.ts > 120000 ? ' (آخرین قیمت)' : ''), simulated: false };
    }
    return { q: simQuote(market, symbol), source: 'شبیه‌سازی', simulated: true };
  }

  // ---- candles ----
  const kCache = {};
  const kPending = {};
  async function nobitexKlines(symbol, tf, limit) {
    const res = { '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '240', '1d': 'D' }[tf];
    const to = Math.floor(Date.now() / 1000), from = to - limit * TF_SEC[tf];
    const j = await viaGateways(`https://api.nobitex.ir/market/udf/history?symbol=${symbol}&resolution=${res}&from=${from}&to=${to}`, 6000, 'nobitex-h');
    if (j.s !== 'ok' || !j.t || !j.t.length) throw new Error('nobitex no data');
    mark('nobitex', true);
    return j.t.map((t, i) => ({ t, o: +j.o[i], h: +j.h[i], l: +j.l[i], c: +j.c[i], v: +j.v[i] }));
  }
  function aggregate(ks, sec) {
    const out = []; let cur = null;
    ks.forEach(k => {
      const b = Math.floor(k.t / sec) * sec;
      if (!cur || cur.t !== b) { cur = { t: b, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }; out.push(cur); }
      else { cur.h = Math.max(cur.h, k.h); cur.l = Math.min(cur.l, k.l); cur.c = k.c; cur.v += k.v; }
    });
    return out;
  }
  async function yahooKlines(symbol, tf) {
    const cfg = { '1m': ['1m', '5d'], '5m': ['5m', '1mo'], '15m': ['15m', '1mo'], '30m': ['30m', '1mo'], '1h': ['60m', '6mo'], '4h': ['60m', '1y'], '1d': ['1d', '3y'] }[tf];
    const j = await viaGateways(`https://query1.finance.yahoo.com/v8/finance/chart/${ySym(symbol)}?interval=${cfg[0]}&range=${cfg[1]}`, 8000, 'yahoo-c');
    const r = j.chart && j.chart.result && j.chart.result[0];
    if (!r || !r.timestamp) throw new Error('yahoo no data');
    const q = r.indicators.quote[0], ks = [];
    r.timestamp.forEach((t, i) => { if (q.close[i] != null && q.open[i] != null) ks.push({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 }); });
    mark('yahoo', true);
    return tf === '4h' ? aggregate(ks, 14400) : ks;
  }

  function klines(market, symbol, tf, limit) {
    limit = Math.max(60, Math.min(limit || 300, 1000));
    const key = market + '|' + symbol + '|' + tf + '|' + limit;
    const ttl = Math.min(TF_SEC[tf] * 250, 20000);
    const hit = kCache[key];
    if (hit && Date.now() - hit.ts < ttl) return Promise.resolve(hit.v);
    if (kPending[key]) return kPending[key];
    kPending[key] = loadKlines(market, symbol, tf, limit).then(v => { kCache[key] = { ts: Date.now(), v }; return v; }).finally(() => { delete kPending[key]; });
    return kPending[key];
  }
  async function loadKlines(market, symbol, tf, limit) {
    const isCrypto = market === 'crypto' || symbol === 'PAXGUSDT';
    let ks = null, source = null;
    if (isCrypto) {
      try {
        const arr = await binance(`/api/v3/klines?symbol=${symbol}&interval=${tf}&limit=${limit}`, 6000);
        ks = arr.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })); source = 'Binance'; mark('binance', true);
      } catch (e) { mark('binance', false, e); }
      if (!ks && symbol !== 'PAXGUSDT') { try { ks = (await nobitexKlines(symbol, tf, limit)).slice(-limit); source = 'Nobitex'; } catch (e) { mark('nobitex', false, e); } }
    } else {
      try { ks = (await yahooKlines(symbol, tf)).slice(-limit); source = 'Yahoo Finance'; } catch (e) { mark('yahoo', false, e); }
      if (!ks && symbol === 'GC=F') { try { const arr = await binance(`/api/v3/klines?symbol=PAXGUSDT&interval=${tf}&limit=${limit}`, 6000); ks = arr.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })); source = 'PAXG (Binance)'; } catch (_) { /* sim */ } }
    }
    if (ks && ks.length >= 30) {
      // align the live candle with the live (Bitpin) price so chart and price header always agree
      const { q, simulated } = await quote(market, symbol);
      const last = ks[ks.length - 1];
      if (!simulated && q.price > 0 && Math.abs(q.price / last.c - 1) < 0.05) { last.c = q.price; last.h = Math.max(last.h, q.price); last.l = Math.min(last.l, q.price); }
      return { ks, source, simulated: false };
    }
    const { q } = await quote(market, symbol);
    const sk = simSeries(symbol, market, tf, limit, q.price);
    const last = sk[sk.length - 1];
    last.c = q.price; last.h = Math.max(last.h, q.price); last.l = Math.min(last.l, q.price);
    return { ks: sk, source: 'شبیه‌سازی', simulated: true };
  }

  async function overview(isOpenFn) {
    await Promise.all([refreshCrypto(), refreshYahoo(), refreshForex()]);
    const out = {};
    for (const m of MARKETS) {
      const res = isOpenFn(m);
      const assets = [];
      for (const a of ASSETS[m]) {
        const { q, source, simulated } = await quote(m, a.symbol);
        assets.push({
          symbol: a.symbol, name: a.name, display: a.display, market: m, price: q.price, price_irt: toIrt(q), change_24h: q.change_24h,
          updated_at: q.ts ? new Date(q.ts * 1000).toISOString() : null, source, simulated, open: isOpenFn(m, a.symbol).open,
        });
      }
      out[m] = { open: res.open, status: res.status, assets };
    }
    return out;
  }
  /** Toman price: native Bitpin IRT market when available, otherwise USD price × USDT/IRT rate. */
  function toIrt(q) { return q.price_irt || (state.irt ? q.price * state.irt : null); }
  const irtRate = () => state.irt;
  /** Synchronous last-known quote (no network): used by the global live updater. */
  function peek(market, symbol) {
    const e = RQ[rk(market, symbol)] || (symbol === 'PAXGUSDT' ? RQ[rk('crypto', symbol)] : null);
    if (!e || Date.now() - e.ts > MAX_STALE) return null;
    return { price: e.q.price, price_irt: toIrt(e.q), change_24h: e.q.change_24h, ts: e.ts, source: e.source };
  }
  /** Refresh all real-time sources (each has its own TTL, so calling this often is cheap). */
  function tick() { return Promise.all([refreshCrypto(), refreshYahoo(), refreshForex()].map(p => p.catch(() => null))); }
  const getStatus = () => ({ sources: status, irt: state.irt, irtSource: state.irtSource, irtTs: state.irtTs });

  return { ASSETS, MARKETS, TF_SEC, BASE, info, quote, klines, overview, refreshCrypto, hash32, rand, gauss, marketOf, toIrt, irtRate, getStatus, peek, tick };
})();
