/* AI Trader Pro — standalone engine (runs entirely in the browser; mirrors the backend REST API).
 * Used automatically when no backend is reachable (e.g. on GitHub Pages).
 * State lives in localStorage. Bots / TP-SL / equity sampling run only while the page is open.
 */
window.Local = (function () {
  const { ASSETS, MARKETS } = Data;
  const STRAT = TA.STRATEGIES;
  const FEE = { crypto: 0.10, gold: 0.02, forex: 0.02, stocks: 0.04 };
  const SLIP = { crypto: 5, gold: 3, forex: 1, stocks: 3 };
  const TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
  const TF_FA = { '1m': '۱ دقیقه', '5m': '۵ دقیقه', '15m': '۱۵ دقیقه', '30m': '۳۰ دقیقه', '1h': '۱ ساعته', '4h': '۴ ساعته', '1d': 'روزانه' };
  const STRATEGY_FA = { smart: 'هوشمند (ترکیبی)', scalping: 'اسکالپ', day: 'معاملات روزانه', swing: 'سوینگ (چندروزه)' };
  const MARKET_FA = { crypto: 'ارز دیجیتال', gold: 'طلا و فلزات', forex: 'فارکس', stocks: 'سهام' };
  const TTL_H = { '15m': 4, '30m': 6, '1h': 12, '4h': 24, '1d': 48, '1m': 1, '5m': 2 };
  const VERSION = '3.0.0-standalone';

  function httpErr(status, fa) { const e = new Error(fa); e.status = status; e.fa = fa; e.detail = fa; return e; }
  const iso = (ms) => new Date(ms == null ? Date.now() : ms).toISOString();
  const r2 = (x, d) => { const k = Math.pow(10, d == null ? 6 : d); return Math.round(x * k) / k; };

  // ======================= state =======================
  const KEY = 'aitrader_state_v2';
  function fresh() {
    return {
      v: 2, ids: { pos: 0, sig: 0, bot: 0, run: 0 },
      acc: { cash: 10000, initial: 10000 }, positions: [], signals: [], bots: [],
      risk: { risk_pct: 0.75, daily_loss_limit_pct: 3, max_open_positions: 5, max_position_pct: 25, min_notional: 10, initial_capital: 10000 },
      emergency: false, allow_sim_bots: false, equity: [], runs: [], models: {}, created: iso(),
    };
  }
  let S = (function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { const j = JSON.parse(raw); if (j && j.v === 2) return Object.assign(fresh(), j); }
    } catch (_) { /* ignore */ }
    return fresh();
  })();
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        S.positions = S.positions.filter(p => p.status === 'open').concat(S.positions.filter(p => p.status !== 'open').slice(0, 600));
        S.signals = S.signals.slice(0, 200);
        S.equity = S.equity.slice(-1500);
        S.runs = S.runs.slice(0, 30);
        localStorage.setItem(KEY, JSON.stringify(S));
      } catch (_) { /* storage full / blocked: keep working in memory */ }
    }, 250);
  }
  function emit(type, detail) { try { document.dispatchEvent(new CustomEvent('atp-event', { detail: Object.assign({ type }, detail) })); } catch (_) {} }

  // ======================= market hours =======================
  function usDst(ms) {
    const y = new Date(ms).getUTCFullYear();
    const nth = (month, n) => { const d = new Date(Date.UTC(y, month, 1)); return 1 + (7 - d.getUTCDay()) % 7 + 7 * (n - 1); };
    return ms >= Date.UTC(y, 2, nth(2, 2), 7) && ms < Date.UTC(y, 10, nth(10, 1), 6);
  }
  function isOpen(market, symbol, ms) {
    ms = ms == null ? Date.now() : ms;
    const dt = new Date(ms), wd = dt.getUTCDay() === 0 ? 6 : dt.getUTCDay() - 1, hm = dt.getUTCHours() * 60 + dt.getUTCMinutes();
    const OPEN = 'بازار باز است', CLOSED = 'بازار بسته است', WEEKEND = 'تعطیل آخر هفته';
    if (market === 'crypto' || symbol === 'PAXGUSDT') return { open: true, status: OPEN };
    if (market === 'forex' || market === 'gold') {
      const startSun = (market === 'forex' ? 22 : 23) * 60;
      if (wd === 5) return { open: false, status: WEEKEND };
      if (wd === 6) return hm >= startSun ? { open: true, status: OPEN } : { open: false, status: CLOSED };
      if (wd === 4 && hm >= 22 * 60) return { open: false, status: WEEKEND };
      if (market === 'gold' && hm >= 22 * 60 && hm < 23 * 60) return { open: false, status: 'استراحت بین‌جلسه‌ای' };
      return { open: true, status: OPEN };
    }
    if (market === 'stocks') {
      if (wd >= 5) return { open: false, status: WEEKEND };
      const md = (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
      if (md === 101 || md === 704 || md === 1225) return { open: false, status: 'تعطیلی رسمی بورس آمریکا' };
      const openM = usDst(ms) ? 13 * 60 + 30 : 14 * 60 + 30, closeM = openM + 390;
      if (hm >= openM && hm < closeM) return { open: true, status: OPEN };
      return { open: false, status: hm < openM ? 'پیش از بازار (بازار بسته است)' : CLOSED };
    }
    return { open: false, status: CLOSED };
  }

  // ======================= risk =======================
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  function riskCfg() { return Object.assign({}, S.risk); }
  function updateRisk(p) {
    const r = S.risk;
    if (p.risk_pct != null && isFinite(p.risk_pct)) r.risk_pct = clamp(+p.risk_pct, 0.05, 5);
    if (p.daily_loss_limit_pct != null && isFinite(p.daily_loss_limit_pct)) r.daily_loss_limit_pct = clamp(+p.daily_loss_limit_pct, 0.5, 50);
    if (p.max_open_positions != null && isFinite(p.max_open_positions)) r.max_open_positions = clamp(Math.round(+p.max_open_positions), 1, 20);
    if (p.max_position_pct != null && isFinite(p.max_position_pct)) r.max_position_pct = clamp(+p.max_position_pct, 1, 100);
    if (p.min_notional != null && isFinite(p.min_notional)) r.min_notional = clamp(+p.min_notional, 1, 10000);
    if (typeof p.allow_sim_bots === 'boolean') S.allow_sim_bots = p.allow_sim_bots;
    save();
    return riskCfg();
  }
  function positionSize(equity, riskPct, entry, sl, maxPct, minNotional) {
    if (!(entry > 0) || !(sl > 0) || !isFinite(entry) || !isFinite(sl)) throw httpErr(409, 'داده قیمت نامعتبر است؛ معامله انجام نشد');
    const dist = Math.abs(entry - sl);
    if (dist <= 0) throw httpErr(409, 'فاصله حد ضرر نامعتبر است');
    const riskAmt = equity * riskPct / 100;
    if (riskAmt <= 0) throw httpErr(409, 'سرمایه کافی نیست');
    let qty = riskAmt / dist, notional = qty * entry;
    const maxN = equity * maxPct / 100;
    if (notional > maxN) { notional = maxN; qty = notional / entry; }
    if (notional < minNotional) throw httpErr(409, 'حجم معامله بعد از محدودیت ریسک بسیار کوچک است (حد ضرر خیلی دور است)');
    return { qty, notional };
  }
  const dayStart = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d.getTime(); };
  function dailyPnl() {
    const t0 = dayStart();
    return S.positions.filter(p => p.status === 'closed' && Date.parse(p.exit_time) >= t0).reduce((s, p) => s + (p.pnl || 0), 0);
  }
  function checkCanOpen(symbol, market, equity, mOpen, bot) {
    const cfg = S.risk;
    if (S.emergency) throw httpErr(409, 'توقف اضطراری فعال است؛ همه ربات‌ها متوقف هستند');
    if (!mOpen) throw httpErr(409, 'بازار بسته است؛ امکان باز کردن معامله وجود ندارد');
    const open = S.positions.filter(p => p.status === 'open');
    if (open.length >= cfg.max_open_positions) throw httpErr(409, `به حداکثر تعداد معاملات باز (${cfg.max_open_positions}) رسیده‌ایم`);
    if (open.some(p => p.symbol === symbol && p.market === market)) throw httpErr(409, 'هم‌اکنون یک معامله باز روی این دارایی دارید؛ معامله تکراری مجاز نیست');
    const dp = dailyPnl(), limit = equity * cfg.daily_loss_limit_pct / 100;
    if (dp < 0 && Math.abs(dp) >= limit) throw httpErr(409, `حد ضرر روزانه (${cfg.daily_loss_limit_pct}٪) فعال شد؛ معامله جدید امروز ممنوع است`);
    if (bot) {
      const bp = open.filter(p => p.bot_id === bot.id);
      if (bp.length >= bot.max_open) throw httpErr(409, 'حد معاملات باز این ربات تکمیل است');
      if (bp.reduce((s, p) => s + p.qty * p.entry_price, 0) >= bot.capital) throw httpErr(409, 'سرمایه تخصیصی این ربات تکمیل است');
    }
  }

  // ======================= paper trading =======================
  const slipPrice = (price, market, side) => price * (1 + (side === 'buy' ? 1 : -1) * (SLIP[market] || 5) / 10000);
  const feePct = m => (FEE[m] || 0.1) / 100;
  const sgn = p => p.side === 'long' ? 1 : -1;

  async function markOf(p) {
    const { q, simulated } = await Data.quote(p.market, p.symbol);
    // never mark a position opened on real data with simulated prices (or vice versa)
    return (!!p.sim === simulated && q.price > 0) ? q.price : p.entry_price;
  }
  async function equityNow() {
    let total = S.acc.cash;
    for (const p of S.positions.filter(x => x.status === 'open')) total += p.qty * (await markOf(p)) * sgn(p);
    return total;
  }

  async function openPosition(o) {
    const side = String(o.side || '').toLowerCase();
    if (!['buy', 'sell', 'long', 'short'].includes(side)) throw httpErr(409, 'نوع معامله نامعتبر است');
    const dir = (side === 'buy' || side === 'long') ? 'long' : 'short';
    if (o.qty != null && (!isFinite(o.qty) || o.qty <= 0)) throw httpErr(409, 'حجم معامله نامعتبر است');
    if (!Data.info(o.market, o.symbol)) throw httpErr(404, 'دارایی یافت نشد');
    const mh = isOpen(o.market, o.symbol);
    const { q, simulated } = await Data.quote(o.market, o.symbol);
    const ref = q.price;
    if (!isFinite(ref) || ref <= 0) throw httpErr(409, 'قیمت معتبر برای این دارایی دریافت نشد');
    const entry = slipPrice(ref, o.market, dir === 'long' ? 'buy' : 'sell');
    const cfg = S.risk;
    const equity = await equityNow();
    let qty = o.qty != null ? +o.qty : null;
    if (qty == null && o.notional == null && o.sl) qty = positionSize(equity, o.riskPct != null ? o.riskPct : cfg.risk_pct, entry, o.sl, cfg.max_position_pct, cfg.min_notional).qty;
    checkCanOpen(o.symbol, o.market, equity, mh.open, o.bot);
    if (qty == null && o.notional != null) qty = o.notional / entry;
    if (qty == null) {
      const n = Math.min(equity * cfg.max_position_pct / 100, S.acc.cash * 0.9);
      if (n < cfg.min_notional) throw httpErr(409, 'موجودی نقدی کافی نیست');
      qty = n / entry;
    }
    const notional = qty * entry;
    if (notional < cfg.min_notional) throw httpErr(409, `حداقل حجم معامله ${cfg.min_notional} دلار است`);
    // basic TP/SL sanity
    if (o.tp && ((dir === 'long' && o.tp <= entry) || (dir === 'short' && o.tp >= entry))) throw httpErr(409, 'حد سود نسبت به جهت معامله معتبر نیست');
    if (o.sl && ((dir === 'long' && o.sl >= entry) || (dir === 'short' && o.sl <= entry))) throw httpErr(409, 'حد ضرر نسبت به جهت معامله معتبر نیست');
    if (dir === 'long' && notional > S.acc.cash + 1e-9) throw httpErr(409, 'موجودی نقدی برای این معامله کافی نیست');
    if (dir === 'short' && notional > equity * cfg.max_position_pct / 100 + 1e-9) throw httpErr(409, 'حجم شورت از سقف مجاز درصد موقعیت بیشتر است');
    const fee = notional * feePct(o.market);
    if (dir === 'long') S.acc.cash -= notional + fee; else S.acc.cash += notional - fee;
    const pos = {
      id: ++S.ids.pos, bot_id: o.bot ? o.bot.id : null, signal_id: o.signalId || null, symbol: o.symbol, market: o.market,
      side: dir, qty, entry_price: entry, entry_fee: fee, tp_price: o.tp || null, sl_price: o.sl || null,
      status: 'open', entry_time: iso(), sim: simulated,
    };
    S.positions.unshift(pos);
    save();
    emit('trade_open', { pos });
    return pos;
  }

  async function closePosition(pos, reason, exitPrice) {
    if (pos.status !== 'open') return pos;
    if (exitPrice == null) {
      const { q, simulated } = await Data.quote(pos.market, pos.symbol);
      exitPrice = slipPrice((!!pos.sim === simulated) ? q.price : pos.entry_price, pos.market, pos.side === 'long' ? 'sell' : 'buy');
    }
    const fee = pos.qty * exitPrice * feePct(pos.market);
    const gross = (exitPrice - pos.entry_price) * pos.qty * sgn(pos);
    const pnl = gross - pos.entry_fee - fee;
    if (pos.side === 'long') S.acc.cash += pos.qty * exitPrice - fee; else S.acc.cash -= pos.qty * exitPrice + fee;
    const invested = pos.qty * pos.entry_price;
    Object.assign(pos, { status: 'closed', exit_price: exitPrice, exit_fee: fee, exit_time: iso(), close_reason: reason,
      pnl: r2(pnl), pnl_pct: invested > 0 ? r2(pnl / invested * 100, 4) : 0 });
    if (pos.bot_id) {
      const b = S.bots.find(x => x.id === pos.bot_id);
      if (b) { b.trades++; if (pos.pnl > 0) b.wins++; else b.losses++; b.realized_pnl += pos.pnl; }
    }
    save();
    emit('trade_close', { pos });
    return pos;
  }

  const histRow = r => ({
    id: r.id, symbol: r.symbol, market: r.market, side: r.side, qty: r.qty, entry_price: r.entry_price, exit_price: r.exit_price,
    pnl: r.pnl, pnl_pct: r.pnl_pct, close_reason: r.close_reason, bot_id: r.bot_id, entry_time: r.entry_time, exit_time: r.exit_time,
  });

  async function wallet() {
    const open = S.positions.filter(p => p.status === 'open');
    const closed = S.positions.filter(p => p.status === 'closed').sort((a, b) => Date.parse(b.exit_time) - Date.parse(a.exit_time));
    const holdings = []; let unreal = 0;
    for (const p of open) {
      const mark = await markOf(p);
      const val = p.qty * mark * sgn(p), u = (mark - p.entry_price) * p.qty * sgn(p);
      unreal += u;
      holdings.push({ position_id: p.id, symbol: p.symbol, market: p.market, side: p.side, qty: p.qty, entry_price: p.entry_price,
        mark_price: mark, value: val, unrealized_pnl: r2(u), tp_price: p.tp_price, sl_price: p.sl_price, entry_time: p.entry_time });
    }
    const equity = S.acc.cash + holdings.reduce((s, h) => s + h.value, 0);
    const totalPnl = closed.reduce((s, r) => s + (r.pnl || 0), 0);
    const wins = closed.filter(r => r.pnl > 0).length, init = S.acc.initial, dp = dailyPnl();
    return {
      cash: r2(S.acc.cash), equity: r2(equity), initial_capital: init, total_pnl: r2(totalPnl),
      total_pnl_pct: init ? r2(totalPnl / init * 100, 4) : 0, unrealized_pnl: r2(unreal), daily_pnl: r2(dp),
      daily_pnl_pct: equity ? r2(dp / equity * 100, 4) : 0, return_pct: init ? r2((equity / init - 1) * 100, 4) : 0,
      open_positions: open.length, closed_trades: closed.length, wins, losses: closed.length - wins,
      win_rate: closed.length ? Math.round(wins / closed.length * 1000) / 10 : null,
      fees_total: r2(closed.reduce((s, r) => s + (r.entry_fee || 0) + (r.exit_fee || 0), 0)),
      holdings, history: closed.slice(0, 200).map(histRow), equity_curve: S.equity.slice(-500),
    };
  }

  async function resetAccount(capital) {
    const cap = capital && capital >= 100 && capital <= 10000000 ? +capital : S.acc.initial;
    S.positions = []; S.acc.cash = cap; S.acc.initial = cap; S.risk.initial_capital = cap; S.equity = []; S.emergency = false;
    S.bots.forEach(b => Object.assign(b, { status: 'stopped', enabled: false, trades: 0, wins: 0, losses: 0, realized_pnl: 0, halted_reason: '' }));
    save();
    return { cash: cap, initial_capital: cap };
  }

  let monitoring = false;
  async function monitorTpSl() {
    if (monitoring) return; monitoring = true;
    try {
      for (const p of S.positions.filter(x => x.status === 'open' && (x.tp_price || x.sl_price))) {
        const { q, simulated } = await Data.quote(p.market, p.symbol);
        if (!!p.sim !== simulated || !(q.price > 0)) continue;
        const m = q.price;
        // trailing stop + breakeven for bots whose strategy asks for it (locks in profit as price moves our way)
        const bt = p.bot_id && S.bots.find(b => b.id === p.bot_id);
        if (bt && STRAT[bt.strategy] && STRAT[bt.strategy].trail && p.sl_price) {
          if (!p.risk0) p.risk0 = Math.abs(p.entry_price - p.sl_price);
          const R = p.risk0, dir = p.side === 'long' ? 1 : -1, gain = (m - p.entry_price) * dir;
          if (R > 0) {
            let ns = null;
            if (gain >= 1.5 * R) ns = m - dir * 0.8 * R;
            else if (gain >= 1.0 * R) ns = p.entry_price + dir * 0.1 * R;
            if (ns != null && ((dir > 0 && ns > p.sl_price) || (dir < 0 && ns < p.sl_price))) { p.sl_price = ns; save(); }
          }
        }
        if (p.side === 'long') {
          if (p.tp_price && m >= p.tp_price) await closePosition(p, 'tp', p.tp_price);
          else if (p.sl_price && m <= p.sl_price) await closePosition(p, 'sl', p.sl_price);
        } else {
          if (p.tp_price && m <= p.tp_price) await closePosition(p, 'tp', p.tp_price);
          else if (p.sl_price && m >= p.sl_price) await closePosition(p, 'sl', p.sl_price);
        }
      }
    } finally { monitoring = false; }
  }
  let lastEq = 0;
  async function recordEquity(force) {
    if (!force && Date.now() - lastEq < 55000) return;
    lastEq = Date.now();
    S.equity.push({ t: iso(), equity: r2(await equityNow(), 2) });
    save();
  }

  // ======================= ML (logistic regression, walk-forward) =======================
  const FEATS = ['ret1', 'ret5', 'ret20', 'rsi', 'rsi9', 'macd', 'macd_hist', 'bb_pos', 'atr_norm', 'adx', 'stoch_k', 'stoch_d', 'vwap_dist', 'vol_z', 'ema20_dist', 'ema50_dist'];
  function featureRow(d, i) {
    const c = d.c[i], v = k => d[k][i];
    return [v('ret1') * 100, v('ret5') * 100, v('ret20') * 100, v('rsi'), v('rsi9'), v('macd') / c * 100, v('macd_hist') / c * 100, v('bb_pos'),
      v('atr') / c * 100, v('adx'), v('stoch_k'), v('stoch_d'), (c - v('vwap')) / v('vwap') * 100, v('vol_z'), (c - v('ema20')) / v('ema20') * 100, (c - v('ema50')) / v('ema50') * 100];
  }
  const sigmoid = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  function fitLogReg(X, y, epochs) {
    const n = X.length, m = X[0].length;
    const mu = new Array(m).fill(0), sd = new Array(m).fill(0);
    X.forEach(r => r.forEach((x, j) => { mu[j] += x / n; }));
    X.forEach(r => r.forEach((x, j) => { sd[j] += (x - mu[j]) * (x - mu[j]) / n; }));
    for (let j = 0; j < m; j++) sd[j] = Math.sqrt(sd[j]) || 1;
    const Z = X.map(r => r.map((x, j) => (x - mu[j]) / sd[j]));
    const w = new Array(m).fill(0); let b = 0; const lr = 0.15, l2 = 0.02;
    for (let e = 0; e < (epochs || 300); e++) {
      const gw = new Array(m).fill(0); let gb = 0;
      for (let i = 0; i < n; i++) {
        let z = b; for (let j = 0; j < m; j++) z += w[j] * Z[i][j];
        const err = sigmoid(z) - y[i];
        for (let j = 0; j < m; j++) gw[j] += err * Z[i][j];
        gb += err;
      }
      for (let j = 0; j < m; j++) w[j] -= lr * (gw[j] / n + l2 * w[j]);
      b -= lr * gb / n;
    }
    return { w, b, mu, sd };
  }
  const predictRaw = (mod, x) => sigmoid(mod.b + x.reduce((s, v, j) => s + mod.w[j] * (v - mod.mu[j]) / mod.sd[j], 0));
  function auc(y, p) {
    const idx = p.map((v, i) => i).sort((a, b) => p[a] - p[b]);
    let rankSum = 0, pos = 0;
    idx.forEach((k, r) => { if (y[k] === 1) { rankSum += r + 1; pos++; } });
    const neg = y.length - pos;
    return pos && neg ? (rankSum - pos * (pos + 1) / 2) / (pos * neg) : null;
  }
  const accuracy = (y, p) => y.reduce((s, v, i) => s + ((p[i] > 0.5 ? 1 : 0) === v ? 1 : 0), 0) / y.length;

  function dataset(d, horizon) {
    const X = [], y = [];
    for (let i = 0; i < d.n - horizon; i++) {
      const row = featureRow(d, i);
      if (!row.every(Number.isFinite)) continue;
      const fwd = d.c[i + horizon] / d.c[i] - 1, thr = d.atr[i] / d.c[i] * 0.6;
      if (!Number.isFinite(thr)) continue;
      X.push(row); y.push(fwd > thr ? 1 : 0);
    }
    return { X, y };
  }
  async function trainModel(market, symbol, tf) {
    const { ks, simulated } = await Data.klines(market, symbol, tf, 1000);
    if (simulated) throw httpErr(503, 'آموزش مدل روی داده شبیه‌سازی انجام نمی‌شود؛ منبع داده واقعی در دسترس نیست');
    const horizon = 8, d = TA.addIndicators(ks), { X, y } = dataset(d, horizon), n = X.length;
    if (n < 400) return { trained: false, message: 'داده کافی برای آموزش مدل وجود ندارد (حداقل ۴۰۰ کندل)' };
    await new Promise(r => setTimeout(r, 20));
    const split = Math.floor(n * 0.8), Xtr = X.slice(0, split), ytr = y.slice(0, split), Xte = X.slice(split), yte = y.slice(split);
    const cv = [];
    for (let f = 1; f <= 3; f++) {   // expanding-window walk-forward folds inside the training part
      const a = Math.floor(split * (0.4 + 0.15 * (f - 1))), b = Math.floor(split * (0.4 + 0.15 * f));
      if (b - a < 30) continue;
      const m = fitLogReg(Xtr.slice(0, a), ytr.slice(0, a), 150);
      const p = Xtr.slice(a, b).map(x => predictRaw(m, x));
      cv.push({ acc: r2(accuracy(ytr.slice(a, b), p), 3), auc: auc(ytr.slice(a, b), p) == null ? null : r2(auc(ytr.slice(a, b), p), 3) });
    }
    const model = fitLogReg(Xtr, ytr, 300);
    const pt = Xte.map(x => predictRaw(model, x)), a = auc(yte, pt);
    const metrics = {
      cv, test_accuracy: r2(accuracy(yte, pt), 3), test_auc: a == null ? null : r2(a, 3), n_samples: n, horizon_bars: horizon,
      note: 'معیارها روی داده خارج از نمونه محاسبه شده‌اند؛ عملکرد گذشته تضمین آینده نیست',
    };
    S.models[market + '|' + symbol + '|' + tf] = { model, metrics, trained_at: iso(), horizon };
    save();
    return { trained: true, metrics };
  }
  function predictProb(market, symbol, tf, d) {
    const m = S.models[market + '|' + symbol + '|' + tf];
    if (!m) return null;
    // a model that is no better than a coin-flip out of sample must not influence signals
    if (m.metrics.test_auc != null && m.metrics.test_auc < 0.52) return null;
    const x = featureRow(d, d.n - 1);
    if (!x.every(Number.isFinite)) return null;
    return { prob_up: r2(predictRaw(m.model, x), 3), horizon_bars: m.horizon, test_auc: m.metrics.test_auc, test_accuracy: m.metrics.test_accuracy, n_samples: m.metrics.n_samples, note: m.metrics.note };
  }

  // auto-(re)training in the background: first use, then every 6 hours, only on real data
  const training = {};
  function autoTrain(market, symbol, tf, simulated) {
    if (simulated) return;
    const key = market + '|' + symbol + '|' + tf, m = S.models[key];
    if (training[key] || (m && Date.now() - new Date(m.trained_at).getTime() < 6 * 3600000)) return;
    if (Object.keys(training).length >= 2) return;
    training[key] = true;
    setTimeout(() => { trainModel(market, symbol, tf).catch(() => null).finally(() => { delete training[key]; }); }, 300);
  }

  // ======================= analysis / asset detail =======================
  async function analyze(market, symbol, tf, limit) {
    const inf = Data.info(market, symbol);
    if (!inf) throw httpErr(404, 'دارایی یافت نشد');
    if (!TFS.includes(tf)) throw httpErr(400, 'تایم‌فریم نامعتبر است');
    limit = clamp(parseInt(limit) || 180, 60, 500);
    const [{ q, source, simulated: qsim }, kl] = await Promise.all([Data.quote(market, symbol), Data.klines(market, symbol, tf, 500)]);
    if (kl.ks.length < 60) throw httpErr(503, 'تاریخچه قیمت کافی برای این دارایی در دسترس نیست');
    const d = TA.addIndicators(kl.ks);
    const trend = TA.detectTrend(d), vol = TA.volatilityRegime(d), regime = TA.classifyRegime(trend, vol, trend.adx);
    const levels = TA.findLevels(d), patterns = TA.candlePatterns(d), volume = TA.volumeAnalysis(d);
    const mtfDetails = {};
    await Promise.all(['1h', '4h', '1d'].map(async tf2 => {
      try {
        const k2 = await Data.klines(market, symbol, tf2, 260);
        if (k2.ks.length >= 220) mtfDetails[tf2] = TA.detectTrend(TA.addIndicators(k2.ks)).direction;
      } catch (_) { /* best effort */ }
    }));
    if (!mtfDetails[tf]) mtfDetails[tf] = trend.direction;
    const mtf = TA.multiTimeframe(mtfDetails);
    const prob = predictProb(market, symbol, tf, d);
    autoTrain(market, symbol, tf, !!(kl.simulated || qsim));
    const mh = isOpen(market, symbol);
    const parts = [];
    parts.push(trend.direction !== 'range' ? `روند غالب ${TA.TF_DIR_FA[trend.direction]} است (قدرت ${trend.strength.toFixed(0)} از ۱۰۰).` : 'بازار در وضعیت رنج و بدون روند مشخص است.');
    parts.push(TA.REGIME_FA[regime] + '.', vol.fa + '.', volume.fa + '.', mtf.fa + '.');
    if (prob) parts.push(`مدل یادگیری ماشین احتمال حرکت صعودی را ${(prob.prob_up * 100).toFixed(0)}٪ برآورد می‌کند (کمکی و غیرقطعی).`);
    const nView = Math.min(limit, d.n), from = d.n - nView, sl = k => TA.tail(d[k], nView);
    const m = S.models[market + '|' + symbol + '|' + tf];
    const sigs = S.signals.filter(s => s.symbol === symbol && s.market === market).slice(0, 5)
      .map(s => ({ id: s.id, type: s.type, quality: s.quality, timeframe: s.timeframe, status: sigStatus(s), created_at: s.created_at }));
    return {
      symbol, market, name: inf.name, display: inf.display, market_open: mh.open, market_status: mh.status,
      price: q.price, price_irt: Data.toIrt(q), irt_rate: Data.irtRate(), irt_source: (Data.getStatus().irtSource || ''), change_24h: q.change_24h, high_24h: q.high_24h, low_24h: q.low_24h, volume_24h: q.volume_24h,
      source: kl.source || source, price_source: source, price_simulated: !!qsim, simulated: !!(kl.simulated || qsim), timeframe: tf, timeframe_fa: TF_FA[tf],
      candles: kl.ks.slice(from).map(k => [k.t, k.o, k.h, k.l, k.c, k.v]),
      indicators: {
        ema20: sl('ema20'), ema50: sl('ema50'), bb_upper: sl('bb_upper'), bb_lower: sl('bb_lower'), vwap: sl('vwap'),
        rsi: TA.last(d.rsi), macd: TA.last(d.macd), macd_signal: TA.last(d.macd_sig), macd_hist: TA.last(d.macd_hist),
        atr: TA.last(d.atr), adx: TA.last(d.adx), stoch_k: TA.last(d.stoch_k), stoch_d: TA.last(d.stoch_d), sma50: TA.last(d.sma50),
      },
      supports: levels.supports, resistances: levels.resistances,
      ai: {
        trend, regime, regime_fa: TA.REGIME_FA[regime], volatility: vol, volume, mtf,
        patterns: patterns.map(p => TA.PATTERNS_FA[p] || p),
        ml: prob || { available: false, note: 'مدل آماری برای این دارایی هنوز آموزش ندیده است' },
        ml_trained_at: m ? m.trained_at : null,
        disclaimer: 'این تحلیل به‌صورت خودکار تولید شده است و توصیه سرمایه‌گذاری نیست؛ هیچ تضمینی برای سود وجود ندارد.',
        summary: parts.join(' '),
      },
      recent_signals: sigs,
    };
  }

  // ======================= signals =======================
  function sigStatus(s) { return (s.status === 'active' && Date.parse(s.valid_until) < Date.now()) ? 'expired' : s.status; }
  function sigDict(s) {
    return Object.assign({}, s, { status: sigStatus(s), strategy_fa: STRATEGY_FA[s.strategy] || s.strategy, timeframe_fa: TF_FA[s.timeframe] || s.timeframe });
  }
  async function createSignal(market, symbol, tf, strategyKey, botId) {
    const strat = STRAT[strategyKey], inf = Data.info(market, symbol);
    if (!strat || !inf) return null;
    const kl = await Data.klines(market, symbol, tf, 400);
    if (kl.ks.length < 220) return null;
    const d = TA.addIndicators(kl.ks), { q } = await Data.quote(market, symbol);
    const trend = TA.detectTrend(d), vol = TA.volatilityRegime(d), regime = TA.classifyRegime(trend, vol, trend.adx);
    const mtf = TA.multiTimeframe({ [tf]: trend.direction }), patterns = TA.candlePatterns(d);
    const prob = predictProb(market, symbol, tf, d);
    const dec = TA.evaluate(d, d.n - 1, strat, regime, prob ? prob.prob_up : null);
    const reasons = dec.reasons.slice();
    [TA.REGIME_FA[regime], `روند تایم‌فریم فعلی: ${TA.TF_DIR_FA[trend.direction]} (قدرت ${trend.strength.toFixed(0)} از ۱۰۰)`, mtf.fa, vol.fa]
      .concat(patterns.map(p => TA.PATTERNS_FA[p])).filter(Boolean).forEach(r => reasons.push(r));
    const sig = {
      id: ++S.ids.sig, symbol, market, name: inf.name, type: dec.action, entry: q.price, tp: dec.tp, sl: dec.sl, rr: dec.rr,
      timeframe: tf, strategy: strategyKey, quality: dec.quality, reasons, ml_prob: prob ? prob.prob_up : null,
      ml_note: TA.ML_DISCLAIMER, bot_id: botId || null, simulated: kl.simulated,
      status: dec.action === 'no_trade' ? 'expired' : 'active', created_at: iso(), valid_until: iso(Date.now() + (TTL_H[tf] || 12) * 3600000),
    };
    S.signals.unshift(sig); save();
    emit('signal', { sig });
    return sig;
  }

  // ======================= bots =======================
  function botDict(b) {
    return {
      id: b.id, name: b.name, strategy: b.strategy, strategy_fa: STRATEGY_FA[b.strategy] || b.strategy, market: b.market, timeframe: b.timeframe,
      symbols: b.symbols.slice(), capital: b.capital, risk_pct: b.risk_pct, max_open: b.max_open, enabled: b.enabled, status: b.status,
      halted_reason: b.halted_reason || '', trades: b.trades, wins: b.wins, losses: b.losses, realized_pnl: r2(b.realized_pnl, 4),
      win_rate: b.trades ? Math.round(b.wins / b.trades * 1000) / 10 : null, last_run_at: b.last_run_at || null, created_at: b.created_at,
    };
  }
  function ensureDefaultBot() {
    if (S.bots.length) return;
    S.bots.push({ id: ++S.ids.bot, name: 'ربات نمونه (معاملات روزانه)', strategy: 'day', market: 'crypto', timeframe: '1h', symbols: ['BTCUSDT', 'ETHUSDT'],
      capital: 2000, risk_pct: 0.75, max_open: 2, enabled: false, status: 'stopped', halted_reason: '', trades: 0, wins: 0, losses: 0,
      realized_pnl: 0, last_run_at: null, created_at: iso() });
    save();
  }
  function haltBot(b, reason) { b.enabled = false; b.status = 'halted'; b.halted_reason = String(reason).slice(0, 200); save(); emit('bot_halt', { bot: b, reason }); }
  function validateBot(body) {
    if (!STRAT[body.strategy]) throw httpErr(400, 'استراتژی نامعتبر است');
    if (!MARKETS.includes(body.market)) throw httpErr(400, 'بازار نامعتبر است');
    if (!TFS.includes(body.timeframe)) throw httpErr(400, 'تایم‌فریم نامعتبر است');
    if (!body.symbols || !body.symbols.length) throw httpErr(400, 'حداقل یک دارایی انتخاب کنید');
    if (!(body.capital > 0) || !(body.risk_pct > 0)) throw httpErr(400, 'سرمایه و ریسک باید مثبت باشند');
  }
  let botBusy = false;
  async function runBots() {
    if (botBusy) return; botBusy = true;
    try {
      for (const b of S.bots.filter(x => x.enabled)) await runBotCycle(b);
    } finally { botBusy = false; }
  }
  async function runBotCycle(bot) {
    const strat = STRAT[bot.strategy];
    if (!strat) return;
    if (S.emergency) { haltBot(bot, 'توقف اضطراری حساب فعال است'); return; }
    bot.last_run_at = iso();
    for (const symbol of bot.symbols) {
      if (!Data.info(bot.market, symbol) || !isOpen(bot.market, symbol).open) continue;
      let d, dec, kl;
      try {
        kl = await Data.klines(bot.market, symbol, bot.timeframe, 400);
        if (kl.ks.length < 220) continue;
        if (kl.simulated && !S.allow_sim_bots) continue;   // honesty rule: bots trade on real data unless explicitly allowed
        d = TA.addIndicators(kl.ks);
        const trend = TA.detectTrend(d), vol = TA.volatilityRegime(d), regime = TA.classifyRegime(trend, vol, trend.adx);
        const prob = predictProb(bot.market, symbol, bot.timeframe, d);
        dec = TA.evaluate(d, d.n - 1, strat, regime, prob ? prob.prob_up : null);
      } catch (_) { continue; }
      // manage exits: max hold + opposite signal
      const tfSec = Data.TF_SEC[bot.timeframe] || 3600;
      for (const p of S.positions.filter(x => x.bot_id === bot.id && x.status === 'open' && x.symbol === symbol)) {
        if ((Date.now() - Date.parse(p.entry_time)) / 1000 > strat.max_hold * tfSec) await closePosition(p, 'max_hold');
        else if ((dec.action === 'buy' || dec.action === 'sell') && (dec.action === 'buy' ? 'long' : 'short') !== p.side) await closePosition(p, 'bot_signal');
      }
      if ((dec.action === 'buy' || dec.action === 'sell') && dec.quality >= strat.min_quality) {
        const mine = S.positions.filter(p => p.bot_id === bot.id && p.status === 'open');
        if (mine.length >= bot.max_open || mine.some(p => p.symbol === symbol)) continue;
        try {
          const sig = await createSignal(bot.market, symbol, bot.timeframe, bot.strategy, bot.id);
          await openPosition({ symbol, market: bot.market, side: dec.action, tp: dec.tp, sl: dec.sl, bot, signalId: sig ? sig.id : null, riskPct: bot.risk_pct });
          if (sig) sig.status = 'executed';
          save();
        } catch (e) {
          if (e.fa && (e.fa.includes('حد ضرر روزانه') || e.fa.includes('توقف اضطراری'))) { haltBot(bot, e.fa); return; }
        }
      }
    }
    save();
  }
  async function emergencyStop(closePositions) {
    S.bots.forEach(b => { if (b.enabled) { b.enabled = false; b.status = 'halted'; b.halted_reason = 'توقف اضطراری توسط کاربر'; } });
    S.emergency = true;
    let closed = 0;
    if (closePositions) for (const p of S.positions.filter(x => x.status === 'open')) { await closePosition(p, 'emergency'); closed++; }
    save();
    return { stopped_bots: S.bots.length, closed_positions: closed };
  }

  // ======================= backtest =======================
  function runBacktest(ks, key, capital, riskPct, feePctV, slipBps, dailyLimit, maxPosPct, minNotional) {
    dailyLimit = dailyLimit == null ? 3 : dailyLimit; maxPosPct = maxPosPct == null ? 25 : maxPosPct; minNotional = minNotional == null ? 10 : minNotional;
    const strat = STRAT[key], d = TA.addIndicators(ks), n = d.n, warm = 220;
    if (n < warm + 20) throw httpErr(400, 'داده تاریخی برای بک‌تست کافی نیست (حداقل ۲۴۰ کندل لازم است)');
    const regimes = TA.regimeSeries(d), slip = slipBps / 10000, fee = feePctV / 100;
    const { o, h, l, c, t } = d;
    let cash = capital, pos = null, day = null, dayPnl = 0;
    const trades = [], curve = [];
    const eqAt = p => pos ? cash + pos.qty * p * (pos.side === 'long' ? 1 : -1) : cash;
    function close(i, price, reason) {
      const feeOut = pos.qty * price * fee, gross = (price - pos.entry) * pos.qty * (pos.side === 'long' ? 1 : -1), pnl = gross - pos.fee_in - feeOut;
      if (pos.side === 'long') cash += pos.qty * price - feeOut; else cash -= pos.qty * price + feeOut;
      dayPnl += pnl;
      trades.push({ entry_time: pos.entry_time, exit_time: t[i], side: pos.side, qty: r2(pos.qty, 8), entry: r2(pos.entry, 8), exit: r2(price, 8),
        pnl: r2(pnl), pnl_pct: r2(pnl / (pos.qty * pos.entry) * 100, 4), reason, bars_held: i - pos.entry_i });
      pos = null;
    }
    for (let i = warm; i < n - 1; i++) {
      const dd = Math.floor(t[i] / 86400);
      if (day === null) day = dd;
      if (dd !== day) { day = dd; dayPnl = 0; }
      if (pos) {
        const nh = h[i + 1], nl = l[i + 1];
        let exited = false;
        if (pos.side === 'long') {
          if (nl <= pos.sl) { close(i, pos.sl * (1 - slip), 'sl'); exited = true; }
          else if (nh >= pos.tp) { close(i, pos.tp * (1 - slip), 'tp'); exited = true; }
        } else {
          if (nh >= pos.sl) { close(i, pos.sl * (1 + slip), 'sl'); exited = true; }
          else if (nl <= pos.tp) { close(i, pos.tp * (1 + slip), 'tp'); exited = true; }
        }
        if (!exited && (i + 1 - pos.entry_i) >= strat.max_hold) { close(i, o[i + 1], 'max_hold'); exited = true; }
        if (exited) { curve.push([t[i + 1], r2(cash, 2)]); continue; }
      } else {
        const limit = eqAt(c[i]) * dailyLimit / 100;
        const blocked = dayPnl < 0 && Math.abs(dayPnl) >= limit;
        const dec = blocked ? null : TA.evaluate(d, i, strat, regimes[i], null);
        if (dec && (dec.action === 'buy' || dec.action === 'sell') && dec.quality >= strat.min_quality) {
          const entry = dec.action === 'buy' ? o[i + 1] * (1 + slip) : o[i + 1] * (1 - slip);
          const stopDist = Math.abs(entry - dec.sl);
          if (stopDist > 0) {
            let qty = cash * riskPct / 100 / stopDist, notional = qty * entry;
            const cap = cash * maxPosPct / 100;
            if (notional > cap) { qty = cap / entry; notional = cap; }
            if (notional >= minNotional) {
              const feeIn = notional * fee;
              pos = { side: dec.action === 'buy' ? 'long' : 'short', qty, entry, fee_in: feeIn, tp: dec.tp, sl: dec.sl, entry_i: i + 1, entry_time: t[i + 1] };
              if (pos.side === 'long') cash -= notional + feeIn; else cash += notional - feeIn;
            }
          }
        }
      }
      curve.push([t[i + 1], r2(eqAt(o[i + 1]), 2)]);
    }
    if (pos) { close(n - 1, c[n - 1], 'end_of_data'); curve.push([t[n - 1], r2(cash, 2)]); }
    return btMetrics(trades, curve, capital);
  }
  function btMetrics(trades, curve, capital) {
    const wins = trades.filter(x => x.pnl > 0), losses = trades.filter(x => x.pnl <= 0);
    const gw = wins.reduce((s, x) => s + x.pnl, 0), gl = Math.abs(losses.reduce((s, x) => s + x.pnl, 0));
    const eq = curve.length ? curve.map(x => x[1]) : [capital];
    let peak = eq[0], mdd = 0;
    eq.forEach(v => { peak = Math.max(peak, v); mdd = Math.min(mdd, peak > 0 ? (v - peak) / peak * 100 : 0); });
    const final = eq[eq.length - 1], step = Math.max(1, Math.floor(curve.length / 500));
    return {
      net_profit: r2(final - capital, 4), return_pct: capital ? r2((final / capital - 1) * 100, 3) : 0, trades: trades.length,
      win_rate: trades.length ? Math.round(wins.length / trades.length * 1000) / 10 : 0, wins: wins.length, losses: losses.length,
      avg_win: wins.length ? r2(gw / wins.length, 4) : 0, avg_loss: losses.length ? r2(-gl / losses.length, 4) : 0,
      profit_factor: gl > 0 && wins.length ? r2(gw / gl, 2) : null, expectancy: trades.length ? r2((final - capital) / trades.length, 4) : 0,
      max_drawdown_pct: r2(mdd, 2), final_equity: r2(final, 2),
      best_trade: trades.length ? Math.max(...trades.map(x => x.pnl)) : 0, worst_trade: trades.length ? Math.min(...trades.map(x => x.pnl)) : 0,
      avg_hold_bars: trades.length ? r2(trades.reduce((s, x) => s + x.bars_held, 0) / trades.length, 1) : 0,
      equity_curve: curve.filter((_, i) => i % step === 0).map(([t, e]) => ({ t, equity: e })), trades_list: trades.slice(-100),
      disclaimer: 'نتایج بک‌تست با فرض اجرای کندل بعدی، کارمزد و لغزش محاسبه شده است؛ تضمین عملکرد آینده نیست',
    };
  }

  // ======================= reports =======================
  const PERIODS = { daily: 1, weekly: 7, monthly: 30 }, PERIOD_FA = { daily: 'روزانه', weekly: 'هفتگی', monthly: 'ماهانه' };
  function reportSummary(period) {
    if (!PERIODS[period]) throw httpErr(400, 'دوره نامعتبر است (daily/weekly/monthly)');
    const end = Date.now(), start = end - PERIODS[period] * 86400000;
    const trades = S.positions.filter(p => p.status === 'closed' && Date.parse(p.exit_time) >= start);
    const wins = trades.filter(t => t.pnl > 0), losses = trades.filter(t => t.pnl <= 0);
    const gw = wins.reduce((s, t) => s + t.pnl, 0), gl = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
    const pts = S.equity.filter(p => Date.parse(p.t) >= start), vals = pts.map(p => p.equity);
    let peak = vals[0] || 0, mdd = 0;
    vals.forEach(v => { peak = Math.max(peak, v); if (peak > 0) mdd = Math.min(mdd, (v - peak) / peak * 100); });
    const agg = (keyFn, extra) => {
      const m = {};
      trades.forEach(t => { const k = keyFn(t); (m[k] = m[k] || Object.assign({ pnl: 0, trades: 0 }, extra ? extra(t) : {})); m[k].pnl += t.pnl || 0; m[k].trades++; });
      return m;
    };
    const botOf = t => S.bots.find(b => b.id === t.bot_id);
    const byBot = agg(t => botOf(t) ? botOf(t).name : 'معاملات دستی'), byStrat = agg(t => botOf(t) ? STRATEGY_FA[botOf(t).strategy] : 'دستی');
    const byMkt = agg(t => t.market);
    const sorted = trades.slice().sort((a, b) => (a.pnl || 0) - (b.pnl || 0));
    const brief = t => ({ symbol: t.symbol, side: t.side, pnl: t.pnl, pnl_pct: t.pnl_pct, reason: t.close_reason, exit_time: t.exit_time });
    const step = Math.max(1, Math.floor(pts.length / 300));
    return {
      period, period_fa: PERIOD_FA[period], start: iso(start), end: iso(end), trades: trades.length, wins: wins.length, losses: losses.length,
      win_rate: trades.length ? Math.round(wins.length / trades.length * 1000) / 10 : null, realized_pnl: r2(trades.reduce((s, t) => s + (t.pnl || 0), 0), 4),
      avg_win: wins.length ? r2(gw / wins.length, 4) : null, avg_loss: losses.length ? r2(-gl / losses.length, 4) : null,
      profit_factor: gl > 0 && wins.length ? r2(gw / gl, 2) : null,
      fees_total: r2(trades.reduce((s, t) => s + (t.entry_fee || 0) + (t.exit_fee || 0), 0), 4), max_drawdown_pct: r2(mdd, 2),
      equity_start: vals.length ? r2(vals[0], 2) : null, equity_end: vals.length ? r2(vals[vals.length - 1], 2) : null,
      equity_curve: pts.filter((_, i) => i % step === 0),
      by_bot: Object.entries(byBot).map(([name, v]) => Object.assign({ name }, v)),
      by_strategy: Object.entries(byStrat).map(([name, v]) => Object.assign({ name }, v)),
      by_market: Object.entries(byMkt).map(([market, v]) => Object.assign({ market }, v)),
      best_trades: sorted.slice(-5).reverse().map(brief), worst_trades: sorted.slice(0, 5).map(brief),
    };
  }
  function tradesCsv(period) {
    const start = Date.now() - (PERIODS[period] || 30) * 86400000;
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['شناسه', 'دارایی', 'بازار', 'سمت', 'حجم', 'قیمت ورود', 'قیمت خروج', 'سود/زیان (دلار)', 'درصد', 'علت بستن', 'ربات', 'زمان ورود', 'زمان خروج']];
    const why = { tp: 'حد سود', sl: 'حد ضرر', manual: 'دستی', emergency: 'اضطراری', max_hold: 'پایان مهلت', bot_signal: 'سیگنال ربات' };
    S.positions.filter(p => p.status === 'closed' && Date.parse(p.exit_time) >= start).forEach(t => {
      const b = S.bots.find(x => x.id === t.bot_id);
      rows.push([t.id, t.symbol, t.market, t.side === 'long' ? 'خرید' : 'فروش شورت', t.qty, t.entry_price, t.exit_price, t.pnl, t.pnl_pct, why[t.close_reason] || t.close_reason || '', b ? b.name : '', t.entry_time, t.exit_time]);
    });
    return '﻿' + rows.map(r => r.map(q).join(',')).join('\n');
  }

  // ======================= news (public RSS through a CORS-friendly JSON gateway) =======================
  const FEEDS = [
    { key: 'irna', name_fa: 'ایرنا', url: 'https://www.irna.ir/rss' },
    { key: 'isna', name_fa: 'ایسنا', url: 'https://www.isna.ir/rss' },
    { key: 'eghtesadonline', name_fa: 'اقتصادآنلاین', url: 'https://www.eghtesadonline.com/rss' },
    { key: 'donya', name_fa: 'دنیای اقتصاد', url: 'https://www.donya-e-eqtesad.com/rss' },
    { key: 'cointelegraph', name_fa: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  ];
  let newsCache = { ts: 0, items: [], status: {} };
  const strip = (s, n) => { const t = String(s || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
  const safeUrl = u => { try { const x = new URL(u); return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : ''; } catch (_) { return ''; } };
  async function loadNews() {
    if (Date.now() - newsCache.ts < 600000 && newsCache.items.length) return newsCache;
    const items = [], status = {};
    await Promise.all(FEEDS.map(async f => {
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 9000);
      try {
        const r = await fetch('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(f.url), { signal: ctrl.signal });
        const j = await r.json();
        if (j.status !== 'ok') throw new Error('bad status');
        (j.items || []).forEach(it => {
          const link = safeUrl(it.link);
          if (!it.title || !link) return;
          const ts = Date.parse(String(it.pubDate || '').replace(' ', 'T') + 'Z');
          items.push({ title: strip(it.title, 160), link, summary: strip(it.description || it.content, 220), source: f.key, source_fa: f.name_fa, published: isNaN(ts) ? null : iso(ts) });
        });
        status[f.key] = 'ok';
      } catch (_) { status[f.key] = 'failed'; } finally { clearTimeout(t); }
    }));
    items.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
    newsCache = { ts: Date.now(), items, status };
    return newsCache;
  }

  // ======================= router =======================
  const routes = [];
  const route = (method, re, fn) => routes.push([method, re, fn]);
  const MKT_OPEN = (m, sym) => isOpen(m, sym);

  route('GET', /^\/api\/health$/, async () => ({ status: 'ok', app: 'AI Trader Pro (standalone)', version: VERSION, mode: 'standalone_browser' }));
  route('GET', /^\/api\/markets\/overview$/, async () => ({ markets: await Data.overview(MKT_OPEN), server_time: null }));
  route('GET', /^\/api\/dashboard$/, async () => {
    const [w, ov] = await Promise.all([wallet(), Data.overview(MKT_OPEN)]);
    ensureDefaultBot();
    const sigs = S.signals.map(sigDict).filter(s => s.status === 'active').sort((a, b) => b.quality - a.quality).slice(0, 8);
    const movers = MARKETS.map(m => ({
      market: m, market_fa: MARKET_FA[m], open: ov[m].open, status: ov[m].status,
      top: ov[m].assets.filter(a => a.price && a.change_24h != null).sort((a, b) => b.change_24h - a.change_24h).slice(0, 4),
    }));
    const keys = ['cash', 'equity', 'initial_capital', 'total_pnl', 'total_pnl_pct', 'daily_pnl', 'daily_pnl_pct', 'return_pct', 'open_positions', 'closed_trades', 'wins', 'losses', 'win_rate', 'unrealized_pnl'];
    const wl = {}; keys.forEach(k => { wl[k] = w[k]; }); wl.equity_irt = Data.irtRate() ? w.equity * Data.irtRate() : null;
    return { wallet: wl, equity_curve: w.equity_curve.slice(-300), bots: S.bots.map(botDict), running_bots: S.bots.filter(b => b.enabled).length,
      opportunities: sigs, movers, recent_trades: w.history.slice(0, 8), emergency_stop: S.emergency };
  });
  route('GET', /^\/api\/assets\/([^/]+)\/([^/]+)$/, (m, q) => analyze(m[1], decodeURIComponent(m[2]), q.get('timeframe') || '1h', q.get('limit')));
  route('POST', /^\/api\/assets\/([^/]+)\/([^/]+)\/train$/, async (m, q) => {
    if (!Data.info(m[1], decodeURIComponent(m[2]))) throw httpErr(404, 'دارایی یافت نشد');
    return trainModel(m[1], decodeURIComponent(m[2]), q.get('timeframe') || '1h');
  });
  route('GET', /^\/api\/wallet$/, () => wallet());
  route('POST', /^\/api\/wallet\/reset$/, (m, q, b) => resetAccount(b && b.capital));
  route('POST', /^\/api\/trade$/, async (m, q, b) => {
    if (!MARKETS.includes(b.market)) throw httpErr(400, 'بازار نامعتبر است');
    if (b.qty == null && b.notional == null && b.sl_price == null) throw httpErr(400, 'حجم معامله یا حد ضرر را مشخص کنید');
    const p = await openPosition({ symbol: b.symbol, market: b.market, side: b.side, qty: b.qty, notional: b.notional, tp: b.tp_price, sl: b.sl_price });
    return { position_id: p.id, side: p.side, qty: p.qty, entry_price: p.entry_price, message: 'معامله آزمایشی با موفقیت باز شد' };
  });
  route('GET', /^\/api\/positions$/, async (m, q) => {
    const st = q.get('status') || 'open';
    const rows = S.positions.filter(p => st === 'open' || st === 'closed' ? p.status === st : true)
      .sort((a, b) => Date.parse(b.entry_time) - Date.parse(a.entry_time)).slice(0, 200);
    return { positions: rows.map(p => ({ id: p.id, symbol: p.symbol, market: p.market, side: p.side, qty: p.qty, entry_price: p.entry_price, entry_time: p.entry_time,
      tp_price: p.tp_price, sl_price: p.sl_price, status: p.status, exit_price: p.exit_price == null ? null : p.exit_price, pnl: p.pnl == null ? null : p.pnl,
      pnl_pct: p.pnl_pct == null ? null : p.pnl_pct, close_reason: p.close_reason || null, bot_id: p.bot_id, exit_time: p.exit_time || null })) };
  });
  route('POST', /^\/api\/positions\/(\d+)\/close$/, async m => {
    const p = S.positions.find(x => x.id === +m[1]);
    if (!p) throw httpErr(404, 'معامله یافت نشد');
    if (p.status !== 'open') throw httpErr(400, 'این معامله قبلاً بسته شده است');
    await closePosition(p, 'manual');
    return { closed: true, pnl: p.pnl, pnl_pct: p.pnl_pct };
  });
  route('GET', /^\/api\/signals$/, async (m, q) => {
    const st = q.get('status'), mk = q.get('market');
    let rows = S.signals.map(sigDict);
    if (mk) rows = rows.filter(s => s.market === mk);
    if (st) rows = rows.filter(s => s.status === st || (st === 'buy' || st === 'sell' ? s.type === st && s.status === 'active' : false));
    return { signals: rows.slice(0, 50) };
  });
  route('POST', /^\/api\/signals\/generate$/, async (m, q, b) => {
    if (!MARKETS.includes(b.market) || !TFS.includes(b.timeframe || '1h')) throw httpErr(400, 'بازار یا تایم‌فریم نامعتبر است');
    const s = await createSignal(b.market, b.symbol, b.timeframe || '1h', b.strategy || 'day');
    if (!s) throw httpErr(503, 'تولید سیگنال ناموفق بود؛ داده کافی در دسترس نیست');
    return sigDict(s);
  });
  route('POST', /^\/api\/signals\/(\d+)\/execute$/, async m => {
    const s = S.signals.find(x => x.id === +m[1]);
    if (!s) throw httpErr(404, 'سیگنال یافت نشد');
    if (s.type !== 'buy' && s.type !== 'sell') throw httpErr(400, 'این سیگنال قابل اجرا نیست');
    if (sigStatus(s) !== 'active') throw httpErr(400, 'این سیگنال منقضی یا اجراشده است');
    const p = await openPosition({ symbol: s.symbol, market: s.market, side: s.type, tp: s.tp, sl: s.sl, signalId: s.id });
    s.status = 'executed'; save();
    return { executed: true, position_id: p.id, message: 'معامله آزمایشی باز شد' };
  });
  route('GET', /^\/api\/bots$/, async () => { ensureDefaultBot(); return { bots: S.bots.map(botDict), emergency_stop: S.emergency }; });
  route('POST', /^\/api\/bots$/, async (m, q, b) => {
    validateBot(b);
    const bot = { id: ++S.ids.bot, name: String(b.name || 'ربات').slice(0, 64), strategy: b.strategy, market: b.market, timeframe: b.timeframe, symbols: b.symbols.slice(0, 10),
      capital: +b.capital, risk_pct: clamp(+b.risk_pct, 0.05, 5), max_open: clamp(parseInt(b.max_open) || 1, 1, 10), enabled: false, status: 'stopped', halted_reason: '',
      trades: 0, wins: 0, losses: 0, realized_pnl: 0, last_run_at: null, created_at: iso() };
    S.bots.push(bot); save(); return botDict(bot);
  });
  const findBot = id => { const b = S.bots.find(x => x.id === +id); if (!b) throw httpErr(404, 'ربات یافت نشد'); return b; };
  route('POST', /^\/api\/bots\/(\d+)\/update$/, async (m, q, b) => {
    validateBot(b); const bot = findBot(m[1]);
    Object.assign(bot, { name: String(b.name || bot.name).slice(0, 64), strategy: b.strategy, market: b.market, timeframe: b.timeframe, symbols: b.symbols.slice(0, 10),
      capital: +b.capital, risk_pct: clamp(+b.risk_pct, 0.05, 5), max_open: clamp(parseInt(b.max_open) || 1, 1, 10) });
    save(); return botDict(bot);
  });
  route('POST', /^\/api\/bots\/(\d+)\/start$/, async m => {
    const bot = findBot(m[1]);
    if (S.emergency) throw httpErr(409, 'ابتدا حالت توقف اضطراری را غیرفعال کنید');
    Object.assign(bot, { enabled: true, status: 'running', halted_reason: '' }); save();
    runBots();   // first cycle right away
    return botDict(bot);
  });
  route('POST', /^\/api\/bots\/(\d+)\/stop$/, async m => { const bot = findBot(m[1]); Object.assign(bot, { enabled: false, status: 'stopped' }); save(); return botDict(bot); });
  route('DELETE', /^\/api\/bots\/(\d+)$/, async m => { findBot(m[1]); S.bots = S.bots.filter(b => b.id !== +m[1]); save(); return { deleted: true }; });
  route('GET', /^\/api\/bots\/(\d+)\/performance$/, async m => {
    const bot = findBot(m[1]);
    const closed = S.positions.filter(p => p.bot_id === bot.id && p.status === 'closed').sort((a, b) => Date.parse(b.exit_time) - Date.parse(a.exit_time));
    const wins = closed.filter(p => p.pnl > 0), losses = closed.filter(p => p.pnl <= 0);
    const gw = wins.reduce((s, p) => s + p.pnl, 0), gl = Math.abs(losses.reduce((s, p) => s + p.pnl, 0));
    let eq = 0; const curve = closed.slice().reverse().map(p => { eq += p.pnl || 0; return { t: p.exit_time, cum_pnl: r2(eq, 4) }; });
    let peak = 0, mdd = 0; curve.forEach(c => { peak = Math.max(peak, c.cum_pnl); if (peak > 0) mdd = Math.min(mdd, (c.cum_pnl - peak) / peak * 100); });
    return {
      bot: botDict(bot), trades: closed.length, win_rate: closed.length ? Math.round(wins.length / closed.length * 1000) / 10 : null,
      avg_win: wins.length ? r2(gw / wins.length, 4) : null, avg_loss: losses.length ? r2(-gl / losses.length, 4) : null,
      profit_factor: gl > 0 && wins.length ? r2(gw / gl, 2) : null, max_drawdown_pct: r2(mdd, 2),
      open_positions: S.positions.filter(p => p.bot_id === bot.id && p.status === 'open').map(p => ({ symbol: p.symbol, side: p.side, qty: p.qty, entry_price: p.entry_price, entry_time: p.entry_time })),
      recent: closed.slice(0, 20).map(p => ({ symbol: p.symbol, side: p.side, pnl: p.pnl, pnl_pct: p.pnl_pct, reason: p.close_reason, exit_time: p.exit_time })),
      equity_curve: curve.slice(-300),
    };
  });
  route('POST', /^\/api\/bots\/emergency-stop$/, (m, q) => emergencyStop(q.get('close_positions') !== 'false'));
  route('POST', /^\/api\/bots\/clear-emergency$/, async () => { S.emergency = false; save(); return { emergency_stop: false }; });
  route('POST', /^\/api\/backtest\/run$/, async (m, q, b) => {
    b = Object.assign({ market: 'crypto', symbol: 'BTCUSDT', timeframe: '1h', strategy: 'day', capital: 10000, risk_pct: 0.75, bars: 800 }, b || {});
    if (!MARKETS.includes(b.market) || !TFS.includes(b.timeframe)) throw httpErr(400, 'بازار یا تایم‌فریم نامعتبر است');
    if (!Data.info(b.market, b.symbol)) throw httpErr(400, 'دارایی نامعتبر است');
    if (!STRAT[b.strategy]) throw httpErr(400, 'استراتژی نامعتبر است');
    const kl = await Data.klines(b.market, b.symbol, b.timeframe, clamp(parseInt(b.bars) || 800, 260, 1000));
    const res = runBacktest(kl.ks, b.strategy, clamp(+b.capital || 10000, 100, 1e8), clamp(+b.risk_pct || 0.75, 0.05, 5), FEE[b.market], SLIP[b.market]);
    res.params = b; res.source = kl.source; res.simulated = kl.simulated; res.run_id = ++S.ids.run;
    S.runs.unshift({ id: res.run_id, params: b, metrics: { return_pct: res.return_pct, trades: res.trades, win_rate: res.win_rate, max_drawdown_pct: res.max_drawdown_pct, profit_factor: res.profit_factor }, created_at: iso() });
    save(); return res;
  });
  route('GET', /^\/api\/backtest\/runs$/, async () => ({ runs: S.runs.slice(0, 10) }));
  route('POST', /^\/api\/backtest\/compare$/, async (m, q, b) => {
    b = Object.assign({ market: 'crypto', symbol: 'BTCUSDT', timeframe: '1h', capital: 10000, risk_pct: 0.75 }, b || {});
    if (!Data.info(b.market, b.symbol)) throw httpErr(400, 'دارایی نامعتبر است');
    const kl = await Data.klines(b.market, b.symbol, b.timeframe, 1000);
    const out = Object.keys(STRAT).map(k => {
      try {
        const r = runBacktest(kl.ks, k, +b.capital || 10000, +b.risk_pct || 0.75, FEE[b.market], SLIP[b.market]);
        return { strategy: k, name_fa: STRAT[k].name_fa, return_pct: r.return_pct, trades: r.trades, win_rate: r.win_rate, max_drawdown_pct: r.max_drawdown_pct, profit_factor: r.profit_factor };
      } catch (_) { return { strategy: k, name_fa: STRAT[k].name_fa, error: 'داده کافی نبود' }; }
    });
    return { comparison: out, source: kl.source, simulated: kl.simulated };
  });
  route('GET', /^\/api\/reports\/summary$/, async (m, q) => reportSummary(q.get('period') || 'daily'));
  route('GET', /^\/api\/news$/, async (m, q) => {
    const c = await loadNews(), src = q.get('source');
    const lim = clamp(parseInt(q.get('limit')) || 40, 1, 100);
    const data = c.items.filter(x => !src || x.source === src);
    return { items: data.slice(0, lim), total: data.length, updated_at: iso(c.ts || Date.now()),
      sources: FEEDS.map(f => ({ key: f.key, name_fa: f.name_fa, status: c.status[f.key] || '-' })),
      note: 'اخبار از طریق درگاه RSS عمومی دریافت می‌شود؛ دسترس‌پذیری هر منبع به شبکه شما بستگی دارد.' };
  });
  route('GET', /^\/api\/settings$/, async () => ({
    risk: riskCfg(), fees: FEE, slippage_bps: SLIP, markets: MARKETS.map(k => ({ key: k, name_fa: MARKET_FA[k] })), timeframes: TFS,
    local: { allow_sim_bots: S.allow_sim_bots, created: S.created },
  }));
  route('PUT', /^\/api\/settings$/, async (m, q, b) => ({ risk: updateRisk(b || {}), local: { allow_sim_bots: S.allow_sim_bots } }));

  /** REST-like entry point used by API.* when no backend is available */
  async function handle(method, fullPath, body) {
    const [path, qs] = fullPath.split('?'), q = new URLSearchParams(qs || '');
    for (const [mth, re, fn] of routes) {
      if (mth !== method) continue;
      const m = path.match(re);
      if (m) return fn(m, q, body || {});
    }
    throw httpErr(404, 'مسیر یافت نشد');
  }

  function exportState() { return JSON.stringify(S); }
  function importState(text) {
    const j = JSON.parse(text);
    if (!j || j.v !== 2 || !j.acc || !Array.isArray(j.positions)) throw new Error('فایل پشتیبان نامعتبر است');
    S = Object.assign(fresh(), j); save();
  }
  function wipe() { try { localStorage.removeItem(KEY); } catch (_) {} S = fresh(); }

  let started = false;
  function start() {
    if (started) return; started = true;
    ensureDefaultBot();
    setInterval(() => { monitorTpSl().catch(() => {}); }, 10000);
    setInterval(() => { recordEquity().catch(() => {}); }, 20000);
    setInterval(() => { runBots().catch(() => {}); }, 30000);
    setTimeout(() => { recordEquity(true).catch(() => {}); monitorTpSl().catch(() => {}); }, 3000);
  }

  return { handle, start, exportState, importState, wipe, isOpen, VERSION, tradesCsv, flush: () => { clearTimeout(saveTimer); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {} } };
})();
