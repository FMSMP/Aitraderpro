/* AI Trader Pro — views: signals, bots, wallet, history */
window.ViewsTrading = (function () {
  const { esc } = UI;

  // ================= SIGNALS =================
  async function signals(el, params, cleanup) {
    let filter = 'active';
    let overview = null;

    async function loadOverview() {
      try { overview = await API.get('/api/markets/overview'); } catch (_) { overview = null; }
    }

    async function load() {
      const box = el.querySelector('#sg-body');
      try {
        const d = await API.get('/api/signals?status=' + (filter === 'all' ? '' : filter));
        API.stamp('signals');
        box.innerHTML = (d.signals || []).length === 0
          ? `<div class="card center dim">در این دسته سیگنالی نیست — موتور سیگنال فقط وقتی شرایط مناسب باشد سیگنال صادر می‌کند؛ «عدم معامله» هم یک تصمیم هوشمندانه است.<div class="mt8"><button class="btn small" id="sg-reload">بررسی مجدد</button></div></div>`
          : (d.signals || []).map(signalCard).join('');
        wireSignals(el, load);
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    function signalCard(s) {
      return `
      <div class="card sig">
        <div class="row between wrap">
          <div class="row gap8">${UI.typeBadge(s.type)} <a class="link" href="#/asset/${s.market}/${s.symbol}"><b>${esc(F.pair(s.symbol, s.market))}</b></a>
            <span class="badge neutral">${esc(s.strategy_fa || s.strategy)}</span><span class="badge neutral">${esc(s.timeframe_fa || s.timeframe)}</span></div>
          <div class="dim small">${F.ago(s.created_at)} • اعتبار تا ${F.time(s.valid_until)}</div>
        </div>
        <div class="grid g4 stats mt8">
          ${UI.stat('ورود', F.price(s.entry))}
          ${UI.stat('حد سود', F.price(s.tp), 'up')}
          ${UI.stat('حد ضرر', F.price(s.sl), 'down')}
          ${UI.stat('ریسک/بازده', s.rr ?? '—')}
        </div>
        <div class="mt8">${UI.qualityBar(s.quality)}</div>
        ${s.reasons && s.reasons.length ? `<details class="mt8"><summary class="small">دلیل صدور سیگنال (${F.num(s.reasons.length, 0)} مورد) ▾</summary>
          ${s.reasons.map(r => `<div class="small dim">• ${esc(r)}</div>`).join('')}</details>` : ''}
        ${s.simulated ? '<div class="mt8"><span class="badge sim">داده شبیه‌سازی — فقط آموزشی</span></div>' : ''}
        ${s.ml_note ? `<div class="dim small mt8">🤖 ${esc(s.ml_note)}</div>` : ''}
        ${(s.type === 'buy' || s.type === 'sell') && s.status === 'active' ? `
        <button class="btn ${s.type === 'buy' ? 'buy' : 'sell'} mt8" data-exec="${s.id}">اجرای سیگنال به‌صورت معامله آزمایشی</button>` : ''}
      </div>`;
    }

    function wireSignals(el, reload) {
      el.querySelectorAll('button[data-exec]').forEach(b => b.addEventListener('click', async () => {
        try {
          const r = await API.post(`/api/signals/${b.dataset.exec}/execute`);
          UI.toast(r.message || 'معامله آزمایشی باز شد', 'ok');
          reload();
        } catch (e) { UI.toast(API.errorFa(e), 'err'); }
      }));
      const rl = el.querySelector('#sg-reload');
      if (rl) rl.addEventListener('click', reload);
    }

    el.innerHTML = `
      <div class="page-head"><h1>سیگنال‌های خرید و فروش</h1><span class="stamp">موتور سیگنال با داده بازار کار می‌کند؛ سیگنال‌های مبتنی بر داده شبیه‌سازی دارای برچسب‌اند.</span></div>
      <div class="row between wrap">
        <div class="row gap8" id="sg-filters">
          ${[['active', 'فعال'], ['buy', 'خرید'], ['sell', 'فروش'], ['all', 'همه']].map(([k, t]) =>
            `<button class="chip ${k === filter ? 'active' : ''}" data-f="${k}">${t}</button>`).join('')}
        </div>
        <button class="btn" id="sg-gen">➕ تولید سیگنال جدید</button>
      </div>
      <div id="sg-body">${UI.loading()}</div>`;

    await loadOverview();

    el.querySelectorAll('#sg-filters .chip').forEach(c => c.addEventListener('click', () => {
      filter = c.dataset.f;
      el.querySelectorAll('#sg-filters .chip').forEach(x => x.classList.toggle('active', x === c));
      load();
    }));

    el.querySelector('#sg-gen').addEventListener('click', () => {
      if (!overview) { UI.toast('فهرست دارایی‌ها هنوز دریافت نشده — اتصال سرور را بررسی کنید', 'err'); return; }
      const mk = 'crypto';
      const assets = (overview.markets[mk] || {}).assets || [];
      const m = UI.modal(`
        <h3>تولید سیگنال با موتور تحلیل</h3>
        <div class="row gap">
          <label class="grow"><span class="small dim">بازار</span>
            <select id="gn-mk">${['crypto','gold','forex','stocks'].map(k => `<option value="${k}">${F.market(k)}</option>`).join('')}</select></label>
          <label class="grow"><span class="small dim">دارایی</span><select id="gn-sym"></select></label>
        </div>
        <div class="row gap">
          <label class="grow"><span class="small dim">تایم‌فریم</span>
            <select id="gn-tf">${['15m','30m','1h','4h','1d'].map(t => `<option value="${t}" ${t === '1h' ? 'selected' : ''}>${F.tf(t)}</option>`).join('')}</select></label>
          <label class="grow"><span class="small dim">استراتژی</span>
            <select id="gn-st">${['smart','scalping','day','swing'].map(s => `<option value="${s}">${F.strategy(s)}</option>`).join('')}</select></label>
        </div>
        <div class="msg err" id="gn-err" style="display:none"></div>
        <div class="row gap end"><button class="btn ghost" data-close>انصراف</button><button class="btn" id="gn-go">تولید سیگنال</button></div>`);
      const symSel = m.el.querySelector('#gn-sym');
      function fillSyms() {
        const k = m.el.querySelector('#gn-mk').value;
        symSel.innerHTML = ((overview.markets[k] || {}).assets || [])
          .map(a => `<option value="${esc(a.symbol)}">${esc(a.display || a.symbol)} — ${esc(a.name || '')}</option>`).join('');
      }
      fillSyms();
      m.el.querySelector('#gn-mk').addEventListener('change', fillSyms);
      m.el.querySelector('#gn-go').addEventListener('click', async () => {
        try {
          const s = await API.post('/api/signals/generate', {
            market: m.el.querySelector('#gn-mk').value, symbol: symSel.value,
            timeframe: m.el.querySelector('#gn-tf').value, strategy: m.el.querySelector('#gn-st').value,
          });
          m.close();
          UI.toast(`سیگنال ${s.type === 'buy' ? 'خرید' : s.type === 'sell' ? 'فروش' : 'عدم معامله'} برای ${F.pair(s.symbol, s.market)} صادر شد (کیفیت ${F.num(s.quality, 0)})`, s.type === 'no_trade' ? '' : 'ok');
          filter = 'active'; load();
        } catch (e) {
          const err = m.el.querySelector('#gn-err');
          err.textContent = API.errorFa(e); err.style.display = 'block';
        }
      });
    });
  }

  // ================= BOTS =================
  async function bots(el, params, cleanup) {
    async function load() {
      const box = el.querySelector('#bt-body');
      try {
        const d = await API.get('/api/bots');
        API.stamp('bots');
        box.innerHTML = `
          ${d.emergency_stop ? `<div class="notice danger">⛔ حالت توقف اضطراری فعال است؛ برای شروع دوباره آن را غیرفعال کنید. <button class="btn small" id="bt-clear">غیرفعال‌سازی حالت اضطراری</button></div>` : ''}
          ${(d.bots || []).length === 0 ? '<div class="card center dim">هنوز رباتی نساخته‌اید — با دکمه «ربات جدید» اولین ربات نوسان‌گیر خود را بسازید. ' + (API.mode === 'local' ? 'در حالت مستقل ربات‌ها فقط تا وقتی این صفحه باز است اجرا می‌شوند.' : 'ربات‌ها روی سرور اجرا می‌شوند و به روشن بودن این صفحه وابسته نیستند.') + '</div>' :
          (d.bots || []).map(botCard).join('')}`;
        wire(el, load, d);
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    function botCard(b) {
      return `
      <div class="card bot" data-id="${b.id}">
        <div class="row between wrap">
          <div class="row gap8"><span class="dot ${b.enabled ? 'ok' : b.status === 'halted' ? 'err' : 'off'}"></span>
            <b>${esc(b.name)}</b> <span class="badge neutral">${esc(b.strategy_fa)}</span>
            <span class="badge neutral">${F.market(b.market)} • ${F.tf(b.timeframe)}</span></div>
          <label class="switch"><input type="checkbox" data-toggle="${b.id}" ${b.enabled ? 'checked' : ''}><span></span></label>
        </div>
        ${b.status === 'halted' && b.halted_reason ? `<div class="small down mt8">علت توقف: ${esc(b.halted_reason)}</div>` : ''}
        <div class="grid g4 stats mt8">
          ${UI.stat('معاملات', F.num(b.trades, 0))}
          ${UI.stat('نرخ موفقیت', b.win_rate != null ? F.pct(b.win_rate, false) : '—')}
          ${UI.stat('سود/زیان', F.money(b.realized_pnl), (b.realized_pnl || 0) >= 0 ? 'up' : 'down')}
          ${UI.stat('سرمایه', F.money(b.capital))}
        </div>
        <div class="dim small mt8">دارایی‌ها: ${b.symbols.map(s => esc(F.pair(s, b.market))).join('، ')} • ریسک هر معامله: ${F.num(b.risk_pct, 2)}٪ • حد باز: ${F.num(b.max_open, 0)}</div>
        <div class="row gap mt8">
          <button class="btn small ghost" data-perf="${b.id}">عملکرد و نمودار</button>
          <button class="btn small ghost" data-edit="${b.id}">ویرایش</button>
          <button class="btn small ghost" data-del="${b.id}">حذف</button>
          <span class="dim small grow ta-l">${b.last_run_at ? 'آخرین بررسی: ' + F.ago(b.last_run_at) : 'هنوز اجرا نشده'}</span>
        </div>
      </div>`;
    }

    async function botEdit(existing, overview) {
      const b = existing || { name: 'ربات جدید', strategy: 'day', market: 'crypto', timeframe: '1h',
        capital: 2000, risk_pct: 0.75, max_open: 2, symbols: [] };
      const m = UI.modal(`
        <h3>${existing ? 'ویرایش ربات' : 'ساخت ربات نوسان‌گیر جدید'}</h3>
        <label><span class="small dim">نام ربات</span><input id="be-name" value="${esc(b.name)}"></label>
        <div class="row gap">
          <label class="grow"><span class="small dim">استراتژی</span>
            <select id="be-st">${['smart','scalping','day','swing'].map(s => `<option value="${s}" ${b.strategy === s ? 'selected' : ''}>${F.strategy(s)}</option>`).join('')}</select></label>
          <label class="grow"><span class="small dim">بازار</span>
            <select id="be-mk">${['crypto','gold','forex','stocks'].map(k => `<option value="${k}" ${b.market === k ? 'selected' : ''}>${F.market(k)}</option>`).join('')}</select></label>
          <label class="grow"><span class="small dim">تایم‌فریم</span>
            <select id="be-tf">${['15m','30m','1h','4h','1d'].map(t => `<option value="${t}" ${b.timeframe === t ? 'selected' : ''}>${F.tf(t)}</option>`).join('')}</select></label>
        </div>
        <div class="row gap">
          <label class="grow"><span class="small dim">سرمایه (دلار)</span><input id="be-cap" type="number" value="${b.capital}"></label>
          <label class="grow"><span class="small dim">ریسک هر معامله ٪</span><input id="be-risk" type="number" step="0.05" value="${b.risk_pct}"></label>
          <label class="grow"><span class="small dim">حد معاملات باز</span><input id="be-max" type="number" value="${b.max_open}"></label>
        </div>
        <div class="small dim">دارایی‌های هدف (حداکثر ۱۰ مورد):</div>
        <div class="sym-grid" id="be-syms"></div>
        <div class="msg err" id="be-err" style="display:none"></div>
        <div class="row gap end"><button class="btn ghost" data-close>انصراف</button><button class="btn" id="be-go">ذخیره</button></div>`, { wide: true });

      const symsBox = m.el.querySelector('#be-syms');
      function fillSyms() {
        const k = m.el.querySelector('#be-mk').value;
        const list = ((overview.markets[k] || {}).assets || []);
        symsBox.innerHTML = list.map(a => `
          <label class="sym-check"><input type="checkbox" value="${esc(a.symbol)}" ${b.symbols.includes(a.symbol) ? 'checked' : ''}>
          <span>${esc(a.display || a.symbol)}</span></label>`).join('');
      }
      fillSyms();
      m.el.querySelector('#be-mk').addEventListener('change', fillSyms);

      m.el.querySelector('#be-go').addEventListener('click', async () => {
        const symbols = Array.from(symsBox.querySelectorAll('input:checked')).map(i => i.value).slice(0, 10);
        const err = m.el.querySelector('#be-err');
        if (!symbols.length) { err.textContent = 'حداقل یک دارایی انتخاب کنید'; err.style.display = 'block'; return; }
        try {
          const body = {
            name: m.el.querySelector('#be-name').value || 'ربات بدون نام',
            strategy: m.el.querySelector('#be-st').value,
            market: m.el.querySelector('#be-mk').value,
            timeframe: m.el.querySelector('#be-tf').value,
            symbols,
            capital: parseFloat(m.el.querySelector('#be-cap').value) || 2000,
            risk_pct: parseFloat(m.el.querySelector('#be-risk').value) || 0.75,
            max_open: parseInt(m.el.querySelector('#be-max').value) || 2,
            enabled: false,
          };
          if (existing) await API.post(`/api/bots/${existing.id}/update`, body);
          else await API.post('/api/bots', body);
          m.close();
          UI.toast(existing ? 'ربات به‌روزرسانی شد' : 'ربات ساخته شد — سوییچ فعال‌سازی را روشن کنید', 'ok');
          load();
        } catch (e) { err.textContent = API.errorFa(e); err.style.display = 'block'; }
      });
    }

    async function perf(id) {
      try {
        const p = await API.get(`/api/bots/${id}/performance`);
        const vals = (p.equity_curve || []).map(x => x.cum_pnl).filter(v => v != null);
        const m = UI.modal(`
          <h3>عملکرد ربات</h3>
          <div class="grid g4 stats">
            ${UI.stat('معاملات', F.num(p.trades, 0))}
            ${UI.stat('نرخ موفقیت', p.win_rate != null ? F.pct(p.win_rate, false) : '—')}
            ${UI.stat('فاکتور سود', p.profit_factor ?? '—')}
            ${UI.stat('افت سرمایه', F.pct(p.max_drawdown_pct), 'down')}
            ${UI.stat('میانگین سود', F.money(p.avg_win), 'up')}
            ${UI.stat('میانگین ضرر', F.money(p.avg_loss), 'down')}
          </div>
          ${vals.length >= 3 ? '<canvas id="pf-cv" height="140"></canvas>' : '<div class="dim small">هنوز معامله بسته‌شده‌ای برای نمودار نیست.</div>'}
          <h3 class="mt8">معاملات اخیر</h3>
          ${(p.recent || []).slice(0, 6).map(t => `<div class="row between lv"><span>${esc(t.symbol)} — ${F.side(t.side)}</span>
            <span class="${(t.pnl || 0) >= 0 ? 'up' : 'down'} small">${F.money(t.pnl)} (${F.reason(t.reason)})</span></div>`).join('') || '<div class="dim small">—</div>'}
          <div class="row end"><button class="btn ghost" data-close>بستن</button></div>`, { wide: true });
        if (vals.length >= 3) Charts.line(m.el.querySelector('#pf-cv'), vals, { baseline: 0 });
      } catch (e) { UI.toast(API.errorFa(e), 'err'); }
    }

    function wire(el, reload, d) {
      el.querySelectorAll('input[data-toggle]').forEach(sw => sw.addEventListener('change', async () => {
        const on = sw.checked;
        try {
          await API.post(`/api/bots/${sw.dataset.toggle}/${on ? 'start' : 'stop'}`);
          UI.toast(on ? (API.mode === 'local' ? 'ربات فعال شد؛ تا وقتی این تب باز است بازارها را بررسی می‌کند' : 'ربات فعال شد و شبانه‌روزی بازارها را بررسی می‌کند') : 'ربات متوقف شد', 'ok');
        } catch (e) { UI.toast(API.errorFa(e), 'err'); sw.checked = !on; }
      }));
      el.querySelectorAll('button[data-edit]').forEach(b => b.addEventListener('click', () => {
        const bot = d.bots.find(x => x.id === +b.dataset.edit);
        botEdit(bot, overviewCache);
      }));
      el.querySelectorAll('button[data-perf]').forEach(b => b.addEventListener('click', () => perf(+b.dataset.perf)));
      el.querySelectorAll('button[data-del]').forEach(b => b.addEventListener('click', () => UI.confirm(
        'حذف ربات', 'ربات و آمار آن حذف می‌شود؛ معاملات باز آن دست‌نخورده می‌مانند.', 'حذف', true, async () => {
          try { await API.del(`/api/bots/${b.dataset.del}`); UI.toast('ربات حذف شد', 'ok'); load(); }
          catch (e) { UI.toast(API.errorFa(e), 'err'); }
        })));
      const clr = el.querySelector('#bt-clear');
      if (clr) clr.addEventListener('click', async () => {
        try { await API.post('/api/bots/clear-emergency'); UI.toast('حالت اضطراری غیرفعال شد', 'ok'); load(); }
        catch (e) { UI.toast(API.errorFa(e), 'err'); }
      });
    }

    let overviewCache = null;
    try { overviewCache = await API.get('/api/markets/overview'); } catch (_) {}

    el.innerHTML = `
      <div class="page-head">
        <h1>ربات نوسان‌گیری خودکار</h1>
        <span class="stamp">${API.mode === 'local' ? 'حالت مستقل: ربات‌ها فقط تا وقتی این تب باز است کار می‌کنند.' : 'ربات‌ها روی سرور اجرا می‌شوند و به روشن بودن دستگاه وابسته نیستند.'}</span>
      </div>
      <div class="row between wrap">
        <div class="dim small">سبک‌ها: اسکالپ، معاملات روزانه، سوینگ — هر ربات با سرمایه و ریسک مستقل</div>
        <div class="row gap8">
          <button class="btn danger" id="bt-emergency">⛔ توقف اضطراری</button>
          <button class="btn" id="bt-new">➕ ربات جدید</button>
        </div>
      </div>
      <div id="bt-body">${UI.loading()}</div>`;

    await load();

    el.querySelector('#bt-new').addEventListener('click', () => botEdit(null, overviewCache));
    el.querySelector('#bt-emergency').addEventListener('click', () => UI.confirm(
      'توقف اضطراری', 'همه ربات‌ها متوقف و همه معاملات باز بسته می‌شوند. ادامه می‌دهید؟',
      'توقف اضطراری', true, async () => {
        try {
          const r = await API.post('/api/bots/emergency-stop?close_positions=true');
          UI.toast(`انجام شد: ${r.stopped_bots || 0} ربات متوقف، ${r.closed_positions || 0} معامله بسته`, 'ok');
          load();
        } catch (e) { UI.toast(API.errorFa(e), 'err'); }
      }));
  }

  // ================= WALLET =================
  async function wallet(el, params, cleanup) {
    async function load() {
      const box = el.querySelector('#wl-body');
      try {
        const w = await API.get('/api/wallet');
        API.stamp('wallet');
        const cls = (w.total_pnl || 0) >= 0 ? 'up' : 'down';
        const vals = (w.equity_curve || []).map(p => p.equity).filter(v => v != null);
        box.innerHTML = `
        <div class="card hero">
          <div class="dim small">ارزش کل دارایی (مجازی — پول واقعی نیست)</div>
          <div class="big">${F.money(w.equity)} <span class="pct ${cls}">${UI.pctBadge(w.return_pct)}</span></div>
          ${Data.irtRate() ? `<div class="dim small">≈ ${F.irt(w.equity * Data.irtRate())}</div>` : ''}
          <div class="grid g4 stats">
            ${UI.stat('نقدی', F.money(w.cash))}
            ${UI.stat('سود باز', F.money(w.unrealized_pnl), (w.unrealized_pnl || 0) >= 0 ? 'up' : 'down')}
            ${UI.stat('روزانه', F.money(w.daily_pnl), (w.daily_pnl || 0) >= 0 ? 'up' : 'down')}
            ${UI.stat('کارمزد پرداختی', F.money(w.fees_total))}
          </div>
          ${vals.length >= 3 ? '<canvas id="wl-cv" height="140"></canvas>' : ''}
        </div>
        <div class="row between wrap">
          <h2>دارایی‌های باز (${F.num(w.holdings.length, 0)})</h2>
          <button class="btn ghost" id="wl-reset">بازنشانی حساب آزمایشی</button>
        </div>
        ${w.holdings.length === 0 ? '<div class="card center dim">موقعیت بازی ندارید — از صفحه بازارها معامله آزمایشی باز کنید.</div>' :
        `<div class="grid g2">${w.holdings.map(h => `
          <div class="card" data-h="${h.position_id}">
            <div class="row between"><b>${esc(F.pair(h.symbol, h.market))}</b><span class="badge neutral">${F.side(h.side)}</span></div>
            <div class="grid g4 stats mt8">
              ${UI.stat('حجم', F.qty(h.qty))}
              ${UI.stat('قیمت ورود', F.price(h.entry_price))}
              ${UI.stat('قیمت فعلی', F.live(h.market, h.symbol, h.mark_price, Data.irtRate() ? h.mark_price * Data.irtRate() : null))}
              ${UI.stat('سود/زیان باز', F.money(h.unrealized_pnl), (h.unrealized_pnl || 0) >= 0 ? 'up' : 'down')}
            </div>
            <div class="dim small mt8">حد سود: ${F.price(h.tp_price)} • حد ضرر: ${F.price(h.sl_price)} • ورود: ${F.time(h.entry_time)}</div>
            <button class="btn small sell mt8" data-close-pos="${h.position_id}">بستن معامله (فروش به قیمت بازار)</button>
          </div>`).join('')}</div>`}

        <h2 class="mt16">تاریخچه معاملات (${F.num(w.history.length, 0)} مورد اخیر)</h2>
        <div class="tbl-wrap card"><table class="tbl">
          <thead><tr><th>دارایی</th><th>سمت</th><th>حجم</th><th>ورود</th><th>خروج</th><th>علت بستن</th><th>سود/زیان</th><th>زمان</th></tr></thead>
          <tbody>${w.history.slice(0, 40).map(t => `
            <tr><td>${esc(t.symbol)}</td><td>${F.side(t.side)}</td><td>${F.qty(t.qty)}</td>
            <td>${F.price(t.entry_price)}</td><td>${F.price(t.exit_price)}</td><td>${F.reason(t.close_reason)}</td>
            <td class="${(t.pnl || 0) >= 0 ? 'up' : 'down'}">${F.money(t.pnl)} (${F.pct(t.pnl_pct)})</td>
            <td class="dim small">${F.time(t.exit_time)}</td></tr>`).join('')}</tbody></table></div>`;

        const cv = el.querySelector('#wl-cv');
        if (cv) Charts.line(cv, vals, { baseline: w.initial_capital });

        wire(el, w, load);
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), load));
      }
    }

    function wire(el, w, reload) {
      el.querySelectorAll('button[data-close-pos]').forEach(b => b.addEventListener('click', () => UI.confirm(
        'بستن معامله', 'معامله به قیمت فعلی بازار (با کارمزد و لغزش شبیه‌سازی‌شده) بسته می‌شود.', 'بستن معامله', false, async () => {
          try {
            const r = await API.post(`/api/positions/${b.dataset.closePos}/close`);
            UI.toast(`معامله بسته شد — سود/زیان: ${F.money(r.pnl)}`, 'ok');
            reload();
          } catch (e) { UI.toast(API.errorFa(e), 'err'); }
        })));
      el.querySelector('#wl-reset').addEventListener('click', () => {
        const m = UI.modal(`
          <h3>بازنشانی حساب آزمایشی</h3>
          <p class="dim small">همه معاملات و دارایی‌های مجازی پاک و موجودی بازنشانی می‌شود.</p>
          <label><span class="small dim">سرمایه جدید (دلار)</span><input id="rs-cap" type="number" value="10000"></label>
          <div class="row gap end"><button class="btn ghost" data-close>انصراف</button><button class="btn danger" id="rs-go">بازنشانی</button></div>`);
        m.el.querySelector('#rs-go').addEventListener('click', async () => {
          try {
            await API.post('/api/wallet/reset', { capital: parseFloat(m.el.querySelector('#rs-cap').value) || null });
            m.close(); UI.toast('حساب آزمایشی بازنشانی شد', 'ok'); reload();
          } catch (e) { UI.toast(API.errorFa(e), 'err'); }
        });
      });
    }

    el.innerHTML = `
      <div class="page-head"><h1>کیف پول و سرمایه مجازی</h1><span class="stamp">${API.mode === 'local' ? 'همه اعداد از موتور شبیه‌سازی داخل مرورگر شما می‌آیند.' : 'همه اعداد از موتور شبیه‌سازی سرور می‌آیند.'}</span></div>
      <div id="wl-body">${UI.loading()}</div>`;
    await load();
  }

  // ================= HISTORY =================
  async function history(el, params, cleanup) {
    async function load(status) {
      const box = el.querySelector('#hs-body');
      try {
        const d = await API.get('/api/positions?status=' + (status || 'closed'));
        API.stamp('history');
        const rows = d.positions || [];
        box.innerHTML = `
          <div class="tbl-wrap card"><table class="tbl">
            <thead><tr><th>#</th><th>دارایی</th><th>بازار</th><th>سمت</th><th>حجم</th><th>ورود</th><th>خروج</th><th>علت</th><th>ربات</th><th>سود/زیان</th><th>درصد</th><th>زمان خروج</th></tr></thead>
            <tbody>${rows.length === 0 ? '<tr><td colspan="12" class="dim center">موردی یافت نشد</td></tr>' :
            rows.map(t => `
              <tr><td class="dim small">${t.id}</td><td><b>${esc(t.symbol)}</b></td><td>${F.market(t.market)}</td>
              <td>${F.side(t.side)}</td><td>${F.qty(t.qty)}</td><td>${F.price(t.entry_price)}</td>
              <td>${t.exit_price != null ? F.price(t.exit_price) : '—'}</td><td>${F.reason(t.close_reason)}</td>
              <td>${t.bot_id ? '#' + t.bot_id : 'دستی'}</td>
              <td class="${(t.pnl || 0) >= 0 ? 'up' : 'down'}">${t.pnl != null ? F.money(t.pnl) : '—'}</td>
              <td class="${(t.pnl_pct || 0) >= 0 ? 'up' : 'down'}">${F.pct(t.pnl_pct)}</td>
              <td class="dim small">${F.time(t.exit_time || t.entry_time)}</td></tr>`).join('')}</tbody></table></div>`;
      } catch (e) {
        box.innerHTML = '';
        box.appendChild(UI.errorBanner(API.errorFa(e), () => load(status)));
      }
    }

    el.innerHTML = `
      <div class="page-head">
        <h1>تاریخچه معاملات</h1>
        <button class="btn ghost" id="hs-csv">⬇ خروجی CSV</button>
      </div>
      <div class="tabs" id="hs-tabs">
        ${[['closed', 'بسته‌شده'], ['open', 'باز']].map(([k, t]) => `<button class="tab ${k === 'closed' ? 'active' : ''}" data-t="${k}">${t}</button>`).join('')}
      </div>
      <div id="hs-body">${UI.loading()}</div>`;

    el.querySelectorAll('#hs-tabs .tab').forEach(t => t.addEventListener('click', () => {
      el.querySelectorAll('#hs-tabs .tab').forEach(x => x.classList.toggle('active', x === t));
      load(t.dataset.t);
    }));

    el.querySelector('#hs-csv').addEventListener('click', async () => {
      try {
        const text = await API.text('/api/reports/trades.csv?period=monthly');
        const blob = new Blob(['\ufeff' + text.replace(/^\ufeff/, '')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'aitrader-trades.csv';
        a.click();
        URL.revokeObjectURL(a.href);
        UI.toast('فایل CSV دانلود شد', 'ok');
      } catch (e) { UI.toast('دانلود CSV ناموفق بود: ' + API.errorFa(e), 'err'); }
    });

    await load('closed');
  }

  return { signals, bots, wallet, history };
})();
