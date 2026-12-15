/* AI Trader Pro — views: dashboard, market lists, asset detail */
window.ViewsMarkets = (function () {
  const { esc } = UI;

  function stamp(key) { return UI.stamp(key); }

  // ================= DASHBOARD =================
  async function dashboard(el, params, cleanup) {
    let timer = null;
    cleanup.push(() => timer && clearInterval(timer));

    async function load() {
      const box = el.querySelector('#dash-body');
      try {
        const d = await API.get('/api/dashboard');
        API.stamp('dashboard');
        el.querySelector('#dash-updated').innerHTML = stamp('dashboard') + UI.dataBadge('');
        box.innerHTML = dashboardHtml(d);
        wireDashboard(el, d, load);
        const vals = d.equity_curve.map(p => p.equity).filter(v => v != null);
        const cv = el.querySelector('#dash-curve');
        if (cv && vals.length >= 3) Charts.line(cv, vals, { baseline: d.wallet.initial_capital });
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    el.innerHTML = `
      <div class="page-head"><h1>داشبورد و وضعیت بازارها</h1><span id="dash-updated"></span></div>
      ${modeBanner()}
      <div id="dash-body">${UI.loading()}</div>`;
    const bx = el.querySelector('#mode-x');
    if (bx) bx.addEventListener('click', () => { API.safeSet('aitrader_banner_off', '1'); el.querySelector('.mode-banner').remove(); });
    await load();
    timer = setInterval(load, 15000);
  }

  function modeBanner() {
    if (API.mode !== 'local' || API.safeGet('aitrader_banner_off') === '1') return '';
    return `<div class="mode-banner" role="note"><div>
      <b>حالت مستقل (بدون سرور):</b> همه‌چیز داخل مرورگر شما اجرا می‌شود و کیف پول مجازی، معاملات و ربات‌ها روی همین دستگاه ذخیره می‌شوند.
      قیمت رمزارزها از <b>Bitpin</b> (با پشتیبان Binance/Nobitex) و نرخ تومان از بازار تتر Bitpin می‌آید؛ طلا، فارکس و سهام از Yahoo Finance/ECB؛ هر قیمتی که از منبع زنده نیاید <b>شبیه‌سازی‌شده</b> (برچسب قرمز) است.
      ربات‌ها فقط تا وقتی این صفحه باز است کار می‌کنند. برای اجرای ۲۴ ساعته، Backend را نصب و در «تنظیمات» وصل کنید.
      </div><button class="x" id="mode-x" aria-label="بستن">×</button></div>`;
  }

  function tickerHtml(d) {
    const picks = [];
    (d.movers || []).forEach(m => (m.top || []).slice(0, 2).forEach(a => picks.push(a)));
    if (!picks.length) return '';
    return `<div class="ticker" aria-label="نوار قیمت">${picks.map(a => `
      <a href="#/asset/${a.market}/${esc(a.symbol)}"><span class="t-sym">${esc(a.display || a.symbol)}</span>
      <span class="t-px">${F.live(a.market, a.symbol, a.price, a.price_irt)}</span>${UI.pctBadge(a.change_24h)}</a>`).join('')}</div>`;
  }

  function dashboardHtml(d) {
    const w = d.wallet || {};
    const pnlCls = (w.total_pnl || 0) >= 0 ? 'up' : 'down';
    const dayCls = (w.daily_pnl || 0) >= 0 ? 'up' : 'down';
    return `
    ${tickerHtml(d)}
    <div class="grid g2">
      <div class="card hero">
        <div class="dim small">موجودی کل حساب آزمایشی</div>
        <div class="big">${F.money(w.equity)} <span class="pct ${dayCls}">${UI.pctBadge(w.daily_pnl_pct)}</span></div>
        <div class="grid g4 stats">
          ${UI.stat('ارزش به تومان', w.equity_irt ? F.irt(w.equity_irt) : '—')}
          ${UI.stat('سرمایه اولیه', F.money(w.initial_capital))}
          ${UI.stat('سود/زیان کل', F.money(w.total_pnl), pnlCls)}
          ${UI.stat('بازدهی کل', F.pct(w.return_pct), pnlCls)}
          ${UI.stat('روزانه', F.money(w.daily_pnl), dayCls)}
        </div>
        ${d.equity_curve.length >= 3 ? '<canvas id="dash-curve" height="150"></canvas>' : ''}
      </div>
      <div class="card">
        <h3>آمار معاملات</h3>
        <div class="grid g4 stats">
          ${UI.stat('معاملات باز', F.num(w.open_positions, 0))}
          ${UI.stat('موفق', F.num(w.wins, 0), 'up')}
          ${UI.stat('ناموفق', F.num(w.losses, 0), 'down')}
          ${UI.stat('نرخ موفقیت', w.win_rate != null ? F.pct(w.win_rate, false) : '—')}
          ${UI.stat('ربات فعال', F.num(d.running_bots, 0))}
          ${UI.stat('سود باز', F.money(w.unrealized_pnl), (w.unrealized_pnl || 0) >= 0 ? 'up' : 'down')}
        </div>
        <h3>وضعیت ربات‌ها ${d.emergency_stop ? '<span class="badge sell">⛔ توقف اضطراری فعال</span>' : ''}</h3>
        ${(d.bots || []).length === 0 ? '<div class="dim small">رباتی نساخته‌اید — از صفحه «ربات نوسان‌گیری» شروع کنید.</div>' :
        (d.bots || []).slice(0, 3).map(b => `
          <div class="row between bot-line">
            <div class="row gap8"><span class="dot ${b.enabled ? 'ok' : 'off'}"></span>${esc(b.name)}</div>
            <span class="${(b.realized_pnl || 0) >= 0 ? 'up' : 'down'} small">${F.money(b.realized_pnl)}</span>
          </div>`).join('')}
        <button class="btn danger w100" id="dash-emergency">⛔ توقف اضطراری همه ربات‌ها</button>
      </div>
    </div>

    <div class="card">
      <h3>فرصت‌های معاملاتی جدید (سیگنال‌های موتور هوش مصنوعی)</h3>
      ${(d.opportunities || []).length === 0 ? '<div class="dim small">در حال حاضر سیگنال فعالی وجود ندارد؛ «عدم معامله» هم یک تصمیم موتور است.</div>' :
      `<div class="grid g4">${(d.opportunities || []).map(s => `
        <a class="card mini ${s.type === 'buy' ? 'b-buy' : s.type === 'sell' ? 'b-sell' : ''}" href="#/asset/${s.market}/${s.symbol}">
          <div class="row between">${UI.typeBadge(s.type)} <b>${esc(F.pair(s.symbol, s.market))}</b></div>
          <div class="small dim">ورود ${F.price(s.entry)} • کیفیت ${F.num(s.quality, 0)}</div>
          <div class="small">${esc(F.tf(s.timeframe))} • R/R ${s.rr ?? '—'}</div>
        </a>`).join('')}</div>`}
    </div>

    <div class="card">
      <h3>وضعیت بازارها و قیمت لحظه‌ای</h3>
      <div class="grid g2">
      ${(d.movers || []).map(m => `
        <div class="mkt-box">
          <div class="row between"><b>${esc(m.market_fa)}</b> ${UI.marketStatus(m.open, m.status)}</div>
          ${(m.top || []).slice(0, 2).map(a => `
            <a class="row between asset-line" href="#/asset/${a.market}/${a.symbol}">
              <span><b>${esc(a.display || a.symbol)}</b> <span class="dim small">${esc(a.name || '')}</span></span>
              <span class="row gap8">${F.live(a.market, a.symbol, a.price, a.price_irt)} ${UI.pctBadge(a.change_24h)}</span>
            </a>`).join('')}
        </div>`).join('')}
      </div>
    </div>

    <div class="card">
      <h3>آخرین معاملات آزمایشی</h3>
      ${(d.recent_trades || []).length === 0 ? '<div class="dim small">هنوز معامله‌ای انجام نشده است.</div>' :
      `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>دارایی</th><th>سمت</th><th>حجم</th><th>ورود</th><th>خروج</th><th>علت</th><th>سود/زیان</th></tr></thead>
      <tbody>${(d.recent_trades || []).map(t => `
        <tr><td>${esc(t.symbol)}</td><td>${F.side(t.side)}</td><td>${F.qty(t.qty)}</td>
        <td>${F.price(t.entry_price)}</td><td>${F.price(t.exit_price)}</td><td>${F.reason(t.close_reason)}</td>
        <td class="${(t.pnl || 0) >= 0 ? 'up' : 'down'}">${F.money(t.pnl)} (${F.pct(t.pnl_pct)})</td></tr>`).join('')}</tbody></table></div>`}
    </div>`;
  }

  function wireDashboard(el, d, reload) {
    const em = el.querySelector('#dash-emergency');
    if (em) em.addEventListener('click', () => UI.confirm(
      'توقف اضطراری', 'همه ربات‌ها متوقف و همه معاملات باز بسته می‌شوند. ادامه می‌دهید؟',
      'توقف اضطراری', true, async () => {
        try {
          const r = await API.post('/api/bots/emergency-stop?close_positions=true');
          UI.toast(`توقف اضطراری انجام شد: ${r.stopped_bots || 0} ربات، ${r.closed_positions || 0} معامله`, 'ok');
          reload();
        } catch (e) { UI.toast(API.errorFa(e), 'err'); }
      }));
  }

  // ================= MARKET LIST (shared for 4 markets) =================
  const TABS = ['crypto', 'gold', 'forex', 'stocks'];

  async function market(el, params, cleanup) {
    const mk = params.market || 'crypto';
    let timer = null;
    cleanup.push(() => timer && clearInterval(timer));

    async function load() {
      try {
        const d = await API.get('/api/markets/overview');
        API.stamp('overview');
        const block = d.markets[mk] || { open: false, status: '', assets: [] };
        el.querySelector('#mk-tabs').innerHTML = TABS.map(t =>
          `<a class="tab ${t === mk ? 'active' : ''}" href="#/market/${t}" ${t === mk ? 'aria-current="page"' : ''}>${F.market(t)}</a>`).join('');
        el.querySelector('#mk-status').innerHTML =
          UI.marketStatus(block.open, block.status) + ' ' + UI.dataBadge('') +
          `<span class="stamp">آخرین به‌روزرسانی: ${F.time(new Date().toISOString())}</span>`;
        const body = el.querySelector('#mk-body');
        body.innerHTML = `
          <div class="tbl-wrap"><table class="tbl">
            <thead><tr><th>دارایی</th><th>قیمت (دلار/تتر و تومان)</th><th>تغییر ۲۴س</th><th>به‌روزرسانی</th><th></th></tr></thead>
            <tbody>${block.assets.map(a => `
              <tr>
                <td><a class="link" href="#/asset/${a.market || mk}/${a.symbol}"><b>${esc(a.display || a.symbol)}</b><div class="dim small">${esc(a.name || '')}</div></a></td>
                <td>${F.live(a.market || mk, a.symbol, a.price, a.price_irt)} ${a.simulated ? '<span class="badge sim" title="این قیمت از منبع واقعی نیست">شبیه‌سازی</span>' : ''}</td>
                <td>${UI.pctBadge(a.change_24h)}</td>
                <td class="dim small">${F.ago(a.updated_at)}</td>
                <td><div class="row gap8">
                  <button class="btn small buy" data-side="buy" data-sym="${esc(a.symbol)}" ${a.open === false ? 'disabled title="بازار بسته است"' : ''}>خرید</button>
                  <button class="btn small sell" data-side="sell" data-sym="${esc(a.symbol)}" ${a.open === false ? 'disabled title="بازار بسته است"' : ''}>فروش</button>
                </div></td>
              </tr>`).join('')}</tbody></table></div>`;
        body.querySelectorAll('button[data-side]').forEach(b => b.addEventListener('click', async () => {
          let cash = null;
          try { cash = (await API.get('/api/wallet')).cash; } catch (_) {}
          UI.tradeModal(mk, b.dataset.sym, b.dataset.side, (block.assets.find(x => x.symbol === b.dataset.sym) || {}).price, cash);
        }));
        if (!block.open) {
          body.insertAdjacentHTML('afterbegin',
            `<div class="notice">${esc(block.status || 'بازار بسته است')} — معامله آزمایشی جدید فقط در ساعات باز بازار ممکن است؛ قیمت‌ها آخرین قیمت معتبر را نشان می‌دهند.</div>`);
        }
      } catch (e) {
        el.querySelector('#mk-body').innerHTML = '';
        el.querySelector('#mk-body').appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    el.innerHTML = `
      <div class="page-head"><h1>قیمت لحظه‌ای ${F.market(mk)}</h1><span id="mk-status"></span></div>
      <div class="tabs" id="mk-tabs"></div>
      <div id="mk-body">${UI.loading()}</div>`;
    await load();
    timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000);
  }

  // ================= ASSET DETAIL =================
  const TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

  async function asset(el, params, cleanup) {
    const { market, symbol } = params;
    let tf = '1h', showEma = true, showBb = false, showVwap = false, detail = null, cash = null;

    async function loadDetail() {
      const box = el.querySelector('#as-body');
      try {
        detail = await API.get(`/api/assets/${market}/${symbol}?timeframe=${tf}&limit=180`);
        API.stamp('asset');
        try { cash = (await API.get('/api/wallet')).cash; } catch (_) {}
        box.innerHTML = assetHtml(detail, tf);
        wireAsset(el, detail, loadDetail);
        drawChart(detail);
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), loadDetail));
      }
    }

    function drawChart(d) {
      const cv = el.querySelector('#as-chart');
      if (!cv || !d.candles) return;
      const candles = d.candles.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
      const ind = d.indicators || {};
      const offs = [];
      if (showEma && ind.ema20 && ind.ema20.length) offs.push({ color: '#14b8a6', values: ind.ema20 });
      if (showEma && ind.ema50 && ind.ema50.length) offs.push({ color: '#f5b841', values: ind.ema50 });
      if (showBb && ind.bb_upper && ind.bb_upper.length) offs.push({ color: '#7c8db5', values: ind.bb_upper });
      if (showBb && ind.bb_lower && ind.bb_lower.length) offs.push({ color: '#7c8db5', values: ind.bb_lower });
      if (showVwap && ind.vwap && ind.vwap.length) offs.push({ color: '#c084fc', values: ind.vwap });
      Charts.candle(cv, candles, { overlays: offs, last: d.price });
    }

    el.innerHTML = `
      <div class="page-head">
        <h1><a class="link" href="#/market/${market}">‹ ${F.market(market)}</a></h1>
        <span id="as-updated"></span>
      </div>
      <div id="as-body">${UI.loading()}</div>`;

    await loadDetail();
    const refresher = setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.modal-wrap')) loadDetail(); }, 20000);
    cleanup.push(() => clearInterval(refresher));

    function assetHtml(d, tfv) {
      const ai = d.ai || {};
      const ind = d.indicators || {};
      const up = (d.change_24h || 0) >= 0;
      const t = ai.trend || {};
      const dirFa = t.direction === 'up' ? 'صعودی' : t.direction === 'down' ? 'نزولی' : 'بدون روند';
      const dirCls = t.direction === 'up' ? 'up' : t.direction === 'down' ? 'down' : '';
      const ml = ai.ml || {};
      const mtf = ai.mtf || {};
      return `
      <div class="card hero">
        <div class="row between wrap">
          <div>
            <div class="big">${esc(d.display || d.symbol)} <span class="dim">${esc(d.name || '')}</span></div>
            <div class="dim small">${F.market(d.market)} • قیمت: ${esc(d.price_source || d.source || '—')} ${d.price_simulated ? '<span class="badge sim">شبیه‌سازی</span>' : ''} • نمودار: ${esc(d.source || '—')} ${d.simulated && !d.price_simulated ? '<span class="badge sim">شبیه‌سازی</span>' : ''} • ${UI.marketStatus(d.market_open, d.market_status)}</div>
          </div>
          <div class="ta-l">
            <div class="big ${up ? 'up' : 'down'}">${F.live(d.market, d.symbol, d.price, d.price_irt)} ${UI.pctBadge(d.change_24h)}</div>
            ${d.irt_rate ? `<div class="dim small">نرخ تتر: ${F.irt(d.irt_rate)} • ${esc(d.irt_source || '')}</div>` : ''}
            <div class="stamp">${stamp('asset')}</div>
          </div>
        </div>
      </div>

      <div class="row gap wrap" id="as-tfs">${TFS.map(t2 =>
        `<button class="chip ${t2 === tfv ? 'active' : ''}" data-tf="${t2}">${F.tf(t2)}</button>`).join('')}</div>
      <div class="row gap wrap">
        <button class="chip small ${showEma ? 'active' : ''}" data-ov="ema">EMA20/50</button>
        <button class="chip small ${showBb ? 'active' : ''}" data-ov="bb">باندهای بولینگر</button>
        <button class="chip small ${showVwap ? 'active' : ''}" data-ov="vwap">VWAP</button>
      </div>
      <div class="card"><canvas id="as-chart" height="320"></canvas></div>

      <div class="grid g2">
        <div class="card">
          <h3>اطلاعات لحظه‌ای و اندیکاتورها</h3>
          <div class="grid g4 stats">
            ${UI.stat('بالاترین ۲۴س', F.price(d.high_24h))}
            ${UI.stat('پایین‌ترین ۲۴س', F.price(d.low_24h))}
            ${UI.stat('حجم ۲۴س', F.money(d.volume_24h, ''))}
            ${UI.stat('تغییر روز', F.pct(d.change_24h), up ? 'up' : 'down')}
            ${UI.stat('RSI (14)', F.num(ind.rsi, 1))}
            ${UI.stat('ADX', F.num(ind.adx, 1))}
            ${UI.stat('ATR', F.price(ind.atr))}
            ${UI.stat('استوکاستیک', F.num(ind.stoch_k, 0) + ' / ' + F.num(ind.stoch_d, 0))}
          </div>
        </div>
        <div class="card">
          <h3>حمایت و مقاومت</h3>
          ${(d.resistances || []).map(r => `<div class="row between lv down"><span>مقاومت</span><b>${F.price(r)}</b></div>`).join('')}
          ${(d.supports || []).map(r => `<div class="row between lv up"><span>حمایت</span><b>${F.price(r)}</b></div>`).join('')}
          ${(d.resistances || []).length + (d.supports || []).length === 0 ? '<div class="dim small">سطح معتبری شناسایی نشد.</div>' : ''}
        </div>
      </div>

      <div class="card">
        <h3>تحلیل هوش مصنوعی ${UI.dataBadge(d.source, d.simulated)}</h3>
        <div class="row gap wrap">
          <span class="badge ${dirCls}">روند: ${dirFa} (قدرت ${F.num(t.strength, 0)}/۱۰۰)</span>
          <span class="badge neutral">${esc(ai.regime_fa || '')}</span>
          <span class="badge neutral">${esc(mtf.fa || '')}</span>
          ${(ai.patterns || []).slice(0, 2).map(p => `<span class="badge neutral">${esc(p)}</span>`).join('')}
        </div>
        ${ml.prob_up != null ? `
        <div class="mt8"><b class="small">مدل یادگیری ماشین — احتمال حرکت صعودی: ${F.fa(String(Math.round(ml.prob_up * 100)))}٪</b>
        <div class="quality"><div class="quality-bar"><div class="${ml.prob_up >= 0.5 ? 'up' : 'down'}" style="width:${Math.round(ml.prob_up * 100)}%"></div></div></div>
        ${ml.test_auc != null ? `<div class="dim small">معیارهای خارج از نمونه: AUC=${ml.test_auc} • دقت=${ml.test_accuracy} • نمونه=${ml.n_samples}</div>` : ''}</div>` :
        `<div class="dim small mt8">${esc(ml.note || 'مدل آماری برای این دارایی هنوز آموزش ندیده است.')}</div>`}
        <p class="mt8">${esc(ai.summary || '')}</p>
        <div class="row between wrap mt8">
          <div class="dim small">${esc(ai.disclaimer || '')}</div>
          <button class="btn small ghost" id="as-train">آموزش مدل ML برای این دارایی</button>
        </div>
        <div class="msg ok" id="as-train-msg" style="display:none"></div>
      </div>

      ${(d.recent_signals || []).length ? `
      <div class="card"><h3>سیگنال‌های اخیر این دارایی</h3>
        ${(d.recent_signals || []).map(s => `
          <div class="row between lv"><span>${UI.typeBadge(s.type)} ${esc(F.tf(s.timeframe))}</span>
          <span class="dim small">${F.time(s.created_at)} • کیفیت ${F.num(s.quality, 0)} • ${s.status === 'active' ? 'فعال' : s.status === 'executed' ? 'اجرا شده' : 'منقضی'}</span></div>`).join('')}
      </div>` : ''}

      <div class="row gap">
        <button class="btn buy grow" id="as-buy" ${d.market_open ? '' : 'disabled'}>خرید آزمایشی</button>
        <button class="btn sell grow" id="as-sell" ${d.market_open ? '' : 'disabled'}>فروش آزمایشی</button>
      </div>
      ${d.market_open ? '' : `<div class="notice">${esc(d.market_status || 'بازار بسته است')} — تا باز شدن بازار، معامله آزمایشی غیرفعال است.</div>`}`;
    }

    function wireAsset(el, d, reload) {
      el.querySelector('#as-updated').innerHTML = UI.dataBadge(d.source, d.simulated);
      el.querySelectorAll('#as-tfs .chip').forEach(c => c.addEventListener('click', () => { tf = c.dataset.tf; loadDetail(); }));
      el.querySelectorAll('button[data-ov]').forEach(c => c.addEventListener('click', () => {
        const k = c.dataset.ov;
        if (k === 'ema') showEma = !showEma;
        if (k === 'bb') showBb = !showBb;
        if (k === 'vwap') showVwap = !showVwap;
        c.classList.toggle('active');
        drawChart(d);
      }));
      el.querySelector('#as-buy').addEventListener('click', () => UI.tradeModal(market, symbol, 'buy', d.price, cash));
      el.querySelector('#as-sell').addEventListener('click', () => UI.tradeModal(market, symbol, 'sell', d.price, cash));
      const tr = el.querySelector('#as-train');
      if (tr) tr.addEventListener('click', async () => {
        const msg = el.querySelector('#as-train-msg');
        tr.disabled = true; tr.textContent = 'در حال آموزش…';
        try {
          const r = await API.post(`/api/assets/${market}/${symbol}/train?timeframe=${tf}`);
          msg.style.display = 'block'; msg.className = 'msg ok';
          msg.textContent = r.trained
            ? `آموزش کامل شد ✓ — دقت خارج از نمونه: ${r.metrics.test_accuracy} • AUC: ${r.metrics.test_auc} • نمونه: ${r.metrics.n_samples} (تضمین آینده نیست)`
            : (r.message || 'داده کافی برای آموزش نیست');
        } catch (e) {
          msg.style.display = 'block'; msg.className = 'msg err';
          msg.textContent = API.errorFa(e);
        }
        tr.disabled = false; tr.textContent = 'آموزش مدل ML برای این دارایی';
      });
    }
  }

  return { dashboard, market, asset };
})();
