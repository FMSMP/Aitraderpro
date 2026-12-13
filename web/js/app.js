/* AI Trader Pro — app shell: router, nav, connection status, clock */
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

  const cleanupFns = [];
  function clearCleanup() { while (cleanupFns.length) { try { cleanupFns.pop()(); } catch (_) {} } }

  function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'dashboard';
    const parts = h.split('/');
    let key = parts.join('/');
    let fn = null, title = 'داشبورد';
    const params = {};

    if (key.startsWith('asset/')) {
      fn = ViewsMarkets.asset;
      params.market = parts[1] || 'crypto';
      params.symbol = parts[2] || 'BTCUSDT';
      title = params.symbol;
      key = 'asset';
    } else {
      const hit = NAV.find(n => n[0] === key);
      if (!hit) { location.hash = '#/dashboard'; return; }
      title = hit[1];
      if (key.startsWith('market/')) { fn = ViewsMarkets.market; params.market = parts[1]; }
      else if (key === 'dashboard') fn = ViewsMarkets.dashboard;
      else if (key === 'analysis') fn = ViewsTools.analysis;
      else if (key === 'signals') fn = ViewsTrading.signals;
      else if (key === 'bots') fn = ViewsTrading.bots;
      else if (key === 'wallet') fn = ViewsTrading.wallet;
      else if (key === 'history') fn = ViewsTrading.history;
      else if (key === 'news') fn = ViewsTools.news;
      else if (key === 'backtest') fn = ViewsTools.backtest;
      else if (key === 'reports') fn = ViewsTools.reports;
      else if (key === 'settings') fn = ViewsTools.settings;
    }

    clearCleanup();
    document.title = title + ' — AI Trader Pro';
    document.getElementById('page-title').textContent = title;
    const main = document.getElementById('main');
    main.innerHTML = '';
    main.className = 'view';
    try {
      fn(main, params, cleanupFns);
    } catch (e) {
      main.innerHTML = '';
      main.appendChild(UI.errorBanner('خطای نمایش صفحه: ' + (e.message || e), () => route()));
    }
    // active nav
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.key === (key === 'asset' ? '' : key)));
    // close mobile drawer on navigation
    document.body.classList.remove('drawer-open');
    window.scrollTo({ top: 0 });
  }

  function buildNav() {
    const nav = document.getElementById('nav');
    nav.innerHTML = NAV.map(([key, label, icon]) =>
      `<a href="#/${key}" data-key="${key}"><svg class="ic"><use href="#i-${icon}"/></svg><span>${label}</span></a>`).join('');
  }

  function clockTick() {
    const el = document.getElementById('hdr-clock');
    if (el) el.textContent = F.clock();
  }

  function connDot(ok) {
    const el = document.getElementById('conn-dot');
    const label = document.getElementById('conn-label');
    if (!el) return;
    el.className = 'conn-dot ' + (ok ? 'ok' : 'err');
    label.textContent = ok ? 'متصل به سرور' : 'قطع اتصال — Backend در دسترس نیست';
    document.title = document.title; // keep
  }

  function boot() {
    if (localStorage.getItem('aitrader_light') === '1') document.body.classList.add('light');
    buildNav();
    clockTick();
    setInterval(clockTick, 1000);
    API.onStatus(connDot);
    API.startHealthLoop();
    connDot(API.state.online === true);
    window.addEventListener('hashchange', route);
    route();
    // footer version
    API.health();
  }

  document.addEventListener('DOMContentLoaded', boot);
  document.getElementById('menu-btn').addEventListener('click', () => {
    document.body.classList.toggle('drawer-open');
  });
})();
