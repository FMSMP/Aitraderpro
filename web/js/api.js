/* AI Trader Pro — API client + connection status + update stamps */
window.API = (function () {
  const state = { online: null, version: null, lastCheck: 0 };
  const listeners = [];

  function base() {
    const q = new URLSearchParams(location.search).get('api');
    if (q) return q.replace(/\/+$/, '');
    return (localStorage.getItem('aitrader_server_url') || '').replace(/\/+$/, '');
  }

  function errorFa(e) {
    if (e && e.fa) return e.fa;
    if (e && e.status === 409) return e.detail || 'درخواست توسط موتور ریسک رد شد';
    if (e && e.status === 404) return 'مورد مورد نظر یافت نشد';
    if (e && e.status === 503) return 'سرویس داده بازار موقتاً در دسترس نیست';
    if (e && e.status === 401) return 'احراز هویت نامعتبر است';
    if (e && e.status) return 'خطای سرور (کد ' + e.status + ')';
    return 'اتصال به سرور برقرار نشد — مطمئن شوید Backend در حال اجراست و آدرس آن در «تنظیمات» درست است.';
  }

  async function req(path, method, body, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
    try {
      const res = await fetch(base() + path, {
        method: method || 'GET',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      let data = null;
      try { data = await res.json(); } catch (_) { data = null; }
      if (!res.ok) {
        const err = new Error('http ' + res.status);
        err.status = res.status;
        err.detail = data && (data.detail || data.message);
        throw err;
      }
      setOnline(true);
      return data;
    } catch (e) {
      if (e.status) setOnline(false);
      else setOnline(false);
      e.fa = errorFa(e);
      throw e;
    } finally { clearTimeout(t); }
  }

  function setOnline(ok) {
    state.online = ok;
    state.lastCheck = Date.now();
    listeners.forEach(f => { try { f(ok); } catch (_) {} });
  }

  const stamps = {};
  function stamp(key) { stamps[key] = new Date(); }
  function getStamp(key) { return stamps[key]; }

  async function health() {
    try {
      const d = await req('/api/health', 'GET', null, 6000);
      state.version = d.version;
      setOnline(true);
    } catch (e) { setOnline(false); }
  }

  return {
    state, base, errorFa,
    get: p => req(p, 'GET'),
    post: (p, b) => req(p, 'POST', b),
    put: (p, b) => req(p, 'PUT', b),
    del: p => req(p, 'DELETE'),
    health,
    onStatus: f => listeners.push(f),
    stamp, getStamp,
    startHealthLoop() {
      health();
      setInterval(health, 60000);
    },
  };
})();
