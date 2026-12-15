/* AI Trader Pro — technical analysis engine (port of backend indicators/technical/strategy).
 * All indicator series are causal (value at i only uses bars <= i), so live signals,
 * bots and the backtester share the same logic with no look-ahead.
 */
window.TA = (function () {
  const NaNv = NaN;
  const ok = v => v != null && Number.isFinite(v);

  // pandas-like ewm (adjust=False). Leading NaNs are skipped; output NaN until `minp` valid obs seen.
  function ewm(arr, alpha, minp) {
    const out = new Array(arr.length).fill(NaNv);
    let prev = null, cnt = 0;
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (!ok(x)) { continue; }
      prev = prev === null ? x : alpha * x + (1 - alpha) * prev;
      cnt++;
      if (cnt >= minp) out[i] = prev;
    }
    return out;
  }
  const ema = (arr, p) => ewm(arr, 2 / (p + 1), p);
  function rolling(arr, p, fn) {
    const out = new Array(arr.length).fill(NaNv);
    for (let i = p - 1; i < arr.length; i++) {
      const w = arr.slice(i - p + 1, i + 1);
      if (w.every(ok)) out[i] = fn(w);
    }
    return out;
  }
  const mean = w => w.reduce((s, x) => s + x, 0) / w.length;
  const std0 = w => { const m = mean(w); return Math.sqrt(w.reduce((s, x) => s + (x - m) * (x - m), 0) / w.length); };
  const sma = (arr, p) => rolling(arr, p, mean);

  function rsi(c, p) {
    const gain = [NaNv], loss = [NaNv];
    for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1]; gain.push(Math.max(d, 0)); loss.push(Math.max(-d, 0)); }
    const ag = ewm(gain, 1 / p, p), al = ewm(loss, 1 / p, p);
    return c.map((_, i) => {
      if (i < p || !ok(ag[i]) || !ok(al[i])) return NaNv;
      if (al[i] === 0) return 100;
      return 100 - 100 / (1 + ag[i] / al[i]);
    });
  }
  function trueRange(h, l, c) {
    return h.map((x, i) => i === 0 ? x - l[i] : Math.max(x - l[i], Math.abs(x - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  }
  const atr = (h, l, c, p) => ewm(trueRange(h, l, c), 1 / p, p);

  function stoch(h, l, c, kp, dp) {
    const hh = rolling(h, kp, w => Math.max(...w)), ll = rolling(l, kp, w => Math.min(...w));
    const k = c.map((x, i) => (ok(hh[i]) && ok(ll[i]) && hh[i] !== ll[i]) ? 100 * (x - ll[i]) / (hh[i] - ll[i]) : NaNv);
    return { k, d: sma(k, dp) };
  }
  function adx(h, l, c, p) {
    const pdm = [0], mdm = [0];
    for (let i = 1; i < c.length; i++) {
      const up = h[i] - h[i - 1], dn = -(l[i] - l[i - 1]);
      pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0);
    }
    pdm[0] = NaNv; mdm[0] = NaNv;
    const trS = ewm(trueRange(h, l, c), 1 / p, p);
    const pS = ewm(pdm, 1 / p, p), mS = ewm(mdm, 1 / p, p);
    const dx = c.map((_, i) => {
      if (!ok(trS[i]) || trS[i] === 0 || !ok(pS[i]) || !ok(mS[i])) return NaNv;
      const pdi = 100 * pS[i] / trS[i], mdi = 100 * mS[i] / trS[i];
      return (pdi + mdi) === 0 ? NaNv : 100 * Math.abs(pdi - mdi) / (pdi + mdi);
    });
    return ewm(dx, 1 / p, p);
  }
  function vwap(t, h, l, c, v) {
    const out = []; let day = null, pv = 0, vv = 0;
    for (let i = 0; i < c.length; i++) {
      const d = Math.floor(t[i] / 86400);
      if (d !== day) { day = d; pv = 0; vv = 0; }
      const vol = v[i] || 1e-12, tp = (h[i] + l[i] + c[i]) / 3;
      pv += tp * vol; vv += vol; out.push(pv / vv);
    }
    return out;
  }

  /** @param {{t:number,o:number,h:number,l:number,c:number,v:number}[]} ks */
  const _memo = new WeakMap();
  /** memoised per klines array (the data layer caches those arrays) */
  function addIndicators(ks) {
    let r = _memo.get(ks);
    if (!r || r.n !== ks.length || r.lastC !== ks[ks.length - 1].c) { r = computeIndicators(ks); r.lastC = ks[ks.length - 1].c; _memo.set(ks, r); }
    return r;
  }
  function computeIndicators(ks) {
    const t = ks.map(k => k.t), o = ks.map(k => k.o), h = ks.map(k => k.h), l = ks.map(k => k.l), c = ks.map(k => k.c), v = ks.map(k => k.v);
    const d = { n: ks.length, t, o, h, l, c, v };
    d.ema9 = ema(c, 9); d.ema21 = ema(c, 21); d.ema20 = ema(c, 20); d.ema50 = ema(c, 50); d.ema200 = ema(c, 200);
    d.sma50 = sma(c, 50);
    d.bb_mid = sma(c, 20);
    const sd = rolling(c, 20, std0);
    d.bb_upper = d.bb_mid.map((m, i) => m + 2 * sd[i]); d.bb_lower = d.bb_mid.map((m, i) => m - 2 * sd[i]);
    const f = ema(c, 12), s = ema(c, 26);
    d.macd = c.map((_, i) => f[i] - s[i]);
    d.macd_sig = ewm(d.macd, 2 / 10, 9);
    d.macd_hist = d.macd.map((x, i) => x - d.macd_sig[i]);
    d.rsi = rsi(c, 14); d.rsi9 = rsi(c, 9);
    d.atr = atr(h, l, c, 14);
    const st = stoch(h, l, c, 14, 3); d.stoch_k = st.k; d.stoch_d = st.d;
    d.adx = adx(h, l, c, 14);
    d.vwap = vwap(t, h, l, c, v);
    const vv = v.map(x => x === 0 ? NaNv : x);
    const vm = rolling(vv, 50, mean), vs = rolling(vv, 50, std0);
    d.vol_z = vv.map((x, i) => (ok(x) && ok(vm[i]) && vs[i] > 0) ? (x - vm[i]) / vs[i] : NaNv);
    d.ret1 = c.map((x, i) => i >= 1 ? x / c[i - 1] - 1 : NaNv);
    d.ret5 = c.map((x, i) => i >= 5 ? x / c[i - 5] - 1 : NaNv);
    d.ret20 = c.map((x, i) => i >= 20 ? x / c[i - 20] - 1 : NaNv);
    d.bb_pos = c.map((x, i) => {
      const r = d.bb_upper[i] - d.bb_lower[i];
      return r > 0 ? Math.max(-1, Math.min(2, (x - d.bb_lower[i]) / r)) : NaNv;
    });
    return d;
  }

  // ---------------- technical analysis ----------------
  const REGIME_FA = {
    trend_up: 'بازار رونددار صعودی', trend_down: 'بازار رونددار نزولی', range: 'بازار رنج (بدون روند مشخص)',
    volatile: 'بازار پرنوسان و پرریسک', quiet: 'بازار کم‌نوسان',
  };
  const TF_DIR_FA = { up: 'صعودی', down: 'نزولی', range: 'بدون روند' };
  const PATTERNS_FA = {
    bullish_engulfing: 'الگوی پوشای صعودی', bearish_engulfing: 'الگوی پوشای نزولی',
    hammer: 'الگوی چکش (نشانه بازگشت صعودی)', shooting_star: 'الگوی ستاره دنباله‌دار (نشانه بازگشت نزولی)',
    doji: 'دوجی (تردید بازار)',
  };
  const clip = (x, a, b) => Math.max(a, Math.min(b, x));

  function detectTrend(d, i) {
    i = i == null ? d.n - 1 : i;
    let score = 0;
    const e20 = d.ema20[i], e50 = d.ema50[i], e200 = d.ema200[i], c = d.c[i];
    const adx = ok(d.adx[i]) ? d.adx[i] : 15;
    if (ok(e20) && ok(e50)) score += e20 > e50 ? 25 : -25;
    if (ok(e200)) score += c > e200 ? 20 : -20; else if (ok(e50)) score += c > e50 ? 12 : -12;
    const j = Math.max(0, i - 12);
    if (ok(d.ema50[j]) && ok(d.ema50[i]) && d.ema50[j] !== 0) score += clip((d.ema50[i] / d.ema50[j] - 1) * 10, -1, 1) * 20;
    if (adx >= 25) score += 15 * Math.sign(score !== 0 ? score : 1);
    else if (adx < 15) score *= 0.6;
    if (ok(d.vwap[i])) score += c > d.vwap[i] ? 8 : -8;
    const direction = score > 20 ? 'up' : score < -20 ? 'down' : 'range';
    return { direction, strength: Math.abs(clip(score, -100, 100)), score: clip(score, -100, 100), adx };
  }

  function volatilityRegime(d, i) {
    i = i == null ? d.n - 1 : i;
    const a = d.atr.slice(0, i + 1).filter(ok);
    if (a.length < 50) return { pct: 50, state: 'normal', fa: 'نوسان عادی' };
    const cur = a[a.length - 1];
    const pct = a.filter(x => x < cur).length / a.length * 100;
    let state, fa;
    if (pct > 90) { state = 'extreme'; fa = 'نوسانات شدید؛ ریسک بالا'; }
    else if (pct > 70) { state = 'high'; fa = 'نوسانات بالاتر از حالت عادی'; }
    else if (pct < 20) { state = 'low'; fa = 'نوسان پایین؛ احتمال شروع حرکت'; }
    else { state = 'normal'; fa = 'نوسان عادی'; }
    return { pct: Math.round(pct * 10) / 10, state, fa };
  }

  function classifyRegime(trend, vol, adx) {
    if (vol.state === 'extreme') return 'volatile';
    if (trend.direction === 'up' && adx >= 20) return 'trend_up';
    if (trend.direction === 'down' && adx >= 20) return 'trend_down';
    if (vol.state === 'low') return 'quiet';
    return 'range';
  }

  function findLevels(d, k, maxLevels) {
    k = k || 3; maxLevels = maxLevels || 3;
    const n = d.n;
    let a = d.atr[n - 1];
    if (!ok(a) || a <= 0) a = d.c[n - 1] * 0.01;
    const tol = 0.4 * a, highs = [], lows = [];
    for (let p = k; p < n - k; p++) {
      let hi = -Infinity, lo = Infinity;
      for (let q = p - k; q <= p + k; q++) { hi = Math.max(hi, d.h[q]); lo = Math.min(lo, d.l[q]); }
      if (d.h[p] === hi) highs.push(d.h[p]);
      if (d.l[p] === lo) lows.push(d.l[p]);
    }
    const cluster = vals => {
      vals = vals.slice().sort((x, y) => x - y);
      const groups = [];
      vals.forEach(v => {
        const g = groups[groups.length - 1];
        if (g && Math.abs(v - mean(g)) <= tol) g.push(v); else groups.push([v]);
      });
      return groups.map(g => mean(g));
    };
    const price = d.c[n - 1];
    const res = cluster(highs).filter(v => v > price).sort((x, y) => x - y).slice(0, maxLevels);
    const sup = cluster(lows).filter(v => v < price).sort((x, y) => y - x).slice(0, maxLevels);
    return { resistances: res, supports: sup };
  }

  function candlePatterns(d, lookback) {
    lookback = lookback || 3;
    const found = [], i = d.n - 1;
    for (let j = Math.max(1, i - lookback + 1); j <= i; j++) {
      const o = d.o[j], c = d.c[j], h = d.h[j], l = d.l[j], po = d.o[j - 1], pc = d.c[j - 1];
      const body = Math.abs(c - o), rng = Math.max(h - l, 1e-12), pbody = Math.abs(pc - po);
      const upW = h - Math.max(c, o), dnW = Math.min(c, o) - l;
      if (c > o && pc < po && c >= po && o <= pc && body > pbody) found.push('bullish_engulfing');
      if (c < o && pc > po && c <= po && o >= pc && body > pbody) found.push('bearish_engulfing');
      if (body < rng * 0.3 && dnW > body * 2 && upW < body && c > o) found.push('hammer');
      if (body < rng * 0.3 && upW > body * 2 && dnW < body && c < o) found.push('shooting_star');
      if (body < rng * 0.08) found.push('doji');
    }
    return Array.from(new Set(found)).slice(0, 4);
  }

  function volumeAnalysis(d) {
    const i = d.n - 1;
    const w = d.v.slice(Math.max(0, i - 19), i + 1).filter(x => x > 0);
    const avg = w.length >= 10 ? mean(w) : NaN;
    const ratio = ok(avg) && avg > 0 ? d.v[i] / avg : 1;
    const vz = ok(d.vol_z[i]) ? d.vol_z[i] : 0;
    let state, fa;
    if (ratio > 2 || vz > 2) { state = 'very_high'; fa = 'حجم معاملات بسیار بالاتر از میانگین'; }
    else if (ratio > 1.3 || vz > 0.8) { state = 'high'; fa = 'حجم معاملات بالاتر از میانگین'; }
    else if (ratio < 0.6) { state = 'low'; fa = 'حجم معاملات پایین‌تر از میانگین'; }
    else { state = 'normal'; fa = 'حجم معاملات در محدوده عادی'; }
    return { state, ratio: Math.round(ratio * 100) / 100, z: Math.round(vz * 100) / 100, fa };
  }

  function multiTimeframe(byTf) {
    const vals = Object.values(byTf), total = Math.max(vals.length, 1);
    const ups = vals.filter(x => x === 'up').length, downs = vals.filter(x => x === 'down').length;
    const aligned = ups / total >= 0.6 ? 'up' : downs / total >= 0.6 ? 'down' : 'mixed';
    return {
      aligned, ups, downs, details: byTf,
      fa: { up: 'همگرایی صعودی تایم‌فریم‌ها', down: 'همگرایی نزولی تایم‌فریم‌ها', mixed: 'تضاد بین تایم‌فریم‌ها' }[aligned],
    };
  }

  /** Vectorised causal regime per bar (used by the backtester). */
  function regimeSeries(d) {
    const out = new Array(d.n);
    for (let i = 0; i < d.n; i++) {
      const a = d.atr[i];
      let volPct = 50;
      if (ok(a)) {
        const from = Math.max(0, i - 99), w = d.atr.slice(from, i).filter(ok);
        if (w.length >= 50) volPct = w.filter(x => x < a).length / w.length * 100;
      }
      let score = 0;
      const c = d.c[i], adx = ok(d.adx[i]) ? d.adx[i] : 12;
      score += d.ema20[i] > d.ema50[i] ? 25 : -25;
      const e200 = ok(d.ema200[i]) ? d.ema200[i] : d.ema50[i];
      score += c > e200 ? 20 : -20;
      const j = Math.max(0, i - 12);
      const slope = ok(d.ema50[j]) && ok(d.ema50[i]) && d.ema50[j] ? (d.ema50[i] / d.ema50[j] - 1) * 10 : 0;
      score += clip(slope, -1, 1) * 20;
      if (adx >= 25) score += 15 * Math.sign(score + 1e-9);
      if (adx < 15) score *= 0.6;
      if (ok(d.vwap[i])) score += c > d.vwap[i] ? 8 : -8;
      score = clip(score, -100, 100);
      out[i] = volPct > 90 ? 'volatile' : (score > 20 && adx >= 20) ? 'trend_up' : (score < -20 && adx >= 20) ? 'trend_down' : volPct < 20 ? 'quiet' : 'range';
    }
    return out;
  }

  // ---------------- strategies ----------------
  const STRATEGIES = {
    smart: { key: 'smart', name_fa: 'هوشمند (ترکیب چند اندیکاتور)', tf: '1h', tp_atr: 2.0, sl_atr: 1.2, max_hold: 40, min_quality: 60, trail: true },
    scalping: { key: 'scalping', name_fa: 'اسکالپ (کوتاه‌مدت)', tf: '15m', tp_atr: 1.0, sl_atr: 0.8, max_hold: 24, min_quality: 58 },
    day: { key: 'day', name_fa: 'معاملات روزانه', tf: '1h', tp_atr: 1.5, sl_atr: 1.0, max_hold: 32, min_quality: 55 },
    swing: { key: 'swing', name_fa: 'سوینگ (چندروزه)', tf: '4h', tp_atr: 3.0, sl_atr: 1.5, max_hold: 60, min_quality: 52 },
  };
  const ML_WEIGHT = 15;
  const ML_DISCLAIMER = 'خروجی مدل آماری فقط یک ورودی کمکی است؛ هیچ تضمینی برای سود وجود ندارد';

  const crossedUp = (s, i, lv) => ok(s[i - 1]) && ok(s[i]) && s[i - 1] <= lv && lv < s[i];
  const crossedDown = (s, i, lv) => ok(s[i - 1]) && ok(s[i]) && s[i - 1] >= lv && lv > s[i];
  const macdUp = (d, i) => ok(d.macd_hist[i - 1]) && ok(d.macd_hist[i]) && d.macd_hist[i - 1] <= 0 && d.macd_hist[i] > 0;
  const macdDown = (d, i) => ok(d.macd_hist[i - 1]) && ok(d.macd_hist[i]) && d.macd_hist[i - 1] >= 0 && d.macd_hist[i] < 0;
  const recent = (fn, i, n) => { for (let j = Math.max(1, i - n + 1); j <= i; j++) if (fn(j)) return true; return false; };

  function evaluate(d, i, strat, regime, mlProb) {
    const reasons = [];
    let q = 45;
    const price = d.c[i];
    const noTrade = () => ({ action: 'no_trade', quality: q, reasons, tp: null, sl: null, rr: null });
    if (regime === 'volatile') { reasons.push('نوسانات شدید؛ ورود در این شرایط توصیه نمی‌شود'); return noTrade(); }
    if (!ok(d.ema200[i]) && strat.key !== 'scalping') { reasons.push('داده کافی برای میانگین ۲۰۰ وجود ندارد'); return noTrade(); }

    const adx = ok(d.adx[i]) ? d.adx[i] : 12, rsiV = ok(d.rsi[i]) ? d.rsi[i] : 50;
    const volOk = ok(d.vol_z[i]) && d.vol_z[i] > 0;
    let buy = false, sell = false;
    if (strat.key === 'smart') {
      // multi-factor confluence: trend + momentum + mean-reversion + breakout + volume
      let sc = 0; const why = [];
      const e20 = d.ema20[i], e50 = d.ema50[i], e200 = d.ema200[i];
      if (e20 > e50) sc += 14; else sc -= 14;
      if (e50 > e200) sc += 14; else sc -= 14;
      if (price > e200) sc += 8; else sc -= 8;
      const h0 = d.macd_hist[i], h1 = d.macd_hist[i - 1];
      if (ok(h0) && ok(h1)) { if (h0 > 0 && h0 >= h1) sc += 12; else if (h0 < 0 && h0 <= h1) sc -= 12; }
      if (rsiV > 50 && rsiV < 70) sc += 6; else if (rsiV < 50 && rsiV > 30) sc -= 6;
      const lo = d.bb_lower[i], up = d.bb_upper[i];
      if (ok(lo) && price <= lo * 1.002 && rsiV < 36) { sc += 24; why.push('برگشت از کف باند بولینگر با RSI اشباع فروش'); }
      if (ok(up) && price >= up * 0.998 && rsiV > 64) { sc -= 24; why.push('برگشت از سقف باند بولینگر با RSI اشباع خرید'); }
      let hh = -Infinity, ll = Infinity;
      for (let j = Math.max(0, i - 20); j < i; j++) { hh = Math.max(hh, d.h[j]); ll = Math.min(ll, d.l[j]); }
      const vz = ok(d.vol_z[i]) ? d.vol_z[i] : 0;
      if (price > hh && vz > 0.5) { sc += 16; why.push('شکست سقف ۲۰ کندل با حجم تأییدکننده'); }
      if (price < ll && vz > 0.5) { sc -= 16; why.push('شکست کف ۲۰ کندل با حجم تأییدکننده'); }
      const sk = d.stoch_k[i], sd2 = d.stoch_d[i];
      if (ok(sk) && ok(sd2)) { if (sk < 25 && sk > sd2) sc += 8; if (sk > 75 && sk < sd2) sc -= 8; }
      buy = sc >= 44; sell = sc <= -44;
      if (buy || sell) reasons.push(`امتیاز همگرایی چند عامل: ${sc > 0 ? '+' : ''}${sc.toFixed(0)} (آستانه ±۴۴)`, ...why);
      if (buy || sell) q += Math.min(14, (Math.abs(sc) - 44) * 0.5);
    } else if (strat.key === 'scalping') {
      const sk = d.stoch_k[i], sd = d.stoch_d[i];
      buy = (recent(j => crossedUp(d.rsi9, j, 30), i, 3) || (sk < 30 && sk > sd)) && d.ema9[i] > d.ema21[i] && adx >= 18;
      sell = (recent(j => crossedDown(d.rsi9, j, 70), i, 3) || (sk > 70 && sk < sd)) && d.ema9[i] < d.ema21[i] && adx >= 18;
      if (buy) reasons.push('RSI کوتاه‌مدت از اشباع فروش خارج شد و EMA9 بالای EMA21 است');
      if (sell) reasons.push('RSI کوتاه‌مدت از اشباع خرید خارج شد و EMA9 زیر EMA21 است');
    } else if (strat.key === 'day') {
      buy = recent(j => macdUp(d, j), i, 2) && d.ema50[i] > d.ema200[i] && rsiV >= 40 && rsiV <= 68 && adx >= 20;
      sell = recent(j => macdDown(d, j), i, 2) && d.ema50[i] < d.ema200[i] && rsiV >= 32 && rsiV <= 60 && adx >= 20;
      if (buy) reasons.push('تقاطع MACD به بالا همراه با روند صعودی EMA50/EMA200');
      if (sell) reasons.push('تقاطع MACD به پایین همراه با روند نزولی EMA50/EMA200');
    } else {
      const pbBuy = d.l[i] <= d.ema20[i] && rsiV >= 40 && rsiV <= 62;
      const pbSell = d.h[i] >= d.ema20[i] && rsiV >= 38 && rsiV <= 60;
      buy = d.ema50[i] > d.ema200[i] && pbBuy && d.c[i] > d.ema50[i];
      sell = d.ema50[i] < d.ema200[i] && pbSell && d.c[i] < d.ema50[i];
      if (buy) reasons.push('پول‌بک به EMA20 در روند صعودی EMA50/EMA200 (تقاطع طلایی فعال)');
      if (sell) reasons.push('پول‌بک به EMA20 در روند نزولی EMA50/EMA200 (تقاطع مرگ فعال)');
    }
    if (!(buy || sell)) { reasons.push(`شرایط ورود استراتژی «${strat.name_fa}» برقرار نیست`); return noTrade(); }

    if (adx >= 25) { q += 12; reasons.push(`ADX=${adx.toFixed(0)} نشان‌دهنده روند قوی است`); }
    else if (adx >= 20) { q += 6; reasons.push(`ADX=${adx.toFixed(0)} روند قابل قبول`); }
    else { q -= 8; reasons.push(`ADX=${adx.toFixed(0)}؛ روند ضعیف است`); }
    if ((buy && rsiV < 60) || (sell && rsiV > 40)) { q += 6; reasons.push('مومنتوم RSI هم‌جهت با ورود است'); }
    if (volOk) { q += 8; reasons.push('حجم معاملات بالاتر از میانگین'); } else { q -= 4; reasons.push('حجم معاملات تأییدکننده نیست'); }
    const regimeOk = (buy && (regime === 'trend_up' || regime === 'range')) || (sell && (regime === 'trend_down' || regime === 'range'));
    if (regimeOk) { q += 8; reasons.push('رژیم بازار با جهت معامله هم‌خوان است'); }
    else { q -= 12; reasons.push('رژیم بازار با جهت معامله هم‌خوان نیست'); }

    const action = buy ? 'buy' : 'sell';
    const a = ok(d.atr[i]) ? d.atr[i] : price * 0.01;
    const tpD = strat.tp_atr * a, slD = strat.sl_atr * a;
    const tp = action === 'buy' ? price + tpD : price - tpD, sl = action === 'buy' ? price - slD : price + slD;
    if (mlProb != null) {
      if ((action === 'buy' && mlProb >= 0.5) || (action === 'sell' && mlProb < 0.5)) {
        q += ML_WEIGHT * Math.abs(mlProb - 0.5) * 2;
        reasons.push(`مدل یادگیری ماشین احتمال حرکت صعودی را ${(mlProb * 100).toFixed(0)}٪ برآورد کرد`);
      } else {
        q -= ML_WEIGHT * Math.abs(mlProb - 0.5) * 2;
        reasons.push('خروجی مدل یادگیری ماشین با جهت معامله هم‌خوان نیست');
      }
      reasons.push(ML_DISCLAIMER);
    }
    q = clip(q, 0, 100);
    return { action, quality: Math.round(q * 10) / 10, reasons, tp, sl, rr: slD > 0 ? Math.round(tpD / slD * 100) / 100 : null };
  }

  /** Snapshot of the *last* bar's indicator values for the UI. */
  function last(arr) { for (let i = arr.length - 1; i >= 0; i--) if (ok(arr[i])) return arr[i]; return null; }
  function tail(arr, n) { return arr.slice(-n).map(x => ok(x) ? x : null); }

  return {
    addIndicators, detectTrend, volatilityRegime, classifyRegime, findLevels, candlePatterns, volumeAnalysis,
    multiTimeframe, regimeSeries, evaluate, STRATEGIES, REGIME_FA, TF_DIR_FA, PATTERNS_FA, ML_DISCLAIMER, ok, last, tail,
  };
})();
