/* AI Trader Pro — API client.
 * Two modes, chosen automatically at start-up:
 *   remote — a FastAPI backend answers /api/health (same origin, ?api=… or the saved server URL)
 *   local  — standalone engine inside the browser (GitHub Pages / offline) — see engine.js
 */
window.API = (function () {
  const state = { online: null, version: null, lastCheck: 0, mode: 'detecting' };
  const listeners = [];

  function safeGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* storage blocked */ } }

  function base() {
    const q = new URLSearchParams(location.search).get('api');
    if (q) return q.replace(/\/+$/, '');
    return (safeGet('aitrader_server_url') || '').replace(/\/+$/, '');
  }

  function errorFa(e) {
    if (e && e.fa) return e.fa;
    if (e && e.status === 409) return e.detail || 'درخواست توسط موتور ریسک رد شد';
    if (e && e.status === 404) return 'مورد مورد نظر یافت نشد';
    if (e && e.status === 503) return 'سرویس داده بازار موقتاً در دسترس نیست';
    if (e && e.status === 401) return 'احراز هویت نامعتبر است';
    if (e && e.status) return 'خطای سرور (کد ' + e.status + ')';
    return 'اتصال به سرور برقرار نشد — آدرس سرور را در «تنظیمات» بررسی کنید یا به حالت مستقل برگردید.';
  }

  async function remoteReq(path, method, body, timeoutMs) {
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
        const d = data && (data.detail || data.message);
        err.detail = typeof d === 'string' ? d : (d ? JSON.stringify(d) : undefined);
        throw err;
      }
      setOnline(true);
      return data;
    } catch (e) {
      if (!e.status) setOnline(false);   // network failure; HTTP errors mean the server IS reachable
      e.fa = errorFa(e);
      throw e;
    } finally { clearTimeout(t); }
  }

  async function localReq(path, method, body) {
    try {
      const r = await Local.handle(method || 'GET', path, body);
      setOnline(true);
      return r;
    } catch (e) {
      e.fa = errorFa(e);
      throw e;
    }
  }

  const req = (path, method, body, timeoutMs) =>
    state.mode === 'local' ? localReq(path, method, body) : remoteReq(path, method, body, timeoutMs);

  function setOnline(ok) {
    state.online = ok;
    state.lastCheck = Date.now();
    listeners.forEach(f => { try { f(ok); } catch (_) { /* listener errors must not break the client */ } });
  }

  const stamps = {};
  function stamp(key) { stamps[key] = new Date(); }
  function getStamp(key) { return stamps[key]; }

  async function probeRemote() {
    try {
      const d = await remoteReq('/api/health', 'GET', null, 4500);
      if (d && d.status === 'ok') { state.version = d.version; return true; }
    } catch (_) { /* not a backend */ }
    return false;
  }

  /** Decide the mode. Must finish before the first view renders. */
  async function init() {
    if (await probeRemote()) { state.mode = 'remote'; setOnline(true); return state.mode; }
    state.mode = 'local';
    state.version = Local.VERSION;
    Local.start();
    setOnline(true);
    return state.mode;
  }

  async function health() {
    if (state.mode === 'local') { setOnline(true); return; }
    try { const d = await remoteReq('/api/health', 'GET', null, 6000); state.version = d.version; setOnline(true); }
    catch (_) { setOnline(false); }
  }

  /** Check an arbitrary server URL (used by the settings page) without switching modes. */
  async function testServer(url) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(url.replace(/\/+$/, '') + '/api/health', { signal: ctrl.signal });
      const d = await res.json();
      if (!res.ok || d.status !== 'ok') throw new Error('bad health');
      return d;
    } finally { clearTimeout(t); }
  }

  async function text(path) {
    if (state.mode === 'local') {
      const m = path.match(/period=(\w+)/);
      return Local.tradesCsv(m ? m[1] : 'monthly');
    }
    const res = await fetch(base() + path);
    if (!res.ok) { const e = new Error('http ' + res.status); e.status = res.status; throw e; }
    return res.text();
  }

  return {
    state, base, errorFa, init, text, testServer,
    get mode() { return state.mode; },
    get: p => req(p, 'GET'),
    post: (p, b) => req(p, 'POST', b),
    put: (p, b) => req(p, 'PUT', b),
    del: p => req(p, 'DELETE'),
    health, safeGet, safeSet,
    onStatus: f => listeners.push(f),
    stamp, getStamp,
    startHealthLoop() { setInterval(health, 60000); },
  };
})();
