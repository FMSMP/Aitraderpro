/* AI Trader Pro — views: AI analysis, backtest, reports, news, settings */
window.ViewsTools = (function () {
  const { esc } = UI;

  // ================= AI ANALYSIS =================
  async function analysis(el, params, cleanup) {
    let overview = null, market = 'crypto', symbol = null, tf = '1h', d = null;

    async function loadOverview() {
      try {
        overview = await API.get('/api/markets/overview');
        if (!symbol) symbol = (overview.markets[market].assets[0] || {}).symbol;
        fillSymbols();
      } catch (_) {}
    }

    function fillSymbols() {
      const sel = el.querySelector('#an-sym');
      if (!sel || !overview) return;
      sel.innerHTML = ((overview.markets[market] || {}).assets || [])
        .map(a => `<option value="${esc(a.symbol)}" ${a.symbol === symbol ? 'selected' : ''}>${esc(a.display || a.symbol)} — ${esc(a.name || '')}</option>`).join('');
    }

    async function load() {
      if (!symbol) return;
      const box = el.querySelector('#an-body');
      try {
        d = await API.get(`/api/assets/${market}/${symbol}?timeframe=${tf}&limit=180`);
        API.stamp('analysis');
        box.innerHTML = analysisHtml(d);
        wire(el, d, load);
        drawChart(d);
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    function drawChart(dd) {
      const cv = el.querySelector('#an-cv');
      if (!cv) return;
      const candles = dd.candles.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
      const ind = dd.indicators || {};
      Charts.candle(cv, candles, {
        overlays: [
          { color: '#14b8a6', values: ind.ema20 || [] },
          { color: '#f5b841', values: ind.ema50 || [] },
        ], last: dd.price,
      });
    }

    function analysisHtml(dd) {
      const ai = dd.ai || {}, t = ai.trend || {}, ml = ai.ml || {}, mtf = ai.mtf || {}, ind = dd.indicators || {};
      const dirFa = t.direction === 'up' ? 'صعودی' : t.direction === 'down' ? 'نزولی' : 'بدون روند';
      const dirCls = t.direction === 'up' ? 'up' : t.direction === 'down' ? 'down' : '';
      const mtfCls = mtf.aligned === 'up' ? 'up' : mtf.aligned === 'down' ? 'down' : 'neutral';
      return `
      <div class="row gap wrap">
        <label class="grow"><span class="small dim">تایم‌فریم تحلیل</span>
          <select id="an-tf">${['15m','30m','1h','4h','1d'].map(x => `<option value="${x}" ${x === tf ? 'selected' : ''}>${F.tf(x)}</option>`).join('')}</select></label>
        <button class="btn" id="an-go">تحلیل مجدد</button>
        ${UI.dataBadge(dd.source, dd.simulated)} <span class="stamp">آخرین به‌روزرسانی: ${F.time(new Date().toISOString())}</span>
      </div>
      <div class="grid g2">
        <div class="card">
          <h3>${esc(dd.display || dd.symbol)} — ${esc(dd.name || '')}</h3>
          <div class="grid g4 stats">
            ${UI.stat('قیمت', F.price(dd.price))}
            ${UI.stat('تغییر روز', F.pct(dd.change_24h), (dd.change_24h || 0) >= 0 ? 'up' : 'down')}
            ${UI.stat('RSI', F.num(ind.rsi, 1))}
            ${UI.stat('ADX', F.num(ind.adx, 1))}
            ${UI.stat('ATR', F.price(ind.atr))}
            ${UI.stat('MACD Hist', F.price(ind.macd_hist))}
            ${UI.stat('استوکاستیک', F.num(ind.stoch_k, 0) + '/' + F.num(ind.stoch_d, 0))}
            ${UI.stat('وضعیت بازار', dd.market_open ? 'باز' : 'بسته', dd.market_open ? 'up' : '')}
          </div>
          <canvas id="an-cv" height="240" class="mt8"></canvas>
        </div>
        <div class="card">
          <h3>خلاصه تحلیل چندلایه</h3>
          <div class="row gap wrap">
            <span class="badge ${dirCls}">روند: ${dirFa} • قدرت ${F.num(t.strength, 0)}/۱۰۰</span>
            <span class="badge neutral">${esc(ai.regime_fa || '')}</span>
            <span class="badge ${mtfCls}">${esc(mtf.fa || '')}</span>
            ${(ai.patterns || []).map(p => `<span class="badge neutral">${esc(p)}</span>`).join('')}
          </div>
          <p>${esc(ai.summary || '')}</p>
          <h3 class="mt8">مدل یادگیری ماشین</h3>
          ${ml.prob_up != null ? `
            <div class="row between"><span class="small">احتمال حرکت صعودی در افق مدل</span><b>${F.fa(String(Math.round(ml.prob_up * 100)))}٪</b></div>
            <div class="quality"><div class="quality-bar"><div class="${ml.prob_up >= 0.5 ? 'up' : 'down'}" style="width:${Math.round(ml.prob_up * 100)}%"></div></div></div>
            <div class="dim small mt8">آموزش: walk-forward + تست خارج از نمونه (دقت ${ml.test_accuracy ?? '—'} • AUC ${ml.test_auc ?? '—'} • ${ml.n_samples ?? '—'} نمونه)</div>` :
            `<div class="dim small">${esc(ml.note || 'مدلی آموزش ندیده — از دکمه «آموزش مدل» در صفحه دارایی استفاده کنید.')}</div>`}
          <h3 class="mt8">حمایت / مقاومت</h3>
          ${(dd.resistances || []).map(r => `<div class="row between lv down"><span>مقاومت</span><b>${F.price(r)}</b></div>`).join('')}
          ${(dd.supports || []).map(r => `<div class="row between lv up"><span>حمایت</span><b>${F.price(r)}</b></div>`).join('')}
          <div class="dim small mt8">🤖 ${esc(ai.disclaimer || '')}</div>
        </div>
      </div>`;
    }

    function wire(el, dd, reload) {
      el.querySelector('#an-go').addEventListener('click', reload);
      el.querySelector('#an-tf').addEventListener('change', e => { tf = e.target.value; reload(); });
    }

    el.innerHTML = `
      <div class="page-head"><h1>تحلیل هوش مصنوعی</h1><span class="stamp">روند، رژیم بازار، چند تایم‌فریم، الگوها و ML</span></div>
      <div class="row gap wrap">
        <label class="grow"><span class="small dim">بازار</span>
          <select id="an-mk">${['crypto','gold','forex','stocks'].map(k => `<option value="${k}" ${k === market ? 'selected' : ''}>${F.market(k)}</option>`).join('')}</select></label>
        <label class="grow"><span class="small dim">دارایی</span><select id="an-sym"></select></label>
      </div>
      <div id="an-body">${UI.loading()}</div>`;

    await loadOverview();
    el.querySelector('#an-mk').addEventListener('change', e => {
      market = e.target.value;
      symbol = ((overview && overview.markets[market] || {}).assets || [{}])[0].symbol;
      fillSymbols(); load();
    });
    el.querySelector('#an-sym').addEventListener('change', e => { symbol = e.target.value; load(); });
    await load();
  }

  // ================= BACKTEST =================
  async function backtest(el, params, cleanup) {
    let overview = null, market = 'crypto', symbol = 'BTCUSDT', tf = '1h', strategy = 'day';

    async function loadOverview() {
      try { overview = await API.get('/api/markets/overview'); } catch (_) {}
      const sel = el.querySelector('#bt2-sym');
      if (sel && overview) {
        sel.innerHTML = ((overview.markets[market] || {}).assets || [])
          .map(a => `<option value="${esc(a.symbol)}" ${a.symbol === symbol ? 'selected' : ''}>${esc(a.display || a.symbol)}</option>`).join('');
        if (!overview.markets[market].assets.some(a => a.symbol === symbol)) symbol = (overview.markets[market].assets[0] || {}).symbol;
      }
    }

    async function loadRuns() {
      try {
        const r = await API.get('/api/backtest/runs?limit=10');
        const box = el.querySelector('#bt2-runs');
        box.innerHTML = (r.runs || []).length === 0 ? '' :
          `<h3>اجرای قبلی</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>زمان</th><th>دارایی</th><th>استراتژی</th><th>بازدهی</th><th>معاملات</th><th>نرخ موفقیت</th><th>افت</th></tr></thead>
          <tbody>${r.runs.map(x => {
            const p = x.params || {};
            const m = x.metrics || {};
            return `<tr><td class="dim small">${F.time(x.created_at)}</td><td>${esc(F.pair(p.symbol, p.market))}</td>
            <td>${esc(F.strategy(p.strategy))}</td>
            <td class="${(m.return_pct || 0) >= 0 ? 'up' : 'down'}">${F.pct(m.return_pct)}</td>
            <td>${m.trades ?? '—'}</td><td>${m.win_rate != null ? F.pct(m.win_rate, false) : '—'}</td>
            <td class="down">${F.pct(m.max_drawdown_pct)}</td></tr>`;
          }).join('')}</tbody></table></div>`;
      } catch (_) {}
    }

    async function run() {
      const box = el.querySelector('#bt2-result');
      box.innerHTML = UI.loading('در حال اجرای بک‌تست روی داده تاریخی واقعی…');
      try {
        const r = await API.post('/api/backtest/run', {
          market, symbol, timeframe: tf, strategy,
          capital: parseFloat(el.querySelector('#bt2-cap').value) || 10000,
          risk_pct: parseFloat(el.querySelector('#bt2-risk').value) || 0.75,
          bars: parseInt(el.querySelector('#bt2-bars').value) || 800,
        });
        API.stamp('backtest');
        const vals = (r.equity_curve || []).map(p => p.equity).filter(v => v != null);
        box.innerHTML = `
        <div class="card">
          <h3>نتایج — ${esc(F.pair(symbol, market))} / ${F.tf(tf)} / ${F.strategy(strategy)} ${UI.dataBadge(r.source, r.simulated)}</h3>
          ${r.simulated ? '<div class="notice danger">این بک‌تست روی داده <b>شبیه‌سازی‌شده</b> اجرا شده و فقط جنبه آموزشی دارد؛ منبع داده واقعی برای این دارایی در دسترس نیست.</div>' : ''}
          <div class="grid g4 stats">
            ${UI.stat('سود خالص', F.money(r.net_profit), (r.net_profit || 0) >= 0 ? 'up' : 'down')}
            ${UI.stat('بازدهی', F.pct(r.return_pct), (r.return_pct || 0) >= 0 ? 'up' : 'down')}
            ${UI.stat('معاملات', F.num(r.trades, 0))}
            ${UI.stat('نرخ موفقیت', r.win_rate != null ? F.pct(r.win_rate, false) : '—')}
            ${UI.stat('میانگین سود', F.money(r.avg_win), 'up')}
            ${UI.stat('میانگین ضرر', F.money(r.avg_loss), 'down')}
            ${UI.stat('افت سرمایه', F.pct(r.max_drawdown_pct), 'down')}
            ${UI.stat('فاکتور سود', r.profit_factor ?? '—')}
          </div>
          ${vals.length >= 3 ? '<canvas id="bt2-cv" height="160"></canvas>' : ''}
          <div class="dim small mt8">${esc(r.disclaimer || '')}</div>
        </div>
        ${(r.trades_list || []).length ? `<div class="card"><h3>معاملات بک‌تست (آخرین ${(r.trades_list || []).length})</h3>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th>سمت</th><th>ورود</th><th>خروج</th><th>علت</th><th>کندل</th><th>سود/زیان</th></tr></thead>
          <tbody>${r.trades_list.map(x => `<tr><td>${x.side === 'long' ? 'خرید' : 'فروش'}</td><td>${F.price(x.entry)}</td>
          <td>${F.price(x.exit)}</td><td>${F.reason(x.reason)}</td><td>${x.bars_held}</td>
          <td class="${(x.pnl || 0) >= 0 ? 'up' : 'down'}">${F.money(x.pnl)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
        const cv = el.querySelector('#bt2-cv');
        if (cv) Charts.line(cv, vals, { baseline: vals[0] });
        loadRuns();
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), run));
      }
    }

    async function compare() {
      const box = el.querySelector('#bt2-result');
      box.innerHTML = UI.loading('در حال مقایسه سه استراتژی…');
      try {
        const r = await API.post('/api/backtest/compare', { market, symbol, timeframe: tf });
        box.innerHTML = `<div class="card"><h3>مقایسه استراتژی‌ها — ${esc(F.pair(symbol, market))} / ${F.tf(tf)} ${UI.dataBadge(r.source, r.simulated)}</h3>
        ${r.simulated ? '<div class="notice danger">مقایسه روی داده شبیه‌سازی‌شده انجام شد؛ فقط آموزشی.</div>' : ''}
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>استراتژی</th><th>بازدهی</th><th>معاملات</th><th>نرخ موفقیت</th><th>افت سرمایه</th><th>فاکتور سود</th></tr></thead>
        <tbody>${(r.comparison || []).map(c => `<tr><td>${esc(c.name_fa)}</td>
        <td class="${(c.return_pct || 0) >= 0 ? 'up' : 'down'}">${F.pct(c.return_pct)}</td><td>${c.trades ?? '—'}</td>
        <td>${c.win_rate != null ? F.pct(c.win_rate, false) : '—'}</td>
        <td class="down">${F.pct(c.max_drawdown_pct)}</td><td>${c.profit_factor ?? '—'}</td></tr>`).join('')}</tbody></table></div></div>`;
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), compare));
      }
    }

    el.innerHTML = `
      <div class="page-head"><h1>بک‌تست استراتژی‌ها</h1><span class="stamp">اجرای کندل بعدی + کارمزد + لغزش — بدون نگاه به آینده</span></div>
      <div class="card">
        <div class="row gap wrap">
          <label><span class="small dim">بازار</span>
            <select id="bt2-mk">${['crypto','gold','forex','stocks'].map(k => `<option value="${k}" ${k === market ? 'selected' : ''}>${F.market(k)}</option>`).join('')}</select></label>
          <label class="grow"><span class="small dim">دارایی</span><select id="bt2-sym"></select></label>
          <label><span class="small dim">تایم‌فریم</span>
            <select id="bt2-tf">${['15m','30m','1h','4h','1d'].map(t => `<option value="${t}" ${t === tf ? 'selected' : ''}>${F.tf(t)}</option>`).join('')}</select></label>
          <label><span class="small dim">استراتژی</span>
            <select id="bt2-st">${['smart','scalping','day','swing'].map(s => `<option value="${s}" ${s === strategy ? 'selected' : ''}>${F.strategy(s)}</option>`).join('')}</select></label>
          <label><span class="small dim">سرمایه</span><input id="bt2-cap" type="number" value="10000"></label>
          <label><span class="small dim">ریسک ٪</span><input id="bt2-risk" type="number" step="0.05" value="0.75"></label>
          <label><span class="small dim">تعداد کندل</span><input id="bt2-bars" type="number" value="800"></label>
        </div>
        <div class="row gap mt8">
          <button class="btn" id="bt2-run">▶ اجرای بک‌تست</button>
          <button class="btn ghost" id="bt2-cmp">مقایسه هر سه استراتژی</button>
        </div>
        <div class="dim small">${API.mode === 'local' ? 'بک‌تست روی کندل‌های واقعی (Binance/Nobitex برای رمزارز، Yahoo برای بقیه) اجرا می‌شود؛ برای سایر بازارها داده شبیه‌سازی‌شده است و نتیجه با برچسب قرمز مشخص می‌شود.' : 'بک‌تست فقط روی داده واقعی اجرا می‌شود؛ اگر منبع واقعی در دسترس نباشد، خطا می‌گیرید (نه داده شبیه‌سازی).'}</div>
      </div>
      <div id="bt2-result"></div>
      <div id="bt2-runs" class="mt16"></div>`;

    await loadOverview();

    el.querySelector('#bt2-mk').addEventListener('change', e => {
      market = e.target.value;
      symbol = ((overview && overview.markets[market] || {}).assets || [{}])[0].symbol || symbol;
      loadOverview();
    });
    el.querySelector('#bt2-sym').addEventListener('change', e => symbol = e.target.value);
    el.querySelector('#bt2-tf').addEventListener('change', e => tf = e.target.value);
    el.querySelector('#bt2-st').addEventListener('change', e => strategy = e.target.value);
    el.querySelector('#bt2-run').addEventListener('click', run);
    el.querySelector('#bt2-cmp').addEventListener('click', compare);
    loadRuns();
  }

  // ================= REPORTS =================
  async function reports(el, params, cleanup) {
    let period = 'daily';

    async function load() {
      const box = el.querySelector('#rp-body');
      try {
        const r = await API.get('/api/reports/summary?period=' + period);
        API.stamp('reports');
        const vals = (r.equity_curve || []).map(p => p.equity).filter(v => v != null);
        box.innerHTML = `
        <div class="card">
          <h3>گزارش ${esc(r.period_fa || '')} (${F.time(r.start)} تا ${F.time(r.end)})</h3>
          <div class="grid g4 stats">
            ${UI.stat('سود/زیان تحقق‌یافته', F.money(r.realized_pnl), (r.realized_pnl || 0) >= 0 ? 'up' : 'down')}
            ${UI.stat('معاملات', F.num(r.trades, 0))}
            ${UI.stat('نرخ موفقیت', r.win_rate != null ? F.pct(r.win_rate, false) : '—')}
            ${UI.stat('فاکتور سود', r.profit_factor ?? '—')}
            ${UI.stat('میانگین سود', F.money(r.avg_win), 'up')}
            ${UI.stat('میانگین ضرر', F.money(r.avg_loss), 'down')}
            ${UI.stat('افت سرمایه', F.pct(r.max_drawdown_pct), 'down')}
            ${UI.stat('کارمزد', F.money(r.fees_total))}
          </div>
          ${vals.length >= 3 ? '<canvas id="rp-cv" height="150"></canvas>' : '<div class="dim small mt8">برای نمودار سرمایه، حداقل چند دقیقه فعالیت نیاز است (هر ۶۰ ثانیه یک نمونه ثبت می‌شود).</div>'}
        </div>
        <div class="grid g2">
          <div class="card"><h3>به تفکیک ربات</h3>${(r.by_bot || []).map(b => `<div class="row between lv"><span>${esc(b.name)}</span><span class="${(b.pnl || 0) >= 0 ? 'up' : 'down'}">${F.money(b.pnl)} • ${F.num(b.trades, 0)} معامله</span></div>`).join('') || '<div class="dim small">—</div>'}</div>
          <div class="card"><h3>به تفکیک استراتژی</h3>${(r.by_strategy || []).map(b => `<div class="row between lv"><span>${esc(b.name)}</span><span class="${(b.pnl || 0) >= 0 ? 'up' : 'down'}">${F.money(b.pnl)} • ${F.num(b.trades, 0)} معامله</span></div>`).join('') || '<div class="dim small">—</div>'}</div>
          <div class="card"><h3>به تفکیک بازار</h3>${(r.by_market || []).map(b => `<div class="row between lv"><span>${F.market(b.market)}</span><span class="${(b.pnl || 0) >= 0 ? 'up' : 'down'}">${F.money(b.pnl)} • ${F.num(b.trades, 0)} معامله</span></div>`).join('') || '<div class="dim small">—</div>'}</div>
          <div class="card"><h3>بهترین / بدترین معاملات</h3>
            ${(r.best_trades || []).slice(0, 3).map(t => `<div class="row between lv"><span>${esc(t.symbol)} (${F.reason(t.reason)})</span><span class="up">${F.money(t.pnl)}</span></div>`).join('')}
            ${(r.worst_trades || []).slice(0, 3).map(t => `<div class="row between lv"><span>${esc(t.symbol)} (${F.reason(t.reason)})</span><span class="down">${F.money(t.pnl)}</span></div>`).join('')}
          </div>
        </div>`;
        const cv = el.querySelector('#rp-cv');
        if (cv) Charts.line(cv, vals, { baseline: r.equity_start });
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    el.innerHTML = `
      <div class="page-head">
        <h1>گزارش سود و زیان</h1>
        <button class="btn ghost" id="rp-csv">⬇ خروجی CSV معاملات</button>
      </div>
      <div class="tabs">${[['daily', 'روزانه'], ['weekly', 'هفتگی'], ['monthly', 'ماهانه']].map(([k, t]) =>
        `<button class="tab ${k === period ? 'active' : ''}" data-p="${k}">${t}</button>`).join('')}</div>
      <div id="rp-body">${UI.loading()}</div>`;

    el.querySelectorAll('.tab[data-p]').forEach(t => t.addEventListener('click', () => {
      period = t.dataset.p;
      el.querySelectorAll('.tab[data-p]').forEach(x => x.classList.toggle('active', x === t));
      load();
    }));
    el.querySelector('#rp-csv').addEventListener('click', async () => {
      try {
        const text = await API.text('/api/reports/trades.csv?period=' + period);
        const blob = new Blob(['\ufeff' + text.replace(/^\ufeff/, '')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = `aitrader-report-${period}.csv`; a.click();
        URL.revokeObjectURL(a.href);
        UI.toast('خروجی CSV دانلود شد', 'ok');
      } catch (e) { UI.toast('دانلود ناموفق بود', 'err'); }
    });

    await load();
  }

  // ================= NEWS =================
  async function news(el, params, cleanup) {
    let timer = null, source = null;
    cleanup.push(() => timer && clearInterval(timer));

    async function load() {
      const box = el.querySelector('#nw-body');
      try {
        const d = await API.get('/api/news?limit=50' + (source ? '&source=' + source : ''));
        API.stamp('news');
        el.querySelector('#nw-meta').innerHTML =
          `<span class="stamp">آخرین به‌روزرسانی: ${F.time(d.updated_at)}</span>` +
          (d.sources || []).map(s => `<span class="badge ${s.status === 'ok' ? 'src' : 'sim'}">${esc(s.name_fa)} ${s.status === 'ok' ? '✓' : '✗'}</span>`).join('');
        box.innerHTML = (d.items || []).map(n => `
          <a class="card news" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">
            <div class="row between"><span class="badge src">${esc(n.source_fa)}</span><span class="dim small">${F.ago(n.published)}</span></div>
            <div class="news-title">${esc(n.title)}</div>
            ${n.summary ? `<div class="dim small">${esc(n.summary)}</div>` : ''}
          </a>`).join('') || `<div class="card center dim">خبری دریافت نشد.${API.mode === 'local' ? ' منابع خبری از طریق درگاه RSS عمومی گرفته می‌شوند؛ ممکن است شبکه شما آن را مسدود کرده باشد یا سهمیه آن تمام شده باشد — بعداً دوباره تلاش کنید.' : ''}<div class="mt8"><button class="btn small" id="nw-retry">تلاش مجدد</button></div></div>`;
        const rt = el.querySelector('#nw-retry'); if (rt) rt.addEventListener('click', load);
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    el.innerHTML = `
      <div class="page-head">
        <h1>اخبار اقتصادی و مالی</h1>
        <span id="nw-meta"></span>
      </div>
      <div class="tabs" id="nw-src">
        ${[[null, 'همه منابع']].concat([['irna', 'ایرنا'], ['isna', 'ایسنا'], ['eghtesadonline', 'اقتصادآنلاین'], ['donya', 'دنیای اقتصاد'], ['cointelegraph', 'کویین‌تلگراف']]
          .map(([k, t]) => [k, t])).map(([k, t]) => `<button class="tab ${!k ? 'active' : ''}" data-s="${k || ''}">${t}</button>`).join('')}
      </div>
      <div id="nw-body">${UI.loading()}</div>`;

    el.querySelectorAll('#nw-src .tab').forEach(t => t.addEventListener('click', () => {
      source = t.dataset.s || null;
      el.querySelectorAll('#nw-src .tab').forEach(x => x.classList.toggle('active', x === t));
      load();
    }));

    await load();
    timer = setInterval(load, 300000);
  }

  // ================= SETTINGS =================
  async function settings(el, params, cleanup) {
    const local = API.mode === 'local';
    let risk = null, localCfg = {};
    try { const st = await API.get('/api/settings'); risk = st.risk; localCfg = st.local || {}; } catch (_) { /* shown below */ }
    const saved = API.safeGet('aitrader_server_url') || '';

    el.innerHTML = `
      <div class="page-head"><h1>تنظیمات و مدیریت ریسک</h1>
        <span class="stamp">${local ? '🟢 حالت مستقل (داخل مرورگر)' : (API.state.online ? '🟢 متصل به سرور' : '🔴 قطع')} ${API.state.version ? '• نسخه ' + esc(API.state.version) : ''}</span></div>
      <div class="grid g2">
        <div class="card">
          <h3>اتصال به Backend (اختیاری)</h3>
          <p class="dim small">${local
            ? 'اکنون همه‌چیز داخل مرورگر شما اجرا می‌شود. اگر Backend خودتان را دارید (برای اجرای ۲۴ ساعته ربات‌ها و مدل‌های ML کامل)، آدرس HTTPS آن را وارد کنید؛ سایت پس از بارگذاری دوباره به آن وصل می‌شود.'
            : 'آدرس سروری که موتور معاملات و داده بازار روی آن اجرا می‌شود. خالی بگذارید تا از همان دامنه فعلی استفاده شود.'}</p>
          <label><span class="small dim">آدرس سرور</span><input id="st-url" dir="ltr" placeholder="https://your-server.example.com" value="${esc(saved)}"></label>
          <div class="msg" id="st-msg" style="display:none"></div>
          <div class="row gap mt8 wrap">
            <button class="btn" id="st-test">تست و ذخیره</button>
            <button class="btn ghost" id="st-clear">پاک کردن (حالت مستقل / همین دامنه)</button>
          </div>
        </div>
        <div class="card">
          <h3>مدیریت ریسک ${local ? '(روی همین دستگاه)' : '(روی سرور اعمال می‌شود)'}</h3>
          ${risk ? `
          <div class="row gap">
            <label class="grow"><span class="small dim">ریسک هر معامله ٪</span><input id="st-risk" type="number" step="0.05" min="0.05" max="5" value="${risk.risk_pct}"></label>
            <label class="grow"><span class="small dim">حد ضرر روزانه ٪</span><input id="st-daily" type="number" step="0.5" min="0.5" max="50" value="${risk.daily_loss_limit_pct}"></label>
            <label class="grow"><span class="small dim">حد معاملات باز</span><input id="st-max" type="number" min="1" max="20" value="${risk.max_open_positions}"></label>
          </div>
          <div class="dim small mt8">پیشنهادی: ریسک ۰٫۵–۱٪ • ضرر روزانه ۳٪ • حداکثر ۵ معامله باز. مقادیر خارج از بازه امن به‌صورت خودکار محدود می‌شوند.</div>
          <div class="msg" id="st-risk-msg" style="display:none"></div>
          <button class="btn mt8" id="st-risk-save">ذخیره تنظیمات ریسک</button>` :
          '<div class="dim small">تنظیمات ریسک دریافت نشد — اتصال را بررسی کنید.</div>'}
        </div>
        ${local ? `
        <div class="card">
          <h3>داده‌های این دستگاه</h3>
          <p class="dim small">کیف پول، معاملات، سیگنال‌ها، ربات‌ها و مدل‌ها در حافظه مرورگر (localStorage) ذخیره می‌شوند. پاک کردن داده‌های مرورگر آن‌ها را حذف می‌کند؛ از پشتیبان استفاده کنید.</p>
          <div class="row between lv"><span>اجازه معامله ربات روی داده شبیه‌سازی (آموزشی)</span>
            <label class="switch"><input type="checkbox" id="st-simbots" ${localCfg.allow_sim_bots ? 'checked' : ''}><span></span></label></div>
          <div class="row gap mt8 wrap">
            <button class="btn ghost" id="st-export">⬇ دانلود پشتیبان</button>
            <label class="btn ghost" style="margin:0;cursor:pointer">⬆ بازیابی پشتیبان<input id="st-import" type="file" accept="application/json,.json" hidden></label>
            <button class="btn danger" id="st-wipe">حذف همه داده‌ها</button>
          </div>
        </div>` : ''}
        <div class="card">
          <h3>ظاهر و زبان</h3>
          <div class="row between lv"><span>اعداد فارسی</span>
            <label class="switch"><input type="checkbox" id="st-fa" ${API.safeGet('aitrader_fa') === '1' ? 'checked' : ''}><span></span></label></div>
          <div class="row between lv"><span>تم روشن</span>
            <label class="switch"><input type="checkbox" id="st-light" ${document.body.classList.contains('light') ? 'checked' : ''}><span></span></label></div>
        </div>
        <div class="card">
          <h3>درباره و مسئولیت‌ها</h3>
          <p class="dim small">AI Trader Pro — نسخه ۲٫۰. معاملات فقط با پول مجازی انجام می‌شود؛ هیچ سفارش واقعی، واریز یا برداشت وجود ندارد و هیچ اتصالی به حساب واقعی شما برقرار نمی‌شود.</p>
          <div class="dim small" id="diag">${(() => { const st = Data.getStatus(); const nm = { bitpin: 'Bitpin', binance: 'Binance', nobitex: 'Nobitex', yahoo: 'Yahoo Finance', ecb: 'ECB' };
            return '<b>وضعیت منابع داده:</b> ' + Object.keys(nm).map(k => { const x = st.sources[k]; return '<span class="badge ' + (x ? (x.ok ? 'up' : 'down') : 'neutral') + '">' + nm[k] + ': ' + (x ? (x.ok ? 'متصل' : 'قطع') : 'بدون درخواست') + '</span>'; }).join(' ') +
            '<br>نرخ تتر: ' + (st.irt ? F.irt(st.irt) + ' — ' + esc(st.irtSource || '') : 'نامشخص'); })()}</div>
          <p class="dim small">منابع: Bitpin (رمزارز و نرخ تومان)، Binance/Nobitex (پشتیبان)، Yahoo Finance و ECB (طلا/فارکس/سهام) • اخبار: ایرنا، ایسنا، اقتصادآنلاین، دنیای اقتصاد، کویین‌تلگراف. تحلیل‌ها توصیه سرمایه‌گذاری نیست و هیچ تضمین سودی وجود ندارد.</p>
        </div>
      </div>`;

    const show = (id, cls, text) => { const m = el.querySelector(id); m.style.display = 'block'; m.className = 'msg ' + cls; m.textContent = text; };

    el.querySelector('#st-test').addEventListener('click', async () => {
      const url = el.querySelector('#st-url').value.trim().replace(/\/+$/, '');
      if (!url) { show('#st-msg', 'err', 'آدرس سرور را وارد کنید.'); return; }
      if (!/^https?:\/\//i.test(url)) { show('#st-msg', 'err', 'آدرس باید با https:// یا http:// شروع شود.'); return; }
      show('#st-msg', '', 'در حال تست اتصال…');
      try {
        const d = await API.testServer(url);
        API.safeSet('aitrader_server_url', url);
        show('#st-msg', 'ok', `اتصال موفق بود ✓ (نسخه سرور: ${d.version}) — صفحه را دوباره بارگذاری کنید.`);
      } catch (e) {
        show('#st-msg', 'err', 'اتصال به این آدرس برقرار نشد (آدرس، HTTPS بودن یا CORS سرور را بررسی کنید). تنظیمی ذخیره نشد.');
      }
    });
    el.querySelector('#st-clear').addEventListener('click', () => {
      try { localStorage.removeItem('aitrader_server_url'); } catch (_) { /* ignore */ }
      el.querySelector('#st-url').value = '';
      UI.toast('آدرس سرور پاک شد — با بارگذاری دوباره، حالت خودکار انتخاب می‌شود', 'ok');
    });

    const saveRisk = el.querySelector('#st-risk-save');
    if (saveRisk) saveRisk.addEventListener('click', async () => {
      try {
        const r = await API.put('/api/settings', {
          risk_pct: parseFloat(el.querySelector('#st-risk').value),
          daily_loss_limit_pct: parseFloat(el.querySelector('#st-daily').value),
          max_open_positions: parseInt(el.querySelector('#st-max').value),
        });
        show('#st-risk-msg', 'ok', `ذخیره شد ✓ (ریسک ${F.num(r.risk.risk_pct, 2)}٪ • ضرر روزانه ${F.num(r.risk.daily_loss_limit_pct, 2)}٪ • حداکثر ${F.num(r.risk.max_open_positions, 0)} معامله)`);
        el.querySelector('#st-risk').value = r.risk.risk_pct; el.querySelector('#st-daily').value = r.risk.daily_loss_limit_pct; el.querySelector('#st-max').value = r.risk.max_open_positions;
      } catch (e) { show('#st-risk-msg', 'err', API.errorFa(e)); }
    });

    if (local) {
      el.querySelector('#st-simbots').addEventListener('change', async e => {
        try { await API.put('/api/settings', { allow_sim_bots: e.target.checked }); UI.toast(e.target.checked ? 'ربات‌ها اکنون روی داده شبیه‌سازی هم معامله می‌کنند (آموزشی)' : 'ربات‌ها فقط روی داده واقعی معامله می‌کنند', 'ok'); }
        catch (err) { UI.toast(API.errorFa(err), 'err'); }
      });
      el.querySelector('#st-export').addEventListener('click', () => {
        const blob = new Blob([Local.exportState()], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'aitrader-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      });
      el.querySelector('#st-import').addEventListener('change', async e => {
        const f = e.target.files[0]; if (!f) return;
        try { Local.importState(await f.text()); UI.toast('پشتیبان بازیابی شد — در حال بارگذاری دوباره', 'ok'); setTimeout(() => location.reload(), 700); }
        catch (err) { UI.toast(err.message || 'فایل پشتیبان نامعتبر است', 'err'); }
      });
      el.querySelector('#st-wipe').addEventListener('click', () => UI.confirm('حذف همه داده‌ها', 'کیف پول، معاملات، سیگنال‌ها، ربات‌ها و مدل‌های ذخیره‌شده برای همیشه حذف می‌شوند.', 'حذف همه', true, () => {
        Local.wipe(); UI.toast('همه داده‌ها حذف شد', 'ok'); setTimeout(() => location.reload(), 600);
      }));
    }

    el.querySelector('#st-fa').addEventListener('change', e => {
      API.safeSet('aitrader_fa', e.target.checked ? '1' : '0');
      UI.toast('اعمال شد — صفحه دوباره بارگذاری می‌شود', 'ok');
      setTimeout(() => location.reload(), 800);
    });
    el.querySelector('#st-light').addEventListener('change', e => {
      API.safeSet('aitrader_light', e.target.checked ? '1' : '0');
      document.body.classList.toggle('light', e.target.checked);
      document.dispatchEvent(new CustomEvent('atp-theme'));
    });
  }

  return { analysis, backtest, reports, news, settings };
})();
