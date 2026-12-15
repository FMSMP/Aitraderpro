/* AI Trader Pro — app shell: router, nav, connection status, clock, theme */
(function () {
  const NAV = [
    ['dashboard', 'داشبورد و وضعیت بازارها', 'dash'],
    ['market/crypto', 'قیمت لحظه‌ای رمزارزها', 'coins'],
    ['market/gold', 'طلا و فلزات گران‌بها', 'gold'],
    ['market/forex', 'بازار فارکس', 'forex'],
    ['market/stocks', 'بازار سهام', 'stocks'],
    ['analysis', 'تحلیل هوش مصنوعی', 'ai'],
    ['signals', 'سیگنال‌های خرید و فروش', 'signals'],
    ['bots', 'ربات نوسان‌گیری خودکار', 'robot'],
    ['wallet', 'کیف پول و سرمایه مجازی', 'wallet'],
    ['history', 'تاریخچه معاملات', 'history'],
    ['news', 'اخبار اقتصادی و مالی', 'news'],
    ['backtest', 'بک‌تست استراتژی‌ها', 'backtest'],
    ['reports', 'گزارش سود و زیان', 'report'],
    ['settings', 'تنظیمات و مدیریت ریسک', 'settings'],
  ];
  const MARKETS = ['crypto', 'gold', 'forex', 'stocks'];

  const cleanupFns = [];
  function clearCleanup() { while (cleanupFns.length) { try { cleanupFns.pop()(); } catch (_) { /* ignore */ } } }

  function viewFor(key, parts) {
    const params = {};
    if (key.startsWith('asset/')) {
      params.market = MARKETS.includes(parts[1]) ? parts[1] : 'crypto';
      params.symbol = decodeURIComponent(parts.slice(2).join('/') || 'BTCUSDT');
      return { fn: ViewsMarkets.asset, params, title: params.symbol, navKey: '' };
    }
    const hit = NAV.find(n => n[0] === key);
    if (!hit) return null;
    const map = {
      dashboard: ViewsMarkets.dashboard, analysis: ViewsTools.analysis, signals: ViewsTrading.signals, bots: ViewsTrading.bots,
      wallet: ViewsTrading.wallet, history: ViewsTrading.history, news: ViewsTools.news, backtest: ViewsTools.backtest,
      reports: ViewsTools.reports, settings: ViewsTools.settings,
    };
    let fn = map[key];
    if (key.startsWith('market/')) { fn = ViewsMarkets.market; params.market = parts[1]; }
    return { fn, params, title: hit[1], navKey: key };
  }

  let routeToken = 0;
  async function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'dashboard';
    const parts = h.split('/');
    const v = viewFor(parts.join('/'), parts);
    if (!v) { location.hash = '#/dashboard'; return; }

    clearCleanup();
    const token = ++routeToken;
    document.title = v.title + ' — AI Trader Pro';
    const main = document.getElementById('main');
    // every navigation gets its own container, so a slow request from a previous page can never paint over the new one
    const page = document.createElement('div');
    page.className = 'page';
    main.replaceChildren(page);
    document.querySelectorAll('#nav a').forEach(a => {
      const on = a.dataset.key === v.navKey;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.body.classList.remove('drawer-open');
    window.scrollTo({ top: 0 });
    try {
      await v.fn(page, v.params, cleanupFns);
    } catch (e) {
      if (token !== routeToken) return;
      page.innerHTML = '';
      page.appendChild(UI.errorBanner('خطای نمایش صفحه: ' + ((e && e.message) || e), () => route()));
    }
    main.focus({ preventScroll: true });
  }

  function buildNav() {
    document.getElementById('nav').innerHTML = NAV.map(([key, label, icon]) =>
      `<a href="#/${key}" data-key="${key}"><svg class="ic" aria-hidden="true"><use href="#i-${icon}"/></svg><span>${label}</span></a>`).join('');
  }

  function clockTick() {
    const el = document.getElementById('hdr-clock');
    if (el) el.textContent = F.clock();
  }

  function connDot(ok) {
    const el = document.getElementById('conn-dot'), label = document.getElementById('conn-label');
    if (!el) return;
    el.className = 'conn-dot ' + (ok ? 'ok' : 'err');
    if (API.state.mode === 'local') label.textContent = ok ? 'حالت مستقل (داخل مرورگر)' : 'خطا در موتور محلی';
    else label.textContent = ok ? 'متصل به سرور' : 'قطع اتصال — Backend در دسترس نیست';
  }

  function applyTheme(light) {
    document.body.classList.toggle('light', light);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#f4f6fa' : '#0b0f17');
    document.dispatchEvent(new CustomEvent('atp-theme'));
  }

  // trades closed by TP/SL, bot halts, etc. while the page is open (standalone engine)
  document.addEventListener('atp-event', ev => {
    const d = ev.detail || {};
    if (d.type === 'trade_close' && d.pos && ['tp', 'sl', 'max_hold', 'bot_signal'].includes(d.pos.close_reason)) {
      UI.toast(`${F.pair(d.pos.symbol, d.pos.market)} بسته شد (${F.reason(d.pos.close_reason)}) — ${F.money(d.pos.pnl)}`, d.pos.pnl >= 0 ? 'ok' : 'err');
    } else if (d.type === 'trade_open' && d.pos && d.pos.bot_id) {
      UI.toast(`ربات معامله باز کرد: ${F.side(d.pos.side)} ${F.pair(d.pos.symbol, d.pos.market)}`, 'ok');
    } else if (d.type === 'bot_halt') {
      UI.toast(`ربات «${d.bot.name}» متوقف شد: ${d.reason}`, 'err');
    }
  });

  // ---- global live price updater: every few seconds refresh all [data-live] elements in place ----
  let liveBusy = false;
  const lastPx = {};
  async function liveTick() {
    if (liveBusy || document.visibilityState !== 'visible' || !window.Data) return;
    const els = document.querySelectorAll('[data-live]');
    liveBusy = true;
    try {
      if (els.length) await Data.tick();
      els.forEach(el => {
        const [m, sym] = el.dataset.live.split('|');
        const p = Data.peek(m, sym);
        if (!p || !(p.price > 0)) return;
        const u = el.querySelector('.px-usd'), t = el.querySelector('.px-irt');
        const old = lastPx[el.dataset.live];
        if (u) u.innerHTML = F.price(p.price) + (u.querySelector('i') ? ' <i>$</i>' : '');
        if (t) t.textContent = p.price_irt ? F.irt(p.price_irt) : '—';
        if (old != null && old !== p.price) { el.classList.remove('flash-up', 'flash-down'); void el.offsetWidth; el.classList.add(p.price > old ? 'flash-up' : 'flash-down'); }
      });
      els.forEach(el => { const p = Data.peek(...el.dataset.live.split('|')); if (p) lastPx[el.dataset.live] = p.price; });
      srcChip();
    } catch (_) { /* keep ticking */ } finally { liveBusy = false; }
  }
  function srcChip() {
    const el = document.getElementById('src-chip');
    if (!el || !window.Data) return;
    const st = Data.getStatus(), s = st.sources || {};
    const live = ['bitpin', 'binance', 'nobitex', 'yahoo'].filter(k => s[k] && s[k].ok && Date.now() - s[k].ts < 120000);
    el.className = 'src-chip ' + (live.length ? 'ok' : 'sim');
    el.textContent = live.length ? 'زنده: ' + live.map(k => ({ bitpin: 'Bitpin', binance: 'Binance', nobitex: 'Nobitex', yahoo: 'Yahoo' })[k]).join(' + ') : 'منبع زنده در دسترس نیست';
    el.title = st.irt ? 'نرخ تتر: ' + F.irt(st.irt) + ' (' + (st.irtSource || '') + ')' : 'نرخ تتر هنوز دریافت نشده';
  }

  async function boot() {
    const stored = API.safeGet('aitrader_light');
    const prefLight = stored === null ? !!(window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches) : stored === '1';
    applyTheme(prefLight);
    buildNav();
    clockTick();
    setInterval(clockTick, 1000);
    API.onStatus(connDot);
    document.getElementById('main').innerHTML = UI.loading('در حال آماده‌سازی…');
    await API.init();
    API.startHealthLoop();
    connDot(API.state.online === true);
    window.addEventListener('hashchange', route);
    setInterval(liveTick, 3000);
    setInterval(srcChip, 5000);
    await route();
    document.getElementById('theme-btn').addEventListener('click', () => {
      const light = !document.body.classList.contains('light');
      API.safeSet('aitrader_light', light ? '1' : '0');
      applyTheme(light);
    });
    // refresh the whole page when a trade is opened from a modal
    document.addEventListener('atp-refresh', () => { if (/wallet|dashboard|history/.test(location.hash)) route(); });
    window.addEventListener('beforeunload', () => { try { if (window.Local) Local.flush(); } catch (_) { /* ignore */ } });
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline shell is optional */ });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('menu-btn').addEventListener('click', () => {
      const open = document.body.classList.toggle('drawer-open');
      document.getElementById('menu-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.getElementById('backdrop').addEventListener('click', () => document.body.classList.remove('drawer-open'));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') document.body.classList.remove('drawer-open'); });
    boot();
  });
})();
